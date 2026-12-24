import { useEffect, useRef, useState } from "react";
import { useDataRefresh } from "../lib/dataRefresh";
import {
  fetchWooOrders,
  fetchWooStatus,
  fetchStaleOrderCount,
  fetchUnfiscalizedCount,
  fetchPersonalizationCount,
  adjustOrderCallCount,
  setOrderRead,
} from "../api/woocommerce";
import { fetchShopifyStatus } from "../api/shopify";
import {
  ChevronDownIcon,
  OrdersIcon,
  ChatIcon,
  TruckIcon,
  StorePickupIcon,
  PhoneIcon,
  PlusIcon,
  MinusIcon,
  PersonalizeIcon,
  PrinterIcon,
} from "../icons";
import { printOrder } from "../utils/printOrder";
import PersonalizationModal from "../components/PersonalizationModal";
import { fetchCompletedPersonalizationOrders } from "../api/personalization";
import { siteLabel } from "../utils/site";
import woocommerceLogo from "../assets/woocommerce.png";
import shopifyLogo from "../assets/shopify.png";
import Pagination from "../components/Pagination";
import MultiSelect from "../components/MultiSelect";
import NoteTooltip from "../components/NoteTooltip";
import OrderStatusMenu from "../components/OrderStatusMenu";
import { ORDER_STATUS_OPTIONS, ORDER_STATUS_LABELS } from "../constants/orderStatuses";
import IconRail from "../components/IconRail";
import Messages from "./Messages";
import { fetchSettings } from "../api/settings";
import { filterEntitledModules, useEnabledPremiumModules } from "../lib/premiumModules";

const ORDERS_RAIL_ITEMS = [
  { key: "porudzbine", icon: OrdersIcon, label: "Porudžbine" },
  // Hidden while Facebook/Instagram/WhatsApp/Viber messaging integrations
  // are being sorted out on the Meta app side — see chat history.
  // { key: "poruke", icon: ChatIcon, label: "Poruke" },
];

// Premium tabs for this page (e.g. Interni nalozi) aren't part of this
// open-source checkout — vendored locally into app/src/premium/<name>/
// ordersTab.jsx (gitignored), same glob/entitlement/activation pattern as
// ItInfrastruktura.jsx's itInfraTab.jsx modules. See that file's comments
// for why the toolCard-key check against enabledPremiumTools exists.
const premiumOrdersModules = import.meta.glob("../premium/*/ordersTab.jsx", { eager: true });

// Premium per-order badge (e.g. the assigned worker's icon from Raspodela
// porudžbina) — a module's orderAssignee.jsx exports
// fetchOrderAssignees(orders) → { "connectionId:orderId": assignee } and a
// default component rendering one assignee. The module's server decides
// when there's anything to show (e.g. only while its tool is switched on).
const premiumAssigneeModules = import.meta.glob("../premium/*/orderAssignee.jsx", { eager: true });

// Premium per-order status chips (e.g. Interni nalozi: waiting for / went
// out in an internal order) — a module's orderInfo.jsx exports
// fetchOrderInfo(orders) → { "connectionId:orderId": info } and a default
// component rendering one info. Every entitled module gets its own chip.
// It may also export OrderActions ({ order, info, onChanged }) for the opened
// order (e.g. GLS: send a pickup order by courier after all); onChanged
// refetches the chips.
const premiumOrderInfoModules = import.meta.glob("../premium/*/orderInfo.jsx", { eager: true });

// Premium banners like the zastarele/nefiskalizovane ones (e.g. Praćenje
// porudžbina po statusu, set up in IT administracija) — a module's
// ordersBanner.js exports fetchBanners() → [{ id, view, viewArg, count,
// shortLabel, promptText, buttonLabel, activeText }] — shown as one pill in
// the warnings row (count + shortLabel, promptText as its tooltip). A click
// switches the list to /orders?view=&viewArg= (server/routes/orders.js
// premiumOrdersView). The
// module's server returns no banners while its tool is off.
const premiumBannerModules = Object.values(
  import.meta.glob("../premium/*/ordersBanner.js", { eager: true })
);

const PER_PAGE_OPTIONS = [10, 20, 30, 50];
// The server pulls new orders from each store at most once a minute
// (ordersCache.js's freshenOrders), so polling faster gains nothing.
const ORDERS_POLL_MS = 60 * 1000;

const FULFILLMENT_OPTIONS = [
  { value: "all", label: "Sve" },
  { value: "shipping", label: "Dostava" },
  { value: "pickup", label: "Lično preuzimanje" },
];

const FISCAL_OPTIONS = [
  { value: "all", label: "Sve" },
  { value: "yes", label: "Fiskalizovano" },
  { value: "no", label: "Nefiskalizovano" },
];

// Shown only while the "Personalizacija porudžbina" tool is on (server
// ignores ?personalized= otherwise). Personalized = the order has a product
// from that tool's list; izgravirano = marked done in its modal.
const PERSONALIZED_OPTIONS = [
  { value: "all", label: "Sve" },
  { value: "yes", label: "Personalizovane" },
  { value: "pending", label: "Nije izgravirano" },
  { value: "done", label: "Izgravirano" },
];

