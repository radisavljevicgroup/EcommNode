const { Router } = require("express");
const crypto = require("crypto");
const meta = require("../lib/meta");
const metaMessaging = require("../lib/metaMessaging");
const {
  getConnections: getMetaConnections,
  getConnection,
  addConnection,
  removeConnection,
  updateConnection,
} = require("../lib/metaStore");
const { getConnections: getWooConnections } = require("../lib/store");
const { getConnections: getShopifyConnections } = require("../lib/shopifyStore");
const fx = require("../lib/currency");
const { getOrdersForConnections, ensureAttribution } = require("../lib/ordersCache");
const analytics = require("../lib/analytics");
const { startScheduler: startTokenRefreshScheduler } = require("../lib/metaAdsTokenRefresh");

const router = Router();

// Started once, here, since this module is only required once per server
// process (server/index.js) — same pattern as Eurocom/stock-control.
startTokenRefreshScheduler();

// accessToken never leaves this function — the frontend only ever sees
// adAccountId/accountName, the same way GA4's serviceAccountJson is
// stripped before a connection is sent back to the client.
function toPublic(connection, company) {
  const allWoo = getWooConnections(company);
  // Older connections saved before multi-store support only have a single
  // targetConnectionId — read either shape so existing saved connections
  // keep working without a migration step.
  const ids = connection.targetConnectionIds || (connection.targetConnectionId ? [connection.targetConnectionId] : []);
  const targets = ids.map((id) => allWoo.find((c) => c.id === id)).filter(Boolean);
  return {
    id: connection.id,
    label: connection.label,
    adAccountId: connection.adAccountId,
    accountName: connection.accountName,
    currency: connection.currency || null,
    targetConnectionIds: ids,
    targetSiteUrls: targets.map((t) => t.siteUrl),
  };
}

function connectionError(err) {
  if (err.status === 401 || err.status === 403) {
    return (
      "Access token je nevažeći, istekao je, ili Facebook nalog kojim je konekcija napravljena " +
      "nema ads_read pristup ovom oglasnom nalogu. Proveri u Business Settings → Ad Accounts → " +
      "People da taj nalog ima ulogu Admin/Advertiser na oglasnom nalogu, pa ukloni i ponovo " +
      "poveži Meta Ads u Podešavanja → Integracije („Poveži se sa Facebook-om”). " +
      `(Meta poruka: ${err.message})`
    );
  }
  return err.message || "Ne mogu da se povežem na Meta Ads.";
}

// Step 2 of "Poveži se sa Facebook-om" for Meta Ads (step 1 is the
// frontend's FB.login() popup with ads_read scope) — turns the short-lived
// USER token the popup returns into a long-lived one and lists every ad
// account it can read. Unlike Pages, there's no per-account token to mint:
// the same long-lived token is what gets stored (and later refreshed by
// metaAdsTokenRefresh.js) for whichever account the merchant picks in
// MetaAdsConnectModal.jsx's picker.
router.post("/meta/oauth/facebook/ad-accounts", async (req, res) => {
  const userAccessToken = req.body?.accessToken;
  if (!userAccessToken) return res.status(400).json({ error: "accessToken je obavezan." });

  try {
    const { accessToken: longLivedToken, expiresIn } =
      await metaMessaging.exchangeForLongLivedUserTokenWithExpiry(userAccessToken);
    const accounts = await meta.listAdAccounts(longLivedToken);
    res.json({
      accounts,
      longLivedToken,
      tokenExpiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    });
  } catch (err) {
    res.status(400).json({ error: "Preuzimanje oglasnih naloga nije uspelo: " + err.message });
  }
});

