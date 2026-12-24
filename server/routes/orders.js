const fs = require("fs");
const path = require("path");
const { Router } = require("express");
const { getConnections } = require("../lib/store");
const { getConnections: getShopifyConnections } = require("../lib/shopifyStore");
const {
  getOrdersPage,
  getStaleOrders,
  getUnfiscalizedOrders,
  getOrderStatuses,
  fiscalOutsideCheck,
  getPersonalizationOrders,
  startRecentRefresh,
  getLastChange,
  applyWebhookOrder,
} = require("../lib/ordersCache");
const {
  isStaleTrackingEnabled,
  isUnfiscalizedTrackingEnabled,
  isPersonalizationEnabled,
  getPersonalizationProductIds,
} = require("../lib/settingsStore");
const { createWooClient } = require("../lib/woocommerce");
const { mapOrder } = require("../lib/mapOrder");
const { adjustCallCount } = require("../lib/orderCallsStore");
const { setOrderRead, withReadState } = require("../lib/orderReadsStore");
const {
  getPendingPersonalizationKeys,
  getCompletedOrderKeys,
} = require("../lib/personalizationStore");

const router = Router();

// Premium order views (?view=<module>) — a premium module may ship
// server/premium/<module>/ordersView.js exporting
// getOrders(connections, { page, perPage, company, arg }) → { orders, pagination }
// (arg = ?viewArg=, the module's own sub-filter, e.g. one watched status)
// (e.g. Praćenje porudžbina po statusu: orders stuck too long in a watched
// status). Its banner on Porudžbine is app/src/premium/<module>/ordersBanner.js.
// The premium folder is gitignored, so a public checkout has no views.
const PREMIUM_DIR = path.join(__dirname, "..", "premium");
function premiumOrdersView(name) {
  if (!/^[a-z0-9-]+$/.test(String(name || ""))) return null;
  const entry = path.join(PREMIUM_DIR, name, "ordersView.js");
  return fs.existsSync(entry) ? require(entry) : null;
}

const ALLOWED_PER_PAGE = [10, 20, 30, 50];
// ?personalized= — yes: has a personalizable product, pending: not yet
// marked izgravirano, done: marked izgravirano.
const PERSONALIZED_MODES = new Set(["yes", "pending", "done"]);

// undefined (param omitted) => null => no status filter (all statuses).
// "" (param present but empty, i.e. every checkbox unchecked) => [] => caller
// must treat this as "match nothing" rather than falling back to "all".
function parseStatus(req) {
  if (req.query.status === undefined) return null;
  return req.query.status.split(",").filter(Boolean);
}