const STATUS_META = {
  pending: { label: ORDER_STATUS_LABELS.pending, className: "pending" },
  processing: { label: ORDER_STATUS_LABELS.processing, className: "processing" },
  "peak-obradjeno": { label: ORDER_STATUS_LABELS["peak-obradjeno"], className: "peak" },
  "na-cekanju": { label: ORDER_STATUS_LABELS["na-cekanju"], className: "onhold" },
  "on-hold": { label: ORDER_STATUS_LABELS["on-hold"], className: "onhold" },
  isporuka: { label: ORDER_STATUS_LABELS.isporuka, className: "processing" },
  completed: { label: ORDER_STATUS_LABELS.completed, className: "completed" },
  "zavrseno-2": { label: ORDER_STATUS_LABELS["zavrseno-2"], className: "completed" },
  cancelled: { label: ORDER_STATUS_LABELS.cancelled, className: "cancelled" },
  refunded: { label: ORDER_STATUS_LABELS.refunded, className: "refunded" },
  failed: { label: ORDER_STATUS_LABELS.failed, className: "failed" },
};

const PLATFORM_LOGOS = {
  woocommerce: woocommerceLogo,
  shopify: shopifyLogo,
};

function PlatformLogo({ platform }) {
  const logo = PLATFORM_LOGOS[platform];
  if (!logo) return null;
  return <img className="order-source-logo" src={logo} alt="" />;
}

// Small hover-only label bubble, fixed-positioned from the trigger's real
// screen coords so it escapes .order-card's overflow:hidden clip (same
// technique as NoteTooltip, minus the click-to-pin behavior — this one is
// pure hover, no need to stay open on click).
function HoverLabel({ text, children }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState(null);
  const triggerRef = useRef(null);

  const show = () => {
    const rect = triggerRef.current.getBoundingClientRect();
    setCoords({ top: rect.top, left: rect.left + rect.width / 2 });
    setOpen(true);
  };

  return (
    <span
      className="hover-label"
      ref={triggerRef}
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
    >
      {children}
      {open && coords && (
        <span className="hover-label-bubble" style={{ top: coords.top, left: coords.left }}>
          {text}
        </span>
      )}
    </span>
  );
}

function FulfillmentIcon({ order }) {
  const pickup = order.isPickup;
  return (
    <HoverLabel text={pickup ? "Lično preuzimanje" : "Dostava"}>
      <span className={"order-fulfillment-icon" + (pickup ? " pickup" : " shipping")}>
        {pickup ? <StorePickupIcon /> : <TruckIcon />}
      </span>
    </HoverLabel>
  );
}

// Finds the first line item on the order that matches the merchant's
// personalizationProductIds allowlist (Podešavanja → Alati → Personalizacija
// porudžbina) — an order can only be personalized against one product at a
// time, so the first match wins. Merchants naturally know a product's SKU
// (printed on labels, used in their own catalog) rather than WooCommerce's
// internal numeric product_id, so the allowlist is matched against either,
// case-insensitively (SKUs can carry mixed case, e.g. "UslŠt").
function personalizableProductId(order, productIds) {
  if (!productIds || productIds.length === 0) return null;
  const normalizedIds = productIds.map((id) => String(id).trim().toLowerCase());
  for (const item of order.items || []) {
    const pid = String(item.productId ?? "");
    const sku = String(item.sku ?? "");
    // Return whichever value actually matched the allowlist — NOT
    // whichever the item happens to have, since a product's numeric
    // product_id and its SKU aren't interchangeable: the merchant may have
    // listed only the SKU, in which case sending the (unlisted) product_id
    // back to the server for validation would be rejected even though the
    // match was real (see server/routes/personalization.js's own check
    // against the same allowlist).
    if (pid && normalizedIds.includes(pid.toLowerCase())) return pid;
    if (sku && normalizedIds.includes(sku.toLowerCase())) return sku;
  }
  return null;
}

function PersonalizationIcon({ onClick, completed }) {
  return (
    <HoverLabel text={completed ? "Izgravirano" : "Personalizacija"}>
      <button
        type="button"
        className={"order-personalization-icon" + (completed ? " done" : "")}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        aria-label="Personalizacija porudžbine"
      >
        <PersonalizeIcon />
      </button>
    </HoverLabel>
  );
}

// Personal pickup, plus every order whose badge reads "Na čekanju" — that's
// pending, on-hold and Rotring's own na-cekanju (see ORDER_STATUS_LABELS).
const CALL_COUNTER_STATUSES = new Set(["pending", "on-hold", "na-cekanju"]);

function hasCallCounter(order) {
  return order.isPickup || CALL_COUNTER_STATUSES.has(order.status);
}

function CallCounter({ order, onCountChange }) {
  const [busy, setBusy] = useState(false);
  const count = order.callCount || 0;

  const adjust = (delta) => (e) => {
    e.stopPropagation();
    if (busy || (delta < 0 && count === 0)) return;
    setBusy(true);
    adjustOrderCallCount(order.connectionId, order.id, delta)
      .then((data) => onCountChange(data.count))
      .catch(() => {})
      .finally(() => setBusy(false));
  };

  return (
    <div
      className="order-call-counter"
      title="Koliko puta smo pozvali kupca"
      onClick={(e) => e.stopPropagation()}
    >
      <PhoneIcon />
      <button type="button" onClick={adjust(-1)} disabled={busy || count === 0} aria-label="Umanji broj poziva">
        <MinusIcon />
      </button>
      <span>{count}</span>
      <button type="button" onClick={adjust(1)} disabled={busy} aria-label="Uvećaj broj poziva">
        <PlusIcon />
      </button>
    </div>
  );
}