router.post("/meta/connect", async (req, res) => {
  const { label, accessToken, adAccountId, targetConnectionIds, tokenExpiresAt } = req.body || {};

  if (!accessToken || !adAccountId || !Array.isArray(targetConnectionIds) || !targetConnectionIds.length) {
    return res.status(400).json({
      error: "Nedostaju podaci: Access token, Ad Account ID i bar jedna ciljna prodavnica su obavezni.",
    });
  }

  const wooIds = new Set(getWooConnections(req.company).map((c) => c.id));
  if (!targetConnectionIds.every((id) => wooIds.has(id))) {
    return res.status(400).json({ error: "Neka od izabranih ciljnih prodavnica ne postoji." });
  }

  let accountName, currency;
  try {
    ({ name: accountName, currency } = await meta.testConnection({ accessToken, adAccountId }));
  } catch (err) {
    return res.status(400).json({ error: connectionError(err) });
  }

  const connection = {
    id: crypto.randomUUID(),
    label: label || `Meta Ads — ${accountName || adAccountId}`,
    accessToken,
    adAccountId,
    accountName,
    currency,
    targetConnectionIds,
    company: req.company,
    // Absent when connected via the old manual System-User-token form
    // (that kind never expires) — metaAdsTokenRefresh.js skips refreshing
    // any connection without this set, rather than trying to refresh a
    // token type Meta's exchange endpoint was never meant to take.
    tokenExpiresAt: tokenExpiresAt || null,
  };

  addConnection(connection);
  res.json({ connected: true, connection: toPublic(connection, req.company) });
});

router.post("/meta/update-stores", (req, res) => {
  const { id, targetConnectionIds } = req.body || {};
  const connection = getConnection(id, req.company);
  if (!connection) return res.status(404).json({ error: "Integracija nije pronađena." });

  if (!Array.isArray(targetConnectionIds) || !targetConnectionIds.length) {
    return res.status(400).json({ error: "Izaberi bar jednu prodavnicu." });
  }
  const wooIds = new Set(getWooConnections(req.company).map((c) => c.id));
  if (!targetConnectionIds.every((wid) => wooIds.has(wid))) {
    return res.status(400).json({ error: "Neka od izabranih ciljnih prodavnica ne postoji." });
  }

  const updated = updateConnection(id, req.company, { targetConnectionIds });
  res.json({ connection: toPublic(updated, req.company) });
});

router.post("/meta/disconnect", (req, res) => {
  const { id } = req.body || {};
  const connections = removeConnection(id, req.company);
  res.json({ connections: connections.map((c) => toPublic(c, req.company)) });
});

router.get("/meta/status", (req, res) => {
  res.json({ connections: getMetaConnections(req.company).map((c) => toPublic(c, req.company)) });
});

// "Porudžbine sa sajta" per campaign/ad: the stores' own orders whose UTM
// (WooCommerce Order Attribution) points at the campaign — Meta ads link with
// utm_campaign={{campaign.id}} and utm_content={{ad.id}}. Unlike Meta's
// "purchases" this doesn't depend on the pixel firing (cookie banner, ad
// blockers, in-app browsers), so the two side by side show how much Meta
// misses. Statuses: everything that is a real order (incl. on-hold = bank
// transfer not paid yet), not cancelled/failed/refunded/pending.
const SITE_ORDER_STATUSES = new Set([
  "processing",
  "peak-obradjeno",
  "isporuka",
  "completed",
  "zavrseno-2",
  "on-hold",
  "na-cekanju",
]);

