import { useEffect, useState } from "react";
import { useDataRefresh } from "../../lib/dataRefresh";
import { fetchMetaStatus, fetchMetaPerformance } from "../../api/meta";
import QuadrantCard from "../../components/QuadrantCard";
import MetaTrendChart from "../../components/charts/MetaTrendChart";
import DateRangePicker, { PRESETS } from "../../components/DateRangePicker";
import { siteLabel } from "../../utils/site";
import { formatKpiValue } from "../../utils/format";
import Pagination from "../../components/Pagination";
import FunnelSteps from "../../components/FunnelSteps";

const YEAR_PRESET = PRESETS.find((p) => p.key === "year");

const METRICS = [
  {
    key: "spend",
    label: "Potrošnja",
    format: "currency",
    definition: "Ukupno potrošeno na Meta oglase u izabranom periodu.",
  },
  {
    key: "impressions",
    label: "Prikazi",
    format: "integer",
    definition: "Koliko puta su se oglasi prikazali u izabranom periodu.",
  },
  {
    key: "clicks",
    label: "Klikovi",
    format: "integer",
    definition: "Ukupan broj klikova na oglase u izabranom periodu.",
  },
  {
    key: "ctr",
    label: "CTR",
    format: "percent",
    definition: "Klikovi podeljeni sa prikazima.",
  },
  {
    key: "cpc",
    label: "CPC",
    format: "currency",
    definition: "Prosečna cena po kliku (Potrošnja / Klikovi).",
  },
  {
    key: "purchases",
    label: "Kupovine",
    format: "integer",
    definition: "Broj kupovina koje Meta pripisuje oglasima (purchase pixel/CAPI događaj).",
  },
  {
    key: "siteOrders",
    label: "Porudžbine sa sajta",
    format: "integer",
    definition:
      "Porudžbine iz prodavnice čiji UTM (WooCommerce izvor porudžbine) vodi na kampanju ili oglas ovog naloga — utm_campaign = ID kampanje, utm_content = ID oglasa. Ne zavisi od Meta piksela ni pristanka na kolačiće. Statusi: u obradi, završene i na čekanju.",
  },
  {
    key: "cpa",
    label: "CPA",
    format: "currency",
    definition: "Prosečna cena po kupovini (Potrošnja / Kupovine) — Cost Per Acquisition.",
  },
  {
    key: "cac",
    label: "CAC",
    format: "currency",
    definition:
      "Customer Acquisition Cost — prosečna cena akvizicije novog kupca (Potrošnja / Broj novih kupaca u periodu — kupac čija je prva ikad porudžbina u WooCommerce prodavnicama povezanim sa ovim oglasnim nalogom baš u ovom periodu).",
  },
  {
    key: "mer",
    label: "MER",
    format: "multiplier",
    definition:
      "Marketing Efficiency Ratio — ukupan prihod sajtova povezanih sa ovim oglasnim nalogom (svi kanali, ne samo Meta) podeljen ukupnom potrošnjom naloga. Ne zavisi od Meta atribucije ni piksela. Po sajtu: tabela „MER po sajtu”.",
  },
];

// ROAS below 1 = the campaign brought back less than it cost (by Meta's own
// attribution); 1–2 is break-even territory once product cost and shipping
// are counted; above 3 is clearly profitable. Same tiers color the cell.
function formatMultiplier(value) {
  return value == null ? "—" : `${value.toFixed(2).replace(".", ",")}×`;
}

function roasStyle(roas) {
  if (roas == null) return undefined;
  if (roas < 1) return { color: "#c0392b", fontWeight: 600 };
  if (roas < 2) return { color: "#92650a", fontWeight: 600 };
  if (roas >= 3) return { color: "#2f7d55", fontWeight: 600 };
  return { fontWeight: 600 };
}

// Case- and diacritic-insensitive: "cokolada" finds "Čokolada", and "đ",
// "dj" and "d" all match each other ("Djordje"/"Dordje" find "Đorđe") —
// đ has no NFD decomposition, so it's mapped by hand.
function normalizeSearch(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/dj/g, "d")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

function matchesSearch(query, ...fields) {
  const q = normalizeSearch(query);
  if (!q) return true;
  return fields.some((f) => normalizeSearch(f).includes(q));
}