// Clickable on WooCommerce orders. Shopify's status is derived from payment
// and fulfillment, so there's nothing to set there.
// allowedStatuses: extra statuses a premium module allows for this order
// (Brend porudžbine: a Peak order may become "Obrađeno u Peak-u").
function StatusBadge({ order, siteUrl, onStatusChange, allowedStatuses = [] }) {
  const meta = STATUS_META[order.status] || { label: order.status, className: "default" };
  const className = "order-status-badge order-status-" + meta.className;
  if (order.platform === "shopify") {
    return <span className={className}>{meta.label}</span>;
  }
  return (
    <OrderStatusMenu
      order={order}
      siteUrl={siteUrl}
      allowPeak={allowedStatuses.includes("peak-obradjeno") || order.status === "peak-obradjeno"}
      badgeClassName={className}
      label={meta.label}
      onChanged={onStatusChange}
    />
  );
}

function FiscalBadge({ order }) {
  // Statuses chosen in the settings of "Praćenje nefiskalizovanih računa".
  const outside = !order.fiscalized && order.fiscalizedOutside;
  const fiscalized = order.fiscalized || outside;
  return (
    <span
      className={"order-status-badge " + (fiscalized ? "order-fiscal-yes" : "order-fiscal-no")}
    >
      {outside ? "Fiskalizovano van sajta" : fiscalized ? "Fiskalizovano" : "Nefiskalizovano"}
    </span>
  );
}