async function addSiteOrders(data, targetStores, { from, to }) {
  const empty = () => {
    data.totals.siteOrders = null;
    data.totals.siteRevenue = null;
  };
  if (!targetStores.length || !data.currency) return empty();

  let periodOrders = analytics.filterByRange(await getOrdersForConnections(targetStores), from, to);
  try {
    await ensureAttribution(targetStores, periodOrders);
    periodOrders = analytics.filterByRange(await getOrdersForConnections(targetStores), from, to);
  } catch {
    // Store unreachable right now: count what is already known.
  }
  periodOrders = periodOrders.filter((o) => SITE_ORDER_STATUSES.has(o.status) && o.attribution);

  const campaigns = data.topCampaigns || [];
  const byId = new Map(campaigns.filter((c) => c.campaignId).map((c) => [String(c.campaignId), c]));
  const byName = new Map(campaigns.filter((c) => c.campaign).map((c) => [c.campaign.trim().toLowerCase(), c]));
  const adsById = new Map((data.allAds || []).filter((a) => a.adId).map((a) => [String(a.adId), a]));

  const rate = new Map();
  const toAccount = async (amount, currency) => {
    const cur = String(currency || "RSD").toUpperCase();
    if (!rate.has(cur)) rate.set(cur, await fx.convert(1, cur, data.currency).catch(() => null));
    const r = rate.get(cur);
    return r == null ? null : amount * r;
  };

  campaigns.forEach((c) => {
    c.siteOrders = 0;
    c.siteRevenue = 0;
  });
  (data.allAds || []).forEach((a) => {
    a.siteOrders = 0;
    a.siteRevenue = 0;
  });

  let totalOrders = 0;
  let totalRevenue = 0;
  for (const o of periodOrders) {
    const a = o.attribution;
    const campaign =
      byId.get(String(a.campaign || "")) ||
      byId.get(String(a.campaignId || "")) ||
      (a.campaign ? byName.get(a.campaign.trim().toLowerCase()) : null);
    const ad = a.content ? adsById.get(String(a.content)) : null;
    if (!campaign && !ad) continue;
    // eslint-disable-next-line no-await-in-loop
    const value = (await toAccount(parseFloat(o.total || 0), o.currency)) || 0;
    totalOrders += 1;
    totalRevenue += value;
    const row = campaign || byId.get(String(ad.campaignId || ""));
    if (row) {
      row.siteOrders += 1;
      row.siteRevenue += value;
    }
    if (ad) {
      ad.siteOrders += 1;
      ad.siteRevenue += value;
    }
  }

  const roas = (r) => (r.spend ?? r.total) > 0 ? r.siteRevenue / (r.spend ?? r.total) : null;
  campaigns.forEach((c) => {
    c.siteRoas = roas(c);
  });
  (data.allAds || []).forEach((a) => {
    a.siteRoas = roas(a);
  });
  data.totals.siteOrders = totalOrders;
  data.totals.siteRevenue = totalRevenue;
  return undefined;
}

