import { useEffect, useState } from "react";
import { fetchSettings, updateSettings } from "../../api/settings";
import { fetchGa4Status } from "../../api/ga4";
import { TOOLS } from "./catalog";
import { filterEntitledModules, useEnabledPremiumModules } from "../../lib/premiumModules";
import { retryable } from "../../lib/fetchWithRetry";
import { setOrdersToolEnabled } from "../../lib/ordersTool";

// A transient failure here (dev server mid-restart, a dropped connection)
// used to be swallowed silently, permanently leaving stale/unfiscalized
// tracking stuck at their optimistic useState(true) default for that page
// view regardless of what's actually saved — see lib/fetchWithRetry.
const fetchSettingsWithRetry = retryable(fetchSettings);

// Premium tools (e.g. Napredna analiza prodaje) aren't part of this
// open-source checkout — each one lives in the private ecommnode-premium
// repo and is only vendored locally into app/src/premium/<name>/
// analyticsTab.jsx (gitignored). If none are present, the glob matches
// nothing and no premium cards render. Which of the present ones render
// for this company is further gated by firme.enabled_premium_modules
// (see lib/premiumModules).
const premiumAnalyticsModules = import.meta.glob("../../premium/*/analyticsTab.jsx", {
  eager: true,
});

// A second flavor of premium tool (e.g. Kontrola zaliha) surfaces here
// too, but opens into IT Infrastruktura instead of Analitika once turned
// on — same toolCard shape, different home page. Tagged with `origin` so
// the "Otvori u ..." button below knows where to send the user; a module
// can supply a toolCard on EITHER file (or neither, like Eurocom, which
// has no card here at all) but not both, so there's no de-dup concern.
const premiumItInfraModules = import.meta.glob("../../premium/*/itInfraTab.jsx", {
  eager: true,
});

// A third flavor (e.g. Interni nalozi) opens into Porudžbine instead —
// same toolCard/origin pattern as the two above.
const premiumOrdersModules = import.meta.glob("../../premium/*/ordersTab.jsx", {
  eager: true,
});

// A toolCard with `free: true` lives in ecommnode-premium like the others
// and is switched on the same way (enabledPremiumTools), but is free — it
// renders without the "Premium" badge.
//
// Where a premium tool's "Otvori u ..." button sends the user, keyed by the
// `origin` tag set above. Falls back to Analitika (the original, only
// destination before it-administracija/porudzbine existed).
const ORIGIN_TARGETS = {
  "it-administracija": { hash: "/it-infrastruktura", label: "Otvori u IT administraciji" },
  porudzbine: { hash: "/porudzbine", label: "Otvori u Porudžbinama" },
  analitika: { hash: "/analitika", label: "Otvori u Analitici" },
};

function originTarget(origin) {
  return ORIGIN_TARGETS[origin] || ORIGIN_TARGETS.analitika;
}

function OrdersRequirementNote() {
  return (
    <p className="tool-card-requirement-note">
      Radi unutar stranice Porudžbine — prvo uključi alatku „Porudžbine".
    </p>
  );
}

function ToolStatus({ enabled }) {
  return (
    <span className={"tool-status" + (enabled ? " on" : "")}>
      {enabled ? "Uključeno" : "Isključeno"}
    </span>
  );
}

function ToolsSkeleton() {
  return (
    <>
      {[0, 1].map((i) => (
        <div className="integration-card order-skeleton" key={i}>
          <div className="skeleton-line" style={{ width: "40%" }} />
          <div className="skeleton-line" style={{ width: "70%" }} />
        </div>
      ))}
    </>
  );
}