router.get("/orders", async (req, res) => {
  const connections = [...getConnections(req.company), ...getShopifyConnections(req.company)];
  if (connections.length === 0) {
    return res.status(401).json({ error: "Nisi povezan ni sa jednom prodavnicom." });
  }

  const { connectionId, search, stale, unfiscalized, personalization, fulfillment, fiscal } =
    req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const perPage = ALLOWED_PER_PAGE.includes(Number(req.query.perPage))
    ? Number(req.query.perPage)
    : 10;
  const status = parseStatus(req);

  // Every status checkbox unchecked — nothing can match.
  if (status !== null && status.length === 0) {
    return res.json({ orders: [], pagination: { page, perPage, total: 0, totalPages: 1 } });
  }

  let targets;
  if (connectionId && connectionId !== "all") {
    const connection = connections.find((c) => c.id === connectionId);
    if (!connection) {
      return res.status(404).json({ error: "Integracija nije pronađena." });
    }
    targets = [connection];
  } else {
    targets = connections;
  }

  // Pulls in orders placed since the last cache write (one request per
  // store, at most once a minute) — otherwise a new order only showed up
  // after the hourly full sync. Not awaited: the list answers from the
  // cache at once and the page reloads quietly when the refresh is in (see
  // ordersCache.js's startRecentRefresh, lib/refreshTracker.js).
  startRecentRefresh(targets);

  // Stale-orders view reads from the local analytics cache (needs full
  // history to find old un-completed orders) instead of paginating the
  // live WooCommerce API.
  if (stale === "true" || stale === "1") {
    try {
      const result = await getStaleOrders(targets, { page, perPage, company: req.company });
      return res.json(withReadState(result, req.userId));
    } catch {
      return res.status(400).json({ error: "Ne mogu da učitam zastarele porudžbine." });
    }
  }

  // Same cache-based approach as the stale view — fiscalization isn't a
  // WooCommerce-native filter, so this can't be paginated live from the API.
  if (unfiscalized === "true" || unfiscalized === "1") {
    try {
      const result = await getUnfiscalizedOrders(targets, { page, perPage });
      return res.json(withReadState(result, req.userId));
    } catch {
      return res.status(400).json({ error: "Ne mogu da učitam nefiskalizovane porudžbine." });
    }
  }

  if (req.query.view) {
    const view = premiumOrdersView(req.query.view);
    if (!view) return res.status(404).json({ error: "Prikaz nije pronađen." });
    try {
      const result = await view.getOrders(targets, {
        page,
        perPage,
        company: req.company,
        arg: req.query.viewArg ? String(req.query.viewArg) : null,
      });
      return res.json(withReadState(result, req.userId));
    } catch {
      return res.status(400).json({ error: "Ne mogu da učitam porudžbine." });
    }
  }

  // "Za graviranje" — orders with personalization files attached that
  // haven't been marked done yet (see personalizationStore.js). The
  // pending set lives in Supabase, not the WooCommerce cache, so it's
  // fetched separately and intersected with the cached order list here.
  if (personalization === "true" || personalization === "1") {
    try {
      const keys = await getPendingPersonalizationKeys(req.company);
      const result = getPersonalizationOrders(targets, { page, perPage, keys });
      return res.json(withReadState(result, req.userId));
    } catch {
      return res.status(400).json({ error: "Ne mogu da učitam porudžbine za graviranje." });
    }
  }

  // The main list also reads from the local cache instead of hitting
  // WooCommerce live on every page click — paginating a real API call was
  // slow, especially for "all integrations" which had to fetch a growing
  // prefix from every connected store on every page navigation. The cache
  // is kept warm by the same background sync the stale/unfiscalized/
  // analytics views already rely on.
  // "Personalizacija" filter — only while that tool is on (Alati →
  // Personalizacija porudžbina); ignored otherwise, like the UI hides it.
  let personalized = null;
  if (PERSONALIZED_MODES.has(req.query.personalized) && isPersonalizationEnabled(req.company)) {
    personalized = {
      mode: req.query.personalized,
      productIds: getPersonalizationProductIds(req.company),
      completedKeys:
        req.query.personalized === "yes" ? new Set() : await getCompletedOrderKeys(req.company),
    };
  }

  try {
    const result = getOrdersPage(targets, {
      page,
      perPage,
      search,
      status,
      fulfillment,
      fiscal,
      personalized,
    });
    res.json(withReadState(result, req.userId));
  } catch {
    res.status(400).json({ error: "Ne mogu da učitam porudžbine." });
  }
});

// Polled every few seconds by the browser (app/src/lib/orderChanges.js):
// when the newest change moves (a webhook delivered an order, a refresh
// found one), the open page reloads quietly. Also starts the throttled
// recent-orders check — the fallback for stores without webhooks — so new
// orders still come in while a page is just sitting open.
router.get("/orders/last-change", (req, res) => {
  const connections = [...getConnections(req.company), ...getShopifyConnections(req.company)];
  startRecentRefresh(connections);
  res.json({ at: getLastChange(connections) });
});

router.get("/orders/stale-count", async (req, res) => {
  if (!isStaleTrackingEnabled(req.company)) return res.json({ count: 0 });
  const connections = [...getConnections(req.company), ...getShopifyConnections(req.company)];
  try {
    const result = await getStaleOrders(connections, { page: 1, perPage: 1, company: req.company });
    res.json({ count: result.pagination.total });
  } catch {
    res.status(400).json({ error: "Ne mogu da izračunam broj zastarelih porudžbina." });
  }
});

router.get("/orders/statuses", (req, res) => {
  const connections = [...getConnections(req.company), ...getShopifyConnections(req.company)];
  res.json({ statuses: getOrderStatuses(connections) });
});

router.get("/orders/unfiscalized-count", async (req, res) => {
  if (!isUnfiscalizedTrackingEnabled(req.company)) return res.json({ count: 0 });
  const connections = [...getConnections(req.company), ...getShopifyConnections(req.company)];
  try {
    const result = await getUnfiscalizedOrders(connections, { page: 1, perPage: 1 });
    res.json({ count: result.pagination.total });
  } catch {
    res.status(400).json({ error: "Ne mogu da izračunam broj nefiskalizovanih porudžbina." });
  }
});