function TableSearch({ value, onChange, placeholder }) {
  return (
    <div className="orders-search">
      <input
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
    </div>
  );
}

// "Prikazano 3 od 12" — only while a search/filter actually narrows the list.
function FilteredCount({ shown, total, noun }) {
  if (shown === total) return null;
  return (
    <p className="chart-subtitle" style={{ marginBottom: 10 }}>
      Prikazano {shown} od {total} {noun}
    </p>
  );
}

const CAMPAIGN_SORTS = {
  spend: (a, b) => b.spend - a.spend,
  roas: (a, b) => (b.roas ?? -1) - (a.roas ?? -1),
  profit: (a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity),
  siteOrders: (a, b) => (b.siteOrders ?? -1) - (a.siteOrders ?? -1) || b.spend - a.spend,
};

function TopCampaignsTable({ rows, loading, currency }) {
  const [sortKey, setSortKey] = useState("spend");
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const filteredRows = rows
    .filter((r) => statusFilter === "all" || r.status === statusFilter)
    .filter((r) => matchesSearch(query, r.campaign, r.campaignId))
    .sort(CAMPAIGN_SORTS[sortKey]);
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [sortKey, statusFilter, query, pageSize, rows]);

  return (
    <div className="chart-card">
      <div className="chart-card-head">
        <div>
          <h3>Kampanje</h3>
          <p className="chart-subtitle">
            Potrošnja, prihod i ROAS po kampanji (prihod i kupovine po Meta atribuciji) — za
            prebacivanje budžeta sa kampanja koje jedva preživljavaju na one koje donose profit.
            „Sa sajta” = porudžbine iz prodavnice po UTM-u kampanje, nezavisno od Meta piksela.
          </p>
        </div>
        {rows.length > 0 && (
          <div className="table-toolbar">
            <TableSearch value={query} onChange={setQuery} placeholder="Pretraži kampanje ili ID..." />
            <label className="per-page-select">
              Sortiraj
              <select value={sortKey} onChange={(e) => setSortKey(e.target.value)}>
                <option value="spend">Po potrošnji</option>
                <option value="roas">Po ROAS-u</option>
                <option value="profit">Po profitu</option>
                <option value="siteOrders">Po porudžbinama sa sajta</option>
              </select>
            </label>
            <label className="per-page-select">
              Status
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">Sve</option>
                <option value="active">Aktivne</option>
                <option value="inactive">Neaktivne</option>
              </select>
            </label>
            <label className="per-page-select">
              Po stranici
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="empty-hint">{loading ? "Učitavanje…" : "Nema podataka."}</div>
      ) : filteredRows.length === 0 ? (
        <div className="empty-hint">
          {query.trim() ? `Nema kampanja za „${query.trim()}”.` : "Nema kampanja za izabrani status."}
        </div>
      ) : (
        <>
          <FilteredCount shown={filteredRows.length} total={rows.length} noun="kampanja" />
          <div className="orders-items-table-wrap">
            <table className="orders-items-table meta-ads-table">
              <thead>
                <tr>
                  <th>Kampanja</th>
                  <th>Status</th>
                  <th>Početak</th>
                  <th>Cena po danu</th>
                  <th>Broj dana</th>
                  <th>Ukupno</th>
                  <th>Reach</th>
                  <th>Impression</th>
                  <th>Clicks</th>
                  <th>Follows</th>
                  <th>Broj kupaca</th>
                  <th>Zarada</th>
                  <th title="Porudžbine iz prodavnice sa UTM-om ove kampanje">Porudžbine sa sajta</th>
                  <th title="Iznos porudžbina sa sajta, u valuti naloga">Prihod sa sajta</th>
                  <th title="Prihod sa sajta / potrošnja">ROAS sajt</th>
                  <th>CTR</th>
                  <th>CPC</th>
                  <th>CPF</th>
                  <th>CPA</th>
                  <th>ROAS</th>
                  <th>Profit</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row, i) => (
                  <tr key={row.campaignId || i}>
                    <td className="gsc-key-cell">
                      {row.campaign || "—"}
                      {/* ID kampanje = vrednost {{campaign.id}} iz UTM linka (GA4 „Session campaign”). */}
                      {row.campaignId && <div className="meta-ads-id">ID: {row.campaignId}</div>}
                    </td>
                    <td>
                      <span className={"status-pill" + (row.status === "active" ? "" : " inactive")}>
                        {row.status === "active" ? "Aktivna" : "Neaktivna"}
                      </span>
                    </td>
                    <td>{formatDate(row.start)}</td>
                    <td>{formatKpiValue("currency", row.pricePerDay, currency)}</td>
                    <td>{row.days ?? "—"}</td>
                    <td>{formatKpiValue("currency", row.spend, currency)}</td>
                    <td>{formatKpiValue("integer", row.reach)}</td>
                    <td>{formatKpiValue("integer", row.impressions)}</td>
                    <td>{formatKpiValue("integer", row.clicks)}</td>
                    <td>{formatKpiValue("integer", row.follows)}</td>
                    <td>{formatKpiValue("integer", row.purchases)}</td>
                    <td>{formatKpiValue("currency", row.revenue, row.revenueCurrency || currency)}</td>
                    <td>{formatKpiValue("integer", row.siteOrders)}</td>
                    <td>{formatKpiValue("currency", row.siteRevenue, currency)}</td>
                    <td style={roasStyle(row.siteRoas)}>{formatMultiplier(row.siteRoas)}</td>
                    <td>{formatKpiValue("percent", row.ctr)}</td>
                    <td>{formatKpiValue("currency", row.cpc, currency)}</td>
                    <td>{formatKpiValue("currency", row.cpf, currency)}</td>
                    <td>{formatKpiValue("currency", row.cpa, currency)}</td>
                    <td style={roasStyle(row.roas)}>
                      {row.roas == null ? "—" : `${row.roas.toFixed(2).replace(".", ",")}×`}
                    </td>
                    <td>{formatKpiValue("currency", row.profit, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={safePage} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}

// MER per store: one ad account often advertises several stores — each
// ad is tied to a store by its website link (server: meta.adStoreId), so
// papagaj.rs' row only has papagaj.rs' revenue and ads.
function MerByStoreTable({ rows, unattributedSpend, loading, currency }) {
  if (rows.length < 2 && !loading) return null;
  return (
    <div className="chart-card">
      <div className="chart-card-head">
        <div>
          <h3>MER po sajtu</h3>
          <p className="chart-subtitle">
            Ukupan prihod sajta (svi kanali) / potrošnja na oglase koji vode na taj sajt. ROAS = prihod koji
            Meta pripisuje tim oglasima / ista potrošnja.
          </p>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="empty-hint">{loading ? "Učitavanje…" : "Nema podataka."}</div>
      ) : (
        <>
          <div className="orders-items-table-wrap">
            <table className="orders-items-table">
              <thead>
                <tr>
                  <th>Sajt</th>
                  <th>Ukupan prihod</th>
                  <th>Potrošnja</th>
                  <th>MER</th>
                  <th>ROAS</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.connectionId}>
                    <td className="gsc-key-cell">{siteLabel(row.siteUrl)}</td>
                    <td>{formatKpiValue("currency", row.revenue, row.currency)}</td>
                    <td>{formatKpiValue("currency", row.spend, currency)}</td>
                    <td style={roasStyle(row.mer)}>
                      {row.mer == null ? "—" : `${row.mer.toFixed(2).replace(".", ",")}×`}
                    </td>
                    <td style={roasStyle(row.roas)}>
                      {row.roas == null ? "—" : `${row.roas.toFixed(2).replace(".", ",")}×`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {unattributedSpend > 0 && (
            <p className="chart-subtitle" style={{ marginTop: 10 }}>
              {formatKpiValue("currency", unattributedSpend, currency)} potrošnje je na oglasima bez linka ka
              sajtu (posete profilu, poruke…) — nije pripisano nijednom sajtu, ali ulazi u ukupan MER naloga.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// Pixel funnel per site — each step's rate is against the previous step, and
// the hint says where the problem usually is when that rate is low.
const FUNNEL_STEPS = [
  { key: "linkClicks", label: "Klik na link", hint: "Klikovi na link oglasa (ne svi klikovi na oglas)." },
  {
    key: "landingViews",
    label: "Stranica se učitala",
    benchmark: 70,
    problem: "Stranica je spora (posebno na mobilnom) — ljudi odu pre nego što se učita.",
  },
  {
    key: "viewContent",
    label: "Otvoren proizvod",
    benchmark: 60,
    problem: "Odredišna stranica ne vodi dalje ka proizvodima.",
  },
  {
    key: "addToCart",
    label: "Dodato u korpu",
    benchmark: 5,
    problem: "Proizvodi se gledaju, ali ne stavljaju u korpu: cena, popust, slike/opis ili zalihe.",
  },
  {
    key: "initiateCheckout",
    label: "Započeta kupovina",
    benchmark: 40,
    problem: "Korpa se puni, ali se ne kreće na kasu — najčešće iznenadi cena dostave.",
  },
  {
    key: "purchases",
    label: "Kupovina",
    benchmark: 40,
    problem: "Napuštaju kasu — forma je duga ili fali željeni način plaćanja.",
  },
];

function FunnelByStore({ rows, loading, currency }) {
  return (
    <div className="chart-card">
      <div className="chart-card-head">
        <div>
          <h3>Levak po sajtu</h3>
          <p className="chart-subtitle">
            Gde ljudi iz oglasa otpadaju — Meta pixel događaji koje Meta pripisuje oglasima koji vode na taj sajt
            (atribucioni prozor oglasa), ne sav saobraćaj sajta. Broje se događaji, pa „Otvoren proizvod” može preći
            100 % (jedna osoba otvori više proizvoda). Orijentiri su okvirni proseci za e-prodavnice, ne pravilo.
          </p>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="empty-hint">{loading ? "Učitavanje…" : "Nema oglasa sa linkom ka sajtu u ovom periodu."}</div>
      ) : (
        rows.map((row) => (
          <FunnelSteps
            key={row.connectionId}
            steps={FUNNEL_STEPS}
            values={row}
            siteUrl={row.siteUrl}
            topLabel="Od klikova"
            topNoun="klikova"
            lastNoun="kupovina"
            aside={`Potrošnja: ${formatKpiValue("currency", row.spend, currency)}`}
          />
        ))
      )}
    </div>
  );
}

const AD_TYPE_LABELS = {
  PHOTO: "Slika",
  VIDEO: "Video",
  SHARE: "Deljeni link",
  LINK: "Link",
  STATUS: "Status",
  CAROUSEL: "Karusel",
};

function formatDate(iso) {
  return iso ? iso.slice(0, 10) : "—";
}

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50];

function AllAdsTable({ rows, loading, currency }) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const [query, setQuery] = useState("");

  const filteredRows = rows
    .filter((r) => statusFilter === "all" || r.status === statusFilter)
    .filter((r) => matchesSearch(query, r.adName, r.campaign));
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  // Land back on page 1 whenever the filter, page size, or underlying data
  // changes — otherwise a narrower filter can leave you stranded on a page
  // past the end.
  useEffect(() => {
    setPage(1);
  }, [statusFilter, query, pageSize, rows]);

  return (
    <div className="chart-card">
      <div className="chart-card-head">
        <div>
          <h3>Sve kampanje</h3>
          <p className="chart-subtitle">Detaljan pregled svih objava u izabranom periodu</p>
        </div>
        {rows.length > 0 && (
          <div className="table-toolbar">
            <TableSearch value={query} onChange={setQuery} placeholder="Pretraži objave ili kampanje..." />
            <label className="per-page-select">
              Status
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">Sve</option>
                <option value="active">Aktivne</option>
                <option value="inactive">Neaktivne</option>
              </select>
            </label>
            <label className="per-page-select">
              Po stranici
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="empty-hint">{loading ? "Učitavanje…" : "Nema podataka."}</div>
      ) : filteredRows.length === 0 ? (
        <div className="empty-hint">
          {query.trim() ? `Nema objava za „${query.trim()}”.` : "Nema objava za izabrani status."}
        </div>
      ) : (
        <>
          <FilteredCount shown={filteredRows.length} total={rows.length} noun="objava" />
          <div className="orders-items-table-wrap">
            <table className="orders-items-table meta-ads-table">
              <thead>
                <tr>
                  <th>Ime objave</th>
                  <th>Status</th>
                  <th>Početak</th>
                  <th>Cena po danu</th>
                  <th>Broj dana</th>
                  <th>Ukupno</th>
                  <th>Tip objave</th>
                  <th>Reach</th>
                  <th>Impression</th>
                  <th>Clicks</th>
                  <th>Follows</th>
                  <th>Broj kupaca</th>
                  <th>Zarada</th>
                  <th title="Porudžbine iz prodavnice sa UTM-om ovog oglasa (utm_content)">Porudžbine sa sajta</th>
                  <th title="Iznos porudžbina sa sajta, u valuti naloga">Prihod sa sajta</th>
                  <th>CTR</th>
                  <th>CPC</th>
                  <th>CPF</th>
                  <th>CPA</th>
                  <th>Profit</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row, i) => (
                  <tr key={i}>
                    <td className="gsc-key-cell">{row.adName || "—"}</td>
                    <td>
                      <span
                        className={"status-pill" + (row.status === "active" ? "" : " inactive")}
                      >
                        {row.status === "active" ? "Aktivna" : "Neaktivna"}
                      </span>
                    </td>
                    <td>{formatDate(row.start)}</td>
                    <td>{formatKpiValue("currency", row.pricePerDay, currency)}</td>
                    <td>{row.days ?? "—"}</td>
                    <td>{formatKpiValue("currency", row.total, currency)}</td>
                    <td>{AD_TYPE_LABELS[row.adType] || row.adType || "—"}</td>
                    <td>{formatKpiValue("integer", row.reach)}</td>
                    <td>{formatKpiValue("integer", row.impressions)}</td>
                    <td>{formatKpiValue("integer", row.clicks)}</td>
                    <td>{formatKpiValue("integer", row.follows)}</td>
                    <td>{formatKpiValue("integer", row.purchases)}</td>
                    <td>{formatKpiValue("currency", row.revenue, row.revenueCurrency || currency)}</td>
                    <td>{formatKpiValue("integer", row.siteOrders)}</td>
                    <td>{formatKpiValue("currency", row.siteRevenue, currency)}</td>
                    <td>{formatKpiValue("percent", row.ctr)}</td>
                    <td>{formatKpiValue("currency", row.cpc, currency)}</td>
                    <td>{formatKpiValue("currency", row.cpf, currency)}</td>
                    <td>{formatKpiValue("currency", row.cpa, currency)}</td>
                    <td>{formatKpiValue("currency", row.profit, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={safePage} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}

export default function MetaAds() {
  const refresh = useDataRefresh();
  const [connections, setConnections] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [range, setRange] = useState(YEAR_PRESET.range);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [from, to] = range;
  const currency = data?.currency || "RSD";

  useEffect(() => {
    fetchMetaStatus()
      .then((res) => {
        const list = res.connections || [];
        setConnections(list);
        setSelectedId(list[0]?.id || "");
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedId) return undefined;
    let cancelled = false;
    const quiet = refresh.isQuiet();
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    fetchMetaPerformance(selectedId, from, to)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled && !quiet) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, from, to, refresh.tick]);

  return (
    <div className="analytics-page">
      <div className="settings-header">
        <h1 className="settings-title">Meta Ads</h1>
        <p className="settings-subtitle">Potrošnja i performanse oglasa za povezane naloge.</p>
      </div>

      <div className="analytics-filters">
        {connections.length > 1 && (
          <label className="per-page-select">
            Nalog
            <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} — {(c.targetSiteUrls || []).map(siteLabel).join(", ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <DateRangePicker from={from} to={to} onChange={(f, t) => setRange([f, t])} />
      </div>

      {error ? (
        <div className="woo-error">{error}</div>
      ) : (
        <>
          <QuadrantCard
            title="Potrošnja i performanse"
            metrics={METRICS}
            values={data?.totals}
            loading={loading}
            currency={currency}
            wide
          />

          <MerByStoreTable
            rows={data?.merByStore || []}
            unattributedSpend={data?.unattributedSpend || 0}
            loading={loading}
            currency={currency}
          />

          <FunnelByStore rows={data?.funnelByStore || []} loading={loading} currency={currency} />

          <MetaTrendChart series={data?.trend || []} currency={currency} />

          <TopCampaignsTable rows={data?.topCampaigns || []} loading={loading} currency={currency} />

          <AllAdsTable rows={data?.allAds || []} loading={loading} currency={currency} />
        </>
      )}
    </div>
  );
}
