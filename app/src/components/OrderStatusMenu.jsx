import { useEffect, useRef, useState } from "react";
import { updateOrderStatus } from "../api/woocommerce";
import { ORDER_STATUS_LABELS, STATUS_SITES } from "../constants/orderStatuses";
import { siteHost } from "../utils/site";
import {
  BagIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  CreditCardIcon,
  InfoIcon,
  RefreshIcon,
  TruckIcon,
} from "../icons";

const MENU_WIDTH = 312;
const MENU_MAX_HEIGHT = 470;
const GAP = 6;

// Both read "Na čekanju", so the confirm step adds the description.
const SAME_LABEL = ["pending", "on-hold"];

const DEFAULT_HINT = "Status se menja i na sajtu, a prodavnica može poslati mejl kupcu.";

// Every status an order can be given from the app, in menu order. `tone` is
// the status badge's own color class, so the icon matches the badge the order
// gets. pending and on-hold share one label ("Na čekanju") — the description
// tells them apart.
const CHOICES = [
  { id: "pending", description: "Čeka se uplata", Icon: ClockIcon, tone: "pending" },
  { id: "processing", description: "Porudžbina se priprema", Icon: RefreshIcon, tone: "processing" },
  { id: "peak-obradjeno", description: "Samo za Peak porudžbine", Icon: BagIcon, tone: "peak" },
  { id: "na-cekanju", description: "Poseban status ove prodavnice", Icon: ClockIcon, tone: "onhold" },
  { id: "on-hold", description: "Poslato", Icon: TruckIcon, tone: "onhold" },
  { id: "isporuka", description: "Porudžbina je u isporuci", Icon: TruckIcon, tone: "processing" },
  { id: "completed", description: "Porudžbina je gotova", Icon: CheckIcon, tone: "completed" },
  { id: "zavrseno-2", description: "Drugi status za gotove porudžbine", Icon: CheckIcon, tone: "completed" },
  {
    id: "cancelled",
    description: "Porudžbina se otkazuje",
    Icon: CloseIcon,
    tone: "cancelled",
    danger: true,
  },
  {
    id: "refunded",
    description: "Novac se vraća posebno",
    Icon: CreditCardIcon,
    tone: "refunded",
    hint: "Menja se samo status, i ovde i na sajtu. Uplatu kupcu vraćaš posebno.",
    danger: true,
  },
  {
    id: "failed",
    description: "Plaćanje nije uspelo",
    Icon: InfoIcon,
    tone: "failed",
    danger: true,
  },
].map((c) => ({ hint: DEFAULT_HINT, ...c, label: ORDER_STATUS_LABELS[c.id] }));

function ChoiceIcon({ choice }) {
  return (
    <span className={`order-status-icon order-status-${choice.tone}`}>
      <choice.Icon />
    </span>
  );
}

// The status badge as a button: pick a new status, then confirm — WooCommerce
// acts on a change right away (e-mails the customer, restocks on cancel...).
// allowPeak: offer "Obrađeno u Peak-u". siteUrl: the order's store, for the
// statuses only one store has (STATUS_SITES).
export default function OrderStatusMenu({ order, siteUrl, allowPeak, badgeClassName, label, onChanged }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState(null);
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    const onClickAway = (e) => {
      if (!ref.current?.contains(e.target)) close();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") close();
    };
    // The menu is fixed to the badge's screen position, so it can't follow
    // the page when it scrolls.
    const onScroll = (e) => {
      if (!menuRef.current?.contains(e.target)) close();
    };
    document.addEventListener("mousedown", onClickAway);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onClickAway);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    // Fixed positioning escapes .order-card's overflow clip (same as
    // NoteTooltip). Opens on the side with room; scrolls if neither has enough.
    const rect = triggerRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8));
    const below = window.innerHeight - rect.bottom - GAP - 8;
    const above = rect.top - GAP - 8;
    const openUp = below < MENU_MAX_HEIGHT && above > below;
    setCoords({
      left,
      maxHeight: Math.min(MENU_MAX_HEIGHT, openUp ? above : below),
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + GAP }
        : { top: rect.bottom + GAP }),
    });
    if (!saving) {
      setPicked(null);
      setError("");
    }
    setOpen(true);
  };

  const save = () => {
    setSaving(true);
    setError("");
    updateOrderStatus(order.connectionId, order.id, picked)
      .then((data) => {
        setOpen(false);
        onChanged(data);
      })
      .catch((err) => {
        setError(err.message);
        setOpen(true);
      })
      .finally(() => setSaving(false));
  };

  const choice = CHOICES.find((c) => c.id === picked);
  const choices = CHOICES.filter(
    (c) =>
      (c.id !== "peak-obradjeno" || allowPeak) &&
      (!STATUS_SITES[c.id] || c.id === order.status || STATUS_SITES[c.id] === siteHost(siteUrl))
  );

  return (
    // The whole card header toggles the order on click/Enter — keep both here.
    <span
      className="order-status-menu"
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        ref={triggerRef}
        className={`${badgeClassName} order-status-trigger`}
        title="Promeni status"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={toggle}
      >
        {label}
        <ChevronDownIcon />
      </button>
      {open && coords && (
        <div className="order-status-popover" ref={menuRef} style={{ ...coords, width: MENU_WIDTH }}>
          {choice ? (
            <div className="order-status-confirm">
              <div className="order-status-confirm-head">
                <ChoiceIcon choice={choice} />
                <div>
                  <p className="order-status-title">
                    Promeniti status u „{choice.label}“
                    {SAME_LABEL.includes(choice.id) && ` (${choice.description.toLowerCase()})`}?
                  </p>
                  <p className="order-status-hint">
                    Porudžbina #{order.number || order.id}
                    <br />
                    {choice.hint}
                  </p>
                </div>
              </div>
              {error && <p className="order-status-error">{error}</p>}
              <div className="order-status-actions">
                <button type="button" onClick={() => setPicked(null)} disabled={saving}>
                  Nazad
                </button>
                <button
                  type="button"
                  className={choice.danger ? "primary danger" : "primary"}
                  onClick={save}
                  disabled={saving}
                >
                  {saving ? "Čuvam…" : "Promeni"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="order-status-menu-head">
                Promeni status <span>#{order.number || order.id}</span>
              </p>
              {choices.map((c) => {
                const current = c.id === order.status;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className="order-status-option"
                    disabled={current}
                    onClick={() => {
                      setError("");
                      setPicked(c.id);
                    }}
                  >
                    <ChoiceIcon choice={c} />
                    <span className="order-status-option-text">
                      <span className="order-status-title">{c.label}</span>
                      <span className="order-status-hint">{c.description}</span>
                    </span>
                    {current ? (
                      <span className="order-status-current">Trenutni</span>
                    ) : (
                      <span className="order-status-option-arrow">
                        <ChevronRightIcon />
                      </span>
                    )}
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </span>
  );
}