router.get("/orders/personalization-count", async (req, res) => {
  if (!isPersonalizationEnabled(req.company)) return res.json({ count: 0 });
  const connections = [...getConnections(req.company), ...getShopifyConnections(req.company)];
  try {
    const keys = await getPendingPersonalizationKeys(req.company);
    const result = getPersonalizationOrders(connections, { page: 1, perPage: 1, keys });
    res.json({ count: result.pagination.total });
  } catch {
    res.status(400).json({ error: "Ne mogu da izračunam broj porudžbina za graviranje." });
  }
});

// Manually logged call count for personal-pickup and "Na čekanju" orders — a plus/minus click
// in the UI sends a delta rather than an absolute value, so concurrent clicks
// can't clobber each other.
router.post("/orders/calls", (req, res) => {
  const { connectionId, orderId, delta } = req.body || {};
  if (!connectionId || !orderId || (delta !== 1 && delta !== -1)) {
    return res.status(400).json({ error: "connectionId, orderId i delta (1 ili -1) su obavezni." });
  }
  const count = adjustCallCount(connectionId, String(orderId), delta);
  res.json({ count });
});

// "Nepročitano" (blue bar in Orders.jsx) — set on opening an order, cleared
// again by clicking the grey bar. Per user account, see orderReadsStore.js.
router.post("/orders/read", (req, res) => {
  const { connectionId, orderId, read } = req.body || {};
  if (!connectionId || !orderId || typeof read !== "boolean") {
    return res.status(400).json({ error: "connectionId, orderId i read (true/false) su obavezni." });
  }
  const ownsConnection = [...getConnections(req.company), ...getShopifyConnections(req.company)].some(
    (c) => c.id === connectionId
  );
  if (!ownsConnection) return res.status(404).json({ error: "Nepoznata prodavnica." });
  setOrderRead(req.userId, connectionId, String(orderId), read);
  res.json({ read });
});

// WooCommerce's own statuses plus the stores' custom ones: "zavrseno-2" (all),
// "peak-obradjeno" (papagaj.rs), "isporuka" (casiosrbija.rs), "na-cekanju"
// (rotringsrbija.rs). A store without the status rejects the change. Other plugins' statuses
// (wfocu-pri-order...) are set by those plugins, not by hand.
const EDITABLE_STATUSES = new Set([
  "pending",
  "processing",
  "peak-obradjeno",
  "na-cekanju",
  "on-hold",
  "isporuka",
  "completed",
  "zavrseno-2",
  "cancelled",
  "refunded",
  "failed",
]);

function statusChangeError(err) {
  const code = err?.response?.data?.code;
  if (err?.response?.status === 401 || code === "woocommerce_rest_cannot_edit") {
    return "API ključ ove prodavnice nema dozvolu za izmene. Poveži je ponovo ključem sa Read/Write dozvolom.";
  }
  if (err?.response?.status === 404) return "Porudžbina više ne postoji na sajtu.";
  // No answer (timeout, dropped connection): the store may still have
  // applied it, so don't claim it failed.
  if (!err?.response) {
    return "Prodavnica nije odgovorila. Proveri status na sajtu pre nego što pokušaš ponovo.";
  }
  return "Prodavnica nije prihvatila promenu statusa.";
}

// Changes the order's status on the store itself, then puts the store's
// answer in the cache so every page shows it right away. WooCommerce runs
// its usual side effects (customer e-mail, restocking on cancel...).
// Shopify has no status field to write — it's derived, see
// mapShopifyOrder.js — so only WooCommerce connections are accepted.
router.post("/orders/status", async (req, res) => {
  const { connectionId, orderId, status } = req.body || {};
  if (!connectionId || !/^\d+$/.test(String(orderId ?? "")) || !EDITABLE_STATUSES.has(status)) {
    return res.status(400).json({ error: "connectionId, orderId i ispravan status su obavezni." });
  }
  const connection = getConnections(req.company).find((c) => c.id === connectionId);
  if (!connection) return res.status(404).json({ error: "Nepoznata WooCommerce prodavnica." });

  try {
    const { data } = await createWooClient(connection).put(`orders/${orderId}`, { status });
    const order = mapOrder(data, null);
    applyWebhookOrder(connection.id, order);
    res.json({
      status: order.status,
      fiscalized: order.fiscalized,
      fiscalizedOutside: fiscalOutsideCheck(connection)(order),
    });
  } catch (err) {
    console.error(`[order-status] ${connection.siteUrl} #${orderId}:`, err?.message);
    res.status(400).json({ error: statusChangeError(err) });
  }
});

module.exports = router;