router.get("/meta/performance", async (req, res) => {
  const { id, from, to } = req.query;
  let connection = getConnection(id, req.company);
  if (!connection) return res.status(404).json({ error: "Integracija nije pronađena." });

  try {
    // Connections saved before currency tracking was added don't have it
    // cached — backfill it here instead of forcing a reconnect.
    if (!connection.currency) {
      const { currency } = await meta.testConnection({
        accessToken: connection.accessToken,
        adAccountId: connection.adAccountId,
      });
      if (currency) connection = updateConnection(id, req.company, { currency });
    }
    const data = await meta.getPerformance(connection, { from, to });

    // CAC (and revenue's real currency, below) for this connection alone —
    // scoped to just the stores it targets, same date range as the spend
    // query above.
    const wooIds = new Set(connection.targetConnectionIds || []);
    const targetWoo = getWooConnections(req.company).filter((c) => wooIds.has(c.id));
    if (targetWoo.length) {
      const orders = await getOrdersForConnections(targetWoo);
      const periodOrders = analytics.filterByRange(orders, from, to);
      const newCustomers = analytics.newCustomerCount(periodOrders, orders, from, to);
      data.totals.newCustomers = newCustomers;
      data.totals.cac = newCustomers > 0 ? data.totals.spend / newCustomers : null;
    } else {
      data.totals.newCustomers = null;
      data.totals.cac = null;
    }

    // MER (Marketing Efficiency Ratio) — total revenue of the stores this
    // ad account advertises (all channels, not just Meta-attributed) / its
    // spend. Overall for the account, plus per store: each ad is assigned
    // to a store by its website link (meta.adStoreId), so papagaj.rs' MER
    // only counts papagaj.rs' ads. Ads with no website link (profile
    // visits, messages...) only count toward the account-wide MER.
    const targetIds = new Set(connection.targetConnectionIds || []);
    const allStores = [...getWooConnections(req.company), ...getShopifyConnections(req.company)];
    const targetStores = allStores.filter((c) => targetIds.has(c.id));
    data.totals.mer = null;
    data.merByStore = [];
    if (targetStores.length && data.currency) {
      const orders = await getOrdersForConnections(targetStores);
      const periodOrders = analytics.realized(analytics.filterByRange(orders, from, to));
      const toAccount = async (amount, currency) =>
        fx.convert(amount, String(currency || "RSD").toUpperCase(), data.currency).catch(() => null);

      const byStore = new Map(
        targetStores.map((s) => [s.id, { connectionId: s.id, siteUrl: s.siteUrl, revenue: 0, currency: null, spend: 0, adRevenue: 0 }])
      );
      for (const o of periodOrders) {
        const row = byStore.get(o.connectionId);
        if (!row) continue;
        row.revenue += parseFloat(o.total || 0);
        if (!row.currency && o.currency) row.currency = String(o.currency).toUpperCase();
      }
      let unattributedSpend = 0;
      for (const ad of data.allAds || []) {
        const row = byStore.get(meta.adStoreId(ad, connection, allStores));
        if (row) {
          row.spend += ad.total || 0;
          row.adRevenue += ad.revenueInAccount || 0;
        } else {
          unattributedSpend += ad.total || 0;
        }
      }

      let revenueTotal = 0;
      let revenueKnown = true;
      for (const row of byStore.values()) {
        // eslint-disable-next-line no-await-in-loop
        row.revenueInAccount = await toAccount(row.revenue, row.currency);
        if (row.revenueInAccount == null) revenueKnown = false;
        else revenueTotal += row.revenueInAccount;
        row.currency = row.currency || "RSD";
        row.mer = row.revenueInAccount != null && row.spend > 0 ? row.revenueInAccount / row.spend : null;
        row.roas = row.spend > 0 ? row.adRevenue / row.spend : null;
      }
      data.totals.mer = revenueKnown && data.totals.spend > 0 ? revenueTotal / data.totals.spend : null;
      data.merByStore = [...byStore.values()].sort((a, b) => b.spend - a.spend);
      data.unattributedSpend = unattributedSpend;
    }

    // Pixel funnel per site (link click → landing → product → cart →
    // checkout → purchase), each ad assigned to a site by its website link,
    // same as MER per store above. Ads without a site link are left out.
    const FUNNEL_FIELDS = ["linkClicks", "landingViews", "viewContent", "addToCart", "initiateCheckout", "purchases"];
    const funnelStores = new Map(
      targetStores.map((s) => [s.id, { connectionId: s.id, siteUrl: s.siteUrl, spend: 0, ...Object.fromEntries(FUNNEL_FIELDS.map((f) => [f, 0])) }])
    );
    for (const ad of data.allAds || []) {
      const row = funnelStores.get(meta.adStoreId(ad, connection, allStores));
      if (!row || !ad.funnel) continue;
      row.spend += ad.total || 0;
      FUNNEL_FIELDS.forEach((f) => {
        row[f] += ad.funnel[f] || 0;
      });
    }
    data.funnelByStore = [...funnelStores.values()].filter((r) => r.spend > 0).sort((a, b) => b.spend - a.spend);

    await addSiteOrders(data, targetStores, { from, to });

    // Per-campaign/per-ad revenueCurrency, roas and profit come from
    // meta.getPerformance — the purchase value's currency differs per
    // pixel, so it's decided row by row there (withRevenueCurrency).
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: connectionError(err) });
  }
});

module.exports = router;