function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}. ${pad(d.getMonth() + 1)}. ${d.getFullYear()} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatAddress(address) {
  if (!address) return "";
  return [
    address.address1,
    address.address2,
    [address.postcode, address.city].filter(Boolean).join(" "),
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}

function formatAmount(value) {
  const n = Number(value) || 0;
  return n.toLocaleString("sr-RS", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

function sameAddress(a, b) {
  if (!a || !b) return false;
  return (
    a.address1 === b.address1 &&
    a.city === b.city &&
    a.postcode === b.postcode &&
    a.country === b.country
  );
}

function OrderCard({
  order,
  expanded,
  onToggle,
  onToggleRead,
  onCallCountChange,
  onStatusChange,
  personalizationProductId,
  personalizationCompleted,
  onOpenPersonalization,
  assignee,
  AssigneeBadge,
  infoChips,
  infoActions,
  allowedStatuses,
  siteUrl,
}) {
  const billingLine = formatAddress(order.billing);
  const shippingLine = formatAddress(order.shipping);
  // One address unless they really differ. A pickup order has nowhere to be
  // delivered to, so there it's always the customer's own.
  const shippingDiffers =
    !order.isPickup && order.shipping && shippingLine && !sameAddress(order.billing, order.shipping);
  const lineTotal = (item) => Number(item.total ?? item.price * item.quantity) || 0;
  const products = order.items.reduce((sum, item) => sum + lineTotal(item), 0);
  const delivery = Number(order.shippingTotal) || 0;
  // Fees, or tax on stores with prices entered without it; anything under a
  // dinar is only rounding.
  const other = Number(order.total) - products - delivery;
  const closed = ["cancelled", "failed", "refunded"].includes(order.status);

  return (
    <div className={
        "order-card" +
        (order.unread ? " order-card-unread" : "") +
        (closed ? " order-card-closed" : "") +
        (expanded ? " order-card-open" : "")
      }>
      {/* Outlook-style read strip: blue while unread (click = read without
          opening); on a read order it shows grey on hover and a click brings
          the blue back. */}
      <button
        type="button"
        className="order-read-bar"
        title={order.unread ? "Označi kao pročitano" : "Označi kao nepročitano"}
        aria-label={order.unread ? "Označi kao pročitano" : "Označi kao nepročitano"}
        onClick={onToggleRead}
      />
      <div
        className="order-card-header"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={onToggle}
        onKeyDown={(e) => {
          // Not a key pressed on a button or link inside the row.
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
      >
        <div className="order-card-main">
          <p className="order-card-id">#{order.number || order.id}</p>
          {order.sourceSiteUrl && (
            <span className="order-source-tag">
              <PlatformLogo platform={order.platform} />
              {siteLabel(order.sourceSiteUrl)}
            </span>
          )}
          <p className="order-card-date">{formatDateTime(order.dateCreated)}</p>
        </div>
        <div className="order-card-flags">
          <FulfillmentIcon order={order} />
          {assignee && AssigneeBadge && <AssigneeBadge assignee={assignee} />}
          {personalizationProductId && (
            <PersonalizationIcon
              completed={personalizationCompleted}
              onClick={() => onOpenPersonalization(personalizationProductId)}
            />
          )}
          {order.customerNote && <NoteTooltip text={order.customerNote} />}
          {infoChips}
        </div>
        <div className="order-card-meta">
          {hasCallCounter(order) && (
            <CallCounter order={order} onCountChange={(count) => onCallCountChange(order.id, count)} />
          )}
          <button
            type="button"
            className="order-print-btn"
            title="Štampaj porudžbinu"
            aria-label="Štampaj porudžbinu"
            onClick={(e) => {
              e.stopPropagation();
              printOrder(order);
            }}
          >
            <PrinterIcon />
          </button>
          {order.platform !== "shopify" && <FiscalBadge order={order} />}
          <div className="order-card-status">
            <StatusBadge
              order={order}
              siteUrl={siteUrl}
              onStatusChange={onStatusChange}
              allowedStatuses={allowedStatuses}
            />
          </div>
          <div className="order-card-total">
            <strong>
              {formatAmount(order.total)} {order.currency}
            </strong>
          </div>
          <span className="order-card-chevron" aria-hidden="true">
            <ChevronDownIcon />
          </span>
        </div>
      </div>

      {expanded && (
        <div className="order-card-body">
          <div className="order-detail">
            <div className="order-detail-main">
              <ul className="order-lines">
                {order.items.map((item) => (
                  <li key={item.id}>
                    {item.image ? (
                      <img className="order-item-thumb" src={item.image} alt="" />
                    ) : (
                      <div className="order-item-thumb placeholder" />
                    )}
                    <div className="order-line-name">
                      <p>{item.name}</p>
                      {item.sku && <span>{item.sku}</span>}
                      {/* Customer-entered options (engraving text, font…) —
                          see server/lib/mapOrder.js's mapItemMeta. */}
                      {item.meta?.length > 0 && (
                        <ul className="order-item-meta">
                          {item.meta.map((m, i) => (
                            <li key={i}>
                              <strong>{m.label}:</strong> {m.value}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <span className="order-line-qty">
                      {item.quantity} × {formatAmount(item.price)}
                    </span>
                    <strong className="order-line-total">{formatAmount(lineTotal(item))}</strong>
                  </li>
                ))}
              </ul>
              <dl className="order-sums">
                <div>
                  <dt>Proizvodi</dt>
                  <dd>{formatAmount(products)}</dd>
                </div>
                {(delivery > 0 || !order.isPickup) && (
                  <div>
                    <dt>Dostava</dt>
                    <dd>{delivery > 0 ? formatAmount(delivery) : "Besplatna"}</dd>
                  </div>
                )}
                {Math.abs(other) >= 1 && (
                  <div>
                    <dt>Ostalo</dt>
                    <dd>{formatAmount(other)}</dd>
                  </div>
                )}
                <div className="order-sums-total">
                  <dt>Ukupno</dt>
                  <dd>
                    {formatAmount(order.total)} {order.currency}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="order-detail-side">
              <p className="order-card-label">Kupac</p>
              <p className="order-card-value strong">
                {order.billing.firstName} {order.billing.lastName}
              </p>
              {order.billing.company && <p className="order-card-value">{order.billing.company}</p>}
              {order.billing.phone && <p className="order-card-value">{order.billing.phone}</p>}
              {order.billing.email && <p className="order-card-value muted">{order.billing.email}</p>}

              <p className="order-card-label">{shippingDiffers ? "Adresa za dostavu" : "Adresa"}</p>
              <p className="order-card-value">{(shippingDiffers ? shippingLine : billingLine) || "—"}</p>
              {shippingDiffers && (
                <>
                  <p className="order-card-label">Adresa za naplatu</p>
                  <p className="order-card-value muted">{billingLine || "—"}</p>
                </>
              )}

              <p className="order-card-label">Plaćanje i dostava</p>
              <p className="order-card-value">{order.paymentMethod || "—"}</p>
              <p className="order-card-value muted">{order.shippingMethod || "—"}</p>

              {order.customerNote && (
                <p className="order-card-note">
                  <strong>Napomena: </strong>
                  {order.customerNote}
                </p>
              )}
            </div>
          </div>

          <div className="order-detail-actions">{infoActions}</div>
        </div>
      )}
    </div>
  );
}

function OrdersSkeleton() {
  return (
    <div className="orders-list">
      {[0, 1, 2].map((i) => (
        <div className="order-card order-skeleton" key={i}>
          <div className="skeleton-line" style={{ width: "40%" }} />
          <div className="skeleton-line" style={{ width: "60%" }} />
          <div className="skeleton-line" style={{ width: "25%" }} />
        </div>
      ))}
    </div>
  );
}

// "#/porudzbine?tab=ucinak-radnika" opens that tab (ManagerHome's
// "Kompletan izveštaj" link).
function initialSection() {
  const query = window.location.hash.split("?")[1] || "";
  return new URLSearchParams(query).get("tab") || "porudzbine";
}

export default function Orders({ roleName }) {
  const [section, setSection] = useState(initialSection);
  const [enabledPremiumTools, setEnabledPremiumTools] = useState([]);
  const { enabledPremiumModules } = useEnabledPremiumModules();

  useEffect(() => {
    fetchSettings()
      .then((data) => setEnabledPremiumTools(data.enabledPremiumTools || []))
      .catch(() => {});
  }, []);

  const premiumTabs = filterEntitledModules(premiumOrdersModules, enabledPremiumModules)
    .map(([, mod]) => mod)
    .filter((mod) => !mod.toolCard?.key || enabledPremiumTools.includes(mod.toolCard.key))
    .flatMap((mod) => mod.tabs || [])
    // A tab can be limited to some roles (e.g. Učinak radnika → E-commerce
    // Manager); the module's server checks the same role on its own.
    .filter((tab) => !tab.roles || tab.roles.includes(roleName));

  // Tabs marked inPage (GLS: Za slanje, Poslate) are other views of the same
  // orders — a switch on the page itself instead of icons in the rail.
  const inPageTabs = premiumTabs.filter((t) => t.inPage);
  const railItems = [
    ...ORDERS_RAIL_ITEMS,
    ...premiumTabs.filter((t) => !t.inPage).map(({ key, icon, label }) => ({ key, icon, label })),
  ];
  const activeTab = premiumTabs.find((t) => t.key === section);
  const assigneeModule = filterEntitledModules(premiumAssigneeModules, enabledPremiumModules).map(
    ([, mod]) => mod
  )[0];
  const orderInfoModules = filterEntitledModules(premiumOrderInfoModules, enabledPremiumModules).map(
    ([, mod]) => mod
  );

  const viewSwitch = inPageTabs.length > 0 && (
    <div className="filter-tabs" role="group" aria-label="Prikaz porudžbina">
      {[{ key: "porudzbine", label: "Sve porudžbine" }, ...inPageTabs].map((t) => (
        <button
          key={t.key}
          type="button"
          className={"filter-tab" + (section === t.key ? " active" : "")}
          aria-pressed={section === t.key}
          onClick={() => setSection(t.key)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="orders-layout">
      <IconRail
        items={railItems}
        active={activeTab?.inPage ? "porudzbine" : section}
        onSelect={setSection}
      />
      <div className="settings-main">
        <div className="settings-wrap">
          {activeTab ? (
            <activeTab.Component viewSwitch={viewSwitch} />
          ) : section === "poruke" ? (
            <Messages />
          ) : (
            <OrdersOverview
              assigneeModule={assigneeModule}
              orderInfoModules={orderInfoModules}
              viewSwitch={viewSwitch}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function OrdersOverview({ assigneeModule, orderInfoModules, viewSwitch }) {
  const [connections, setConnections] = useState([]);
  const [assignees, setAssignees] = useState({});
  // One { "connectionId:orderId": info } map per orderInfoModules entry.
  const [orderInfos, setOrderInfos] = useState([]);
  const [selectedId, setSelectedId] = useState("all");
  const [orders, setOrders] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, perPage: 10, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState(
    ORDER_STATUS_OPTIONS.map((s) => s.id)
  );
  const [fulfillmentFilter, setFulfillmentFilter] = useState("all");
  const [fiscalFilter, setFiscalFilter] = useState("all");
  const [personalizedFilter, setPersonalizedFilter] = useState("all");
  const [personalizationEnabled, setPersonalizationEnabled] = useState(false);
  // Never activated automatically — only the explicit button click below
  // (or the "Ukloni filter" button to undo it) changes these.
  const [staleOnly, setStaleOnly] = useState(false);
  const [staleCount, setStaleCount] = useState(0);
  const [unfiscalizedOnly, setUnfiscalizedOnly] = useState(false);
  const [unfiscalizedCount, setUnfiscalizedCount] = useState(0);
  const [personalizationOnly, setPersonalizationOnly] = useState(false);
  const [personalizationCount, setPersonalizationCount] = useState(0);
  const [premiumBanners, setPremiumBanners] = useState([]);
  // The premium banner whose list is shown (null = none).
  const [premiumView, setPremiumView] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [error, setError] = useState("");
  const [expandedId, setExpandedId] = useState(null);

  // Optimistic: the blue bar goes/comes back right away, and is put back
  // the way it was if the server didn't save it.
  const markRead = (order, read) => {
    const setUnread = (unread) =>
      setOrders((cur) =>
        cur.map((o) =>
          o.id === order.id && o.connectionId === order.connectionId ? { ...o, unread } : o
        )
      );
    setUnread(!read);
    setOrderRead(order.connectionId, order.id, read).catch(() => setUnread(read));
  };
  const [personalizationProductIds, setPersonalizationProductIds] = useState([]);
  const [personalizationOrder, setPersonalizationOrder] = useState(null);
  const [completedPersonalizationKeys, setCompletedPersonalizationKeys] = useState(new Set());
  // Bumped whenever the modal marks/unmarks an order as izgravirano, so
  // both the count badge and (if the "za graviranje" filter is active) the
  // list itself drop that order right away instead of waiting for a page
  // change or reload.
  const [personalizationRefreshTick, setPersonalizationRefreshTick] = useState(0);
  // Bumped every ORDERS_POLL_MS while the tab is visible, so new orders show
  // up on an open page without a reload. Such a refetch is silent (no
  // spinner, no error banner) — pollingRef tells the list effect which kind
  // of run it is.
  const [pollTick, setPollTick] = useState(0);
  // Bumped when an order's status is changed here, so the zastarele/
  // nefiskalizovane counts follow.
  const [statusTick, setStatusTick] = useState(0);
  const [infoTick, setInfoTick] = useState(0);
  const pollingRef = useRef(false);
  // Quiet reload once the server's background refresh of new orders is in
  // (lib/dataRefresh.js) — the list itself answers from the cache at once.
  const refresh = useDataRefresh();

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      pollingRef.current = true;
      setPollTick((t) => t + 1);
    }, ORDERS_POLL_MS);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    fetchSettings()
      .then((data) => {
        setPersonalizationEnabled(Boolean(data.personalizationEnabled));
        setPersonalizationProductIds(
          data.personalizationEnabled ? data.personalizationProductIds || [] : []
        );
      })
      .catch(() => {});
  }, []);

  // Refetched on personalizationRefreshTick so marking/unmarking izgravirano
  // in the modal recolors the icon in the list right away.
  useEffect(() => {
    fetchCompletedPersonalizationOrders()
      .then((data) => {
        setCompletedPersonalizationKeys(
          new Set((data.completed || []).map((c) => `${c.connectionId}:${c.orderId}`))
        );
      })
      .catch(() => {});
  }, [personalizationRefreshTick]);

  useEffect(() => {
    Promise.all([fetchWooStatus(), fetchShopifyStatus()])
      .then(([woo, shopify]) => {
        setConnections([...(woo.connections || []), ...(shopify.connections || [])]);
      })
      .catch(() => {})
      .finally(() => setLoadingStatus(false));
  }, []);

  useEffect(() => {
    fetchStaleOrderCount()
      .then((data) => setStaleCount(data.count || 0))
      .catch(() => {});
  }, [staleOnly, statusTick]);

  useEffect(() => {
    fetchUnfiscalizedCount()
      .then((data) => setUnfiscalizedCount(data.count || 0))
      .catch(() => {});
  }, [unfiscalizedOnly, statusTick]);

  useEffect(() => {
    if (premiumBannerModules.length === 0) return;
    let cancelled = false;
    Promise.all(premiumBannerModules.map((mod) => mod.fetchBanners().catch(() => []))).then(
      (lists) => {
        if (!cancelled) setPremiumBanners(lists.flat());
      }
    );
    return () => {
      cancelled = true;
    };
  }, [premiumView, statusTick]);

  useEffect(() => {
    fetchPersonalizationCount()
      .then((data) => setPersonalizationCount(data.count || 0))
      .catch(() => {});
  }, [personalizationOnly, personalizationRefreshTick]);

  // Searches as you type — debounced so every keystroke doesn't fire a
  // request.
  useEffect(() => {
    const timeout = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  const statusesKey = selectedStatuses.join(",");

  useEffect(() => {
    if (connections.length === 0) return;
    let cancelled = false;
    const quietRefresh = refresh.isQuiet();
    const silent = pollingRef.current || quietRefresh;
    pollingRef.current = false;
    if (!silent) {
      setLoadingOrders(true);
      setError("");
    }

    // The stale/unfiscalized/personalization banner views have their own
    // fixed status/fiscal semantics — don't cross them with these filters.
    const otherFiltersActive =
      staleOnly || unfiscalizedOnly || personalizationOnly || Boolean(premiumView);
    fetchWooOrders(selectedId === "all" ? undefined : selectedId, {
      page,
      perPage,
      search,
      stale: staleOnly,
      unfiscalized: unfiscalizedOnly,
      personalization: personalizationOnly,
      view: premiumView?.view,
      viewArg: premiumView?.viewArg,
      status:
        otherFiltersActive || selectedStatuses.length === ORDER_STATUS_OPTIONS.length
          ? undefined
          : selectedStatuses,
      fulfillment: otherFiltersActive || fulfillmentFilter === "all" ? undefined : fulfillmentFilter,
      fiscal: otherFiltersActive || fiscalFilter === "all" ? undefined : fiscalFilter,
      personalized:
        otherFiltersActive || !personalizationEnabled || personalizedFilter === "all"
          ? undefined
          : personalizedFilter,
    })
      .then((data) => {
        if (cancelled) return;
        setOrders(data.orders);
        setPagination(data.pagination);
      })
      .catch((err) => {
        if (!cancelled && !silent) setError(err.message);
      })
      .finally(() => {
        if (!cancelled && !silent) setLoadingOrders(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    pollTick,
    refresh.tick,
    connections,
    selectedId,
    page,
    perPage,
    search,
    staleOnly,
    unfiscalizedOnly,
    personalizationOnly,
    premiumView,
    personalizationRefreshTick,
    statusesKey,
    fulfillmentFilter,
    fiscalFilter,
    personalizedFilter,
    personalizationEnabled,
  ]);

  // Fetched after the list itself so a slow/failed premium call never holds
  // up or breaks the orders view — badges just pop in. Its own effect, not
  // part of the list fetch above: a restricted module's orderInfo (Eurocom's
  // Interni nalozi chip) only shows up in orderInfoModules once
  // useEnabledPremiumModules' fetchFirma() resolves, which is usually after
  // the first list fetch — so it has to refetch when the modules arrive, not
  // just when the list changes. Keyed on order ids so markRead's unread
  // toggle doesn't refetch every badge — plus pollTick/refresh.tick: a
  // worker is often assigned to an order already on the page (the 5-min
  // scheduler, an Interni nalog being sent), and keyed on ids alone the
  // badge only showed up after a reload or a page change.
  const orderKeys = orders.map((o) => `${o.connectionId}:${o.id}`).join(",");
  const orderInfoModulesKey = orderInfoModules.length;
  useEffect(() => {
    if (orders.length === 0) return;
    let cancelled = false;
    assigneeModule
      ?.fetchOrderAssignees(orders)
      .then((map) => {
        if (!cancelled) setAssignees(map);
      })
      .catch(() => {});
    Promise.all(
      orderInfoModules.map((mod) => mod.fetchOrderInfo(orders).catch(() => ({})))
    ).then((maps) => {
      if (!cancelled) setOrderInfos(maps);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKeys, assigneeModule, orderInfoModulesKey, pollTick, refresh.tick, statusTick, infoTick]);

  const handlePerPageChange = (e) => {
    setPerPage(Number(e.target.value));
    setPage(1);
  };

  const handleStoreChange = (id) => {
    setSelectedId(id);
    setPage(1);
  };

  const handleStatusChange = (ids) => {
    setSelectedStatuses(ids);
    setPage(1);
  };

  const handleFulfillmentChange = (e) => {
    setFulfillmentFilter(e.target.value);
    setPage(1);
  };

  const handleFiscalChange = (e) => {
    setFiscalFilter(e.target.value);
    setPage(1);
  };

  const handlePersonalizedChange = (e) => {
    setPersonalizedFilter(e.target.value);
    setPage(1);
  };

  const showPremiumView = (banner) => {
    setPremiumView(banner);
    setStaleOnly(false);
    setUnfiscalizedOnly(false);
    setPersonalizationOnly(false);
    setPage(1);
  };

  const clearPremiumView = () => {
    setPremiumView(null);
    setPage(1);
  };

  const showStaleOrders = () => {
    setPremiumView(null);
    setStaleOnly(true);
    setUnfiscalizedOnly(false);
    setPersonalizationOnly(false);
    setPage(1);
  };

  const clearStaleFilter = () => {
    setStaleOnly(false);
    setPage(1);
  };

  const showUnfiscalizedOrders = () => {
    setPremiumView(null);
    setUnfiscalizedOnly(true);
    setStaleOnly(false);
    setPersonalizationOnly(false);
    setPage(1);
  };

  const clearUnfiscalizedFilter = () => {
    setUnfiscalizedOnly(false);
    setPage(1);
  };

  const showPersonalizationOrders = () => {
    setPremiumView(null);
    setPersonalizationOnly(true);
    setStaleOnly(false);
    setUnfiscalizedOnly(false);
    setPage(1);
  };

  const clearPersonalizationFilter = () => {
    setPersonalizationOnly(false);
    setPage(1);
  };

  // Every warning (zastarele, nefiskalizovane, graviranje, premium ones) is
  // one compact pill in a single row instead of a full-width banner each —
  // click shows those orders, click again (×) clears the filter. Shown while
  // there's something to count or its filter is on.
  const orderAlerts = [
    {
      key: "stale",
      count: staleCount,
      label: "zastarelih",
      title: "Zastarele porudžbine (Na čekanju / U obradi, starije od praga iz podešavanja)",
      active: staleOnly,
      onShow: showStaleOrders,
      onClear: clearStaleFilter,
    },
    {
      key: "unfiscalized",
      count: unfiscalizedCount,
      label: "nefiskalizovanih",
      title: "Nefiskalizovane porudžbine sa statusom Gotovo",
      active: unfiscalizedOnly,
      onShow: showUnfiscalizedOrders,
      onClear: clearUnfiscalizedFilter,
    },
    {
      key: "personalization",
      count: personalizationCount,
      label: "za graviranje",
      title: "Porudžbine koje čekaju na graviranje",
      active: personalizationOnly,
      onShow: showPersonalizationOrders,
      onClear: clearPersonalizationFilter,
    },
    ...[
      ...premiumBanners,
      // The active one stays visible even if its count just dropped to 0.
      ...(premiumView && !premiumBanners.some((b) => b.id === premiumView.id) ? [premiumView] : []),
    ].map((banner) => ({
      key: banner.id,
      count: banner.count,
      label: banner.shortLabel || banner.buttonLabel,
      title: banner.promptText,
      active: premiumView?.id === banner.id,
      onShow: () => showPremiumView(banner),
      onClear: clearPremiumView,
    })),
  ].filter((a) => a.active || a.count > 0);

  const loading = loadingStatus || loadingOrders;

  return (
    <div className="orders-page">
      <div className="orders-page-header">
        <div>
          <h1 className="settings-title">Porudžbine</h1>
          <p className="orders-breadcrumb">Nadzorna tabla / Porudžbine</p>
        </div>
        <div className="orders-search">
          <input
            type="text"
            placeholder="Pretraži po partneru, broju..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
      </div>

      {viewSwitch}

      {orderAlerts.length > 0 && (
        <div className="orders-alerts" role="group" aria-label="Upozorenja">
          {orderAlerts.map((alert) =>
            alert.active ? (
              <button
                key={alert.key}
                type="button"
                className="orders-alert active"
                title={`${alert.title} — klikni da ukloniš filter`}
                onClick={alert.onClear}
              >
                <span className="orders-alert-count">{alert.count}</span>
                {alert.label}
                <span className="orders-alert-x" aria-label="Ukloni filter">
                  ×
                </span>
              </button>
            ) : (
              <button
                key={alert.key}
                type="button"
                className="orders-alert"
                title={`${alert.title} — klikni da ih prikažeš`}
                onClick={alert.onShow}
              >
                <span className="orders-alert-count">{alert.count}</span>
                {alert.label}
              </button>
            )
          )}
        </div>
      )}

      {connections.length > 1 && (
        <div className="orders-toolbar">
          <div className="filter-tabs">
            <button
              type="button"
              className={"filter-tab" + (selectedId === "all" ? " active" : "")}
              onClick={() => handleStoreChange("all")}
            >
              Sve integracije
            </button>
            {connections.map((c) => (
              <button
                key={c.id}
                type="button"
                className={"filter-tab" + (selectedId === c.id ? " active" : "")}
                onClick={() => handleStoreChange(c.id)}
              >
                <PlatformLogo platform={c.platform} />
                {siteLabel(c.siteUrl)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="orders-toolbar orders-toolbar-secondary">
        <MultiSelect
          options={ORDER_STATUS_OPTIONS}
          selected={selectedStatuses}
          onChange={handleStatusChange}
          placeholder="Izaberi status"
          allLabel="Svi statusi"
          countLabel={(n) => `${n} status${n === 1 ? "" : "a"} izabrano`}
          emptyLabel="Nijedan status izabran"
          showSelectAll
        />

        <label className="per-page-select">
          Isporuka:
          <select value={fulfillmentFilter} onChange={handleFulfillmentChange}>
            {FULFILLMENT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="per-page-select">
          Fiskalizacija:
          <select value={fiscalFilter} onChange={handleFiscalChange}>
            {FISCAL_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        {personalizationEnabled && (
          <label className="per-page-select">
            Personalizacija:
            <select value={personalizedFilter} onChange={handlePersonalizedChange}>
              {PERSONALIZED_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="per-page-select">
          Po stranici:
          <select value={perPage} onChange={handlePerPageChange}>
            {PER_PAGE_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loadingStatus ? (
        <OrdersSkeleton />
      ) : connections.length === 0 ? (
        <div className="empty-hint">
          Poveži WooCommerce ili Shopify prodavnicu u Podešavanja → Integracije da bi video porudžbine.
        </div>
      ) : loading ? (
        <OrdersSkeleton />
      ) : error ? (
        <div className="woo-error">{error}</div>
      ) : orders.length === 0 ? (
        <div className="empty-hint">Nema porudžbina za prikaz.</div>
      ) : (
        <>
          <div className="orders-list">
            {orders.map((order) => (
              <OrderCard
                key={`${order.connectionId}:${order.id}`}
                order={order}
                expanded={expandedId === `${order.connectionId}:${order.id}`}
                onToggle={() => {
                  // Opening an order reads it, like opening an e-mail.
                  const key = `${order.connectionId}:${order.id}`;
                  if (expandedId !== key && order.unread) markRead(order, true);
                  setExpandedId((cur) => (cur === key ? null : key));
                }}
                onToggleRead={() => markRead(order, order.unread)}
                onCallCountChange={(orderId, count) =>
                  setOrders((cur) =>
                    cur.map((o) =>
                      o.id === orderId && o.connectionId === order.connectionId
                        ? { ...o, callCount: count }
                        : o
                    )
                  )
                }
                onStatusChange={(patch) => {
                  setOrders((cur) =>
                    cur.map((o) =>
                      o.id === order.id && o.connectionId === order.connectionId
                        ? { ...o, ...patch }
                        : o
                    )
                  );
                  setStatusTick((t) => t + 1);
                }}
                personalizationProductId={personalizableProductId(order, personalizationProductIds)}
                personalizationCompleted={completedPersonalizationKeys.has(
                  `${order.connectionId}:${order.id}`
                )}
                onOpenPersonalization={(productId) =>
                  setPersonalizationOrder({ order, productId })
                }
                assignee={assignees[`${order.connectionId}:${order.id}`]}
                AssigneeBadge={assigneeModule?.default}
                siteUrl={connections.find((c) => c.id === order.connectionId)?.siteUrl}
                allowedStatuses={orderInfos.flatMap(
                  (map) => map?.[`${order.connectionId}:${order.id}`]?.allowedStatuses || []
                )}
                infoChips={orderInfoModules.map((mod, i) => {
                  const info = orderInfos[i]?.[`${order.connectionId}:${order.id}`];
                  const Chip = mod.default;
                  return info ? <Chip key={i} info={info} /> : null;
                })}
                infoActions={orderInfoModules.map((mod, i) => {
                  const info = orderInfos[i]?.[`${order.connectionId}:${order.id}`];
                  const Actions = mod.OrderActions;
                  return info && Actions ? (
                    <Actions key={i} order={order} info={info} onChanged={() => setInfoTick((t) => t + 1)} />
                  ) : null;
                })}
              />
            ))}
          </div>
          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            onChange={setPage}
          />
        </>
      )}

      {personalizationOrder && (
        <PersonalizationModal
          order={personalizationOrder.order}
          productId={personalizationOrder.productId}
          connectionId={personalizationOrder.order.connectionId}
          onClose={() => setPersonalizationOrder(null)}
          onStatusChange={() => setPersonalizationRefreshTick((t) => t + 1)}
        />
      )}
    </div>
  );
}