export default function AlatiSection() {
  const [filter, setFilter] = useState("moje");
  // Neutral/unknown until the real fetch resolves — the "Moje alatke" list
  // below only ever renders once `loading` is false, but these defaults
  // matter too: with the old optimistic `true`, a component that reads
  // enabledMap before that render gate settles (e.g. a fast re-render
  // triggered by a sibling state update) would still see wrong data.
  const [ordersEnabled, setOrdersEnabled] = useState(false);
  const [staleEnabled, setStaleEnabled] = useState(false);
  const [staleThreshold, setStaleThreshold] = useState("");
  const [staleSaved, setStaleSaved] = useState(false);
  const [unfiscalizedEnabled, setUnfiscalizedEnabled] = useState(false);
  const [personalizationEnabled, setPersonalizationEnabled] = useState(false);
  const [personalizationProductIds, setPersonalizationProductIds] = useState("");
  const [personalizationSaved, setPersonalizationSaved] = useState(false);
  const [enabledPremiumTools, setEnabledPremiumTools] = useState([]);
  // The tool whose settings are open. A toolCard (or catalog.jsx entry) may bring its own
  // Settings component ({ onClose }, renders a modal); its card then gets a
  // "Podešavanja" button while the tool is on.
  const [settingsTool, setSettingsTool] = useState(null);
  const [loading, setLoading] = useState(true);
  // Some premium tools (e.g. Sales Funnel Simulator) are useless without a
  // GA4 connection — rather than let a merchant switch one on and land on
  // an empty "poveži GA4" page every time, the toggle itself is disabled
  // up front for any toolCard that declares `requiresGa4`.
  const [hasGa4, setHasGa4] = useState(true);
  const { enabledPremiumModules, loading: premiumLoading } = useEnabledPremiumModules();
  // Both the built-in tools (settings.json) and the premium tool list
  // (firme.enabled_premium_modules) have to be known before "Moje alatke"
  // can say anything true — showing one before the other resolves is
  // exactly the "Eurocom-style" late pop-in bug, just for tools instead of
  // integrations.
  const pageLoading = loading || premiumLoading;
  const PREMIUM_TOOLS = [
    ...filterEntitledModules(premiumAnalyticsModules, enabledPremiumModules)
      .map(([, mod]) => mod)
      .filter((mod) => mod.toolCard)
      .map((mod) => ({ ...mod.toolCard, origin: "analitika" })),
    ...filterEntitledModules(premiumItInfraModules, enabledPremiumModules)
      .map(([, mod]) => mod)
      .filter((mod) => mod.toolCard)
      .map((mod) => ({ ...mod.toolCard, origin: "it-administracija" })),
    ...filterEntitledModules(premiumOrdersModules, enabledPremiumModules)
      .map(([, mod]) => mod)
      .filter((mod) => mod.toolCard)
      .map((mod) => ({ ...mod.toolCard, origin: "porudzbine" })),
  ];

  useEffect(() => {
    let cancelled = false;
    fetchSettingsWithRetry()
      .then((data) => {
        if (cancelled) return;
        setOrdersEnabled(data.ordersEnabled !== false);
        setStaleEnabled(data.staleTrackingEnabled !== false);
        setStaleThreshold(String(data.staleOrderThresholdDays ?? 30));
        setUnfiscalizedEnabled(data.unfiscalizedTrackingEnabled !== false);
        setPersonalizationEnabled(data.personalizationEnabled === true);
        setPersonalizationProductIds((data.personalizationProductIds || []).join(", "));
        setEnabledPremiumTools(data.enabledPremiumTools || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    fetchGa4Status()
      .then((data) => setHasGa4((data.connections || []).length > 0))
      .catch(() => {});
  }, []);

  const enabledMap = {
    orders: ordersEnabled,
    stale: staleEnabled,
    unfiscalized: unfiscalizedEnabled,
    personalization: personalizationEnabled,
  };

  const toggleOrders = (enabled) => {
    setOrdersEnabled(enabled);
    setOrdersToolEnabled(enabled);
    updateSettings({ ordersEnabled: enabled }).catch(() => {
      setOrdersEnabled(!enabled);
      setOrdersToolEnabled(!enabled);
    });
  };

  const toggleStale = (enabled) => {
    setStaleEnabled(enabled);
    updateSettings({ staleTrackingEnabled: enabled }).catch(() => {});
  };

  const toggleUnfiscalized = (enabled) => {
    setUnfiscalizedEnabled(enabled);
    updateSettings({ unfiscalizedTrackingEnabled: enabled }).catch(() => {});
  };

  const togglePersonalization = (enabled) => {
    setPersonalizationEnabled(enabled);
    updateSettings({ personalizationEnabled: enabled }).catch(() => {});
  };

  const savePersonalizationProductIds = () => {
    const ids = personalizationProductIds
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    updateSettings({ personalizationProductIds: ids })
      .then(() => {
        setPersonalizationSaved(true);
        setTimeout(() => setPersonalizationSaved(false), 2000);
      })
      .catch(() => {});
  };

  // A toolCard may declare onToggle(enabled) for state the tool keeps on
  // its own side (e.g. Raspodela porudžbina's is_active flag in Supabase,
  // which is what actually starts/pauses its automation) — called once the
  // shared on/off switch itself is saved.
  const togglePremiumTool = (tool, enabled) => {
    const next = enabled
      ? [...enabledPremiumTools, tool.key]
      : enabledPremiumTools.filter((k) => k !== tool.key);
    setEnabledPremiumTools(next);
    updateSettings({ enabledPremiumTools: next })
      .then(() => tool.onToggle?.(enabled))
      .catch(() => {});
  };

  const toggleHandlers = {
    orders: toggleOrders,
    stale: toggleStale,
    unfiscalized: toggleUnfiscalized,
    personalization: togglePersonalization,
  };

  const saveStaleThreshold = () => {
    const n = Number(staleThreshold);
    if (!Number.isFinite(n) || n <= 0) return;
    updateSettings({ staleOrderThresholdDays: n })
      .then(() => {
        setStaleSaved(true);
        setTimeout(() => setStaleSaved(false), 2000);
      })
      .catch(() => {});
  };

  const myTools = TOOLS.filter((t) => enabledMap[t.key]);
  const myPremiumTools = PREMIUM_TOOLS.filter((t) => enabledPremiumTools.includes(t.key));

  return (
    <>
      <div className="settings-header">
        <h1 className="settings-title">Svi alati</h1>
        <p className="settings-subtitle">
          Automatski nadzor nad zakonskim rokovima u poslovanju — uključi ili isključi svaku
          alatku po potrebi.
        </p>
      </div>

      <div className="filter-tabs">
        <button
          type="button"
          className={"filter-tab" + (filter === "moje" ? " active" : "")}
          onClick={() => setFilter("moje")}
        >
          Moje alatke
        </button>
        <button
          type="button"
          className={"filter-tab" + (filter === "sve" ? " active" : "")}
          onClick={() => setFilter("sve")}
        >
          Sve alatke
        </button>
      </div>

      {pageLoading ? (
        <ToolsSkeleton />
      ) : filter === "moje" ? (
        myTools.length === 0 && myPremiumTools.length === 0 ? (
          <div className="empty-hint">Još uvek nemaš aktivnih alatki.</div>
        ) : (
          <>
            {myPremiumTools.map((t) => (
              <div className="integration-card" key={t.key}>
                <span className="tool-badge">
                  <t.icon />
                </span>
                <div className="integration-info">
                  <p className="integration-name">
                    {t.name}
                    {t.free ? (
                      <span className="status-pill">Uključeno</span>
                    ) : (
                      <span className="status-pill premium">Premium</span>
                    )}
                  </p>
                  <p className="integration-site">{t.shortDesc}</p>
                </div>
                {t.Settings && (
                  <button
                    type="button"
                    className="tool-card-open-btn tool-card-open-btn-inline"
                    onClick={() => setSettingsTool(t)}
                  >
                    Podešavanja
                  </button>
                )}
                <button
                  type="button"
                  className="tool-card-open-btn tool-card-open-btn-inline"
                  onClick={() => {
                    window.location.hash = originTarget(t.origin).hash;
                  }}
                >
                  {originTarget(t.origin).label}
                </button>
                <button
                  className="integration-remove"
                  type="button"
                  onClick={() => togglePremiumTool(t, false)}
                >
                  Isključi
                </button>
              </div>
            ))}

            {myTools.map((t) => (
              <div className="integration-card" key={t.key}>
                <span className="tool-badge">
                  <t.icon />
                </span>
                <div className="integration-info">
                  <p className="integration-name">
                    {t.name}
                    <span className="status-pill">Uključeno</span>
                  </p>
                  <p className="integration-site">{t.shortDesc}</p>
                </div>
                {t.Settings && (
                  <button
                    type="button"
                    className="tool-card-open-btn tool-card-open-btn-inline"
                    onClick={() => setSettingsTool(t)}
                  >
                    Podešavanja
                  </button>
                )}
                {t.openHash && (
                  <button
                    type="button"
                    className="tool-card-open-btn tool-card-open-btn-inline"
                    onClick={() => {
                      window.location.hash = t.openHash;
                    }}
                  >
                    {ORIGIN_TARGETS.porudzbine.label}
                  </button>
                )}
                <button
                  className="integration-remove"
                  type="button"
                  onClick={() => toggleHandlers[t.key](false)}
                >
                  Isključi
                </button>
              </div>
            ))}
          </>
        )
      ) : (
        <div className="integration-grid tool-grid">
          {PREMIUM_TOOLS.map((t) => {
            const enabled = enabledPremiumTools.includes(t.key);
            const blockedByGa4 = t.requiresGa4 && !hasGa4 && !enabled;
            const blockedByOrders = t.origin === "porudzbine" && !ordersEnabled && !enabled;
            return (
              <div className="integration-grid-card" key={t.key}>
                <div className="tool-card-head">
                  <span className="tool-badge">
                    <t.icon />
                  </span>
                  <p className="integration-grid-name">
                    {t.name}
                    {!t.free && <span className="status-pill premium">Premium</span>}
                  </p>
                </div>

                <p className="integration-grid-desc">{t.shortDesc}</p>
                {blockedByGa4 && (
                  <p className="tool-card-requirement-note">
                    Zahteva Google Analytics 4 — poveži ga u Podešavanja → Integracije pre uključivanja.
                  </p>
                )}
                {blockedByOrders && <OrdersRequirementNote />}

                <div className="tool-card-footer">
                  <div className="tool-card-toggle-row">
                    <ToolStatus enabled={enabled} />
                    <input
                      className="toggle"
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => togglePremiumTool(t, e.target.checked)}
                      disabled={loading || blockedByGa4 || blockedByOrders}
                      aria-label={`Uključi/isključi: ${t.name}`}
                    />
                  </div>
                  {enabled && t.Settings && (
                    <button type="button" className="tool-card-open-btn" onClick={() => setSettingsTool(t)}>
                      Podešavanja
                    </button>
                  )}
                  {enabled && (
                    <button
                      type="button"
                      className="tool-card-open-btn"
                      onClick={() => {
                        window.location.hash = originTarget(t.origin).hash;
                      }}
                    >
                      {originTarget(t.origin).label}
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {TOOLS.map((t) => {
            const blockedByOrders = t.requiresOrders && !ordersEnabled && !enabledMap[t.key];
            return (
            <div className="integration-grid-card" key={t.key}>
              <div className="tool-card-head">
                <span className="tool-badge">
                  <t.icon />
                </span>
                <p className="integration-grid-name">{t.name}</p>
              </div>

              <p className="integration-grid-desc">{t.desc}</p>
              {blockedByOrders && <OrdersRequirementNote />}

              <div className="tool-card-footer">
                <div className="tool-card-toggle-row">
                  <ToolStatus enabled={enabledMap[t.key]} />
                  <input
                    className="toggle"
                    type="checkbox"
                    checked={enabledMap[t.key]}
                    onChange={(e) => toggleHandlers[t.key](e.target.checked)}
                    disabled={loading || blockedByOrders}
                    aria-label={`Uključi/isključi: ${t.name}`}
                  />
                </div>
                {t.key === "stale" && (
                  <div className="stale-threshold-field">
                    <label className="settings-row-label" htmlFor="alati-stale-days">
                      Broj dana
                    </label>
                    <input
                      id="alati-stale-days"
                      className="settings-input"
                      type="number"
                      min="1"
                      value={staleThreshold}
                      onChange={(e) => setStaleThreshold(e.target.value)}
                      onBlur={saveStaleThreshold}
                      disabled={!staleEnabled || loading}
                    />
                    {staleSaved && <span className="stale-saved-hint">Sačuvano</span>}
                  </div>
                )}
                {t.key === "personalization" && (
                  <div className="stale-threshold-field">
                    <label className="settings-row-label" htmlFor="alati-personalization-products">
                      ID ili šifra (SKU) proizvoda, odvojeni zarezom
                    </label>
                    <input
                      id="alati-personalization-products"
                      className="settings-input"
                      type="text"
                      placeholder="npr. 123, ABC-456"
                      value={personalizationProductIds}
                      onChange={(e) => setPersonalizationProductIds(e.target.value)}
                      onBlur={savePersonalizationProductIds}
                      disabled={!personalizationEnabled || loading}
                    />
                    {personalizationSaved && <span className="stale-saved-hint">Sačuvano</span>}
                  </div>
                )}
                {t.Settings && enabledMap[t.key] && (
                  <button type="button" className="tool-card-open-btn" onClick={() => setSettingsTool(t)}>
                    Podešavanja
                  </button>
                )}
                {t.openHash && enabledMap[t.key] && (
                  <button
                    type="button"
                    className="tool-card-open-btn"
                    onClick={() => {
                      window.location.hash = t.openHash;
                    }}
                  >
                    {ORIGIN_TARGETS.porudzbine.label}
                  </button>
                )}
              </div>
            </div>
            );
          })}
        </div>
      )}

      {settingsTool && <settingsTool.Settings onClose={() => setSettingsTool(null)} />}
    </>
  );
}
