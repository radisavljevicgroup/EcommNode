import { useEffect, useRef, useState } from "react";
import { updateOrderStatus } from "../api/woocommerce";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, CloseIcon } from "../icons";

const MENU_WIDTH = 312;
const MENU_MAX_HEIGHT = 230;

// The only changes allowed from the app (the server enforces it too).
// `tone` is the status badge's own color class, so the icon matches the
// badge the order gets.
const CHOICES = {
  "peak-obradjeno": {
    label: "Obrađeno u Peak-u",
    description: "Status se menja i na sajtu",
    Icon: CheckIcon,
    tone: "order-status-peak",
    question: "Označiti kao obrađeno u Peak-u?",
    hint: "Status se menja i na sajtu.",
    action: "Označi",
    saving: "Čuvam…",
  },
  cancelled: {
    label: "Otkaži porudžbinu",
    description: "Porudžbina se otkazuje i na sajtu",
    Icon: CloseIcon,
    tone: "order-status-cancelled",
    question: "Otkazati porudžbinu?",
    hint: "Otkazuje se i na sajtu, a prodavnica može poslati mejl kupcu.",
    action: "Otkaži porudžbinu",
    saving: "Otkazujem…",
    danger: true,
  },
};

function ChoiceIcon({ choice }) {
  return (
    <span className={`order-status-icon ${choice.tone}`}>
      <choice.Icon />
    </span>
  );
}

// The status badge as a button: pick one of `statuses` (keys of CHOICES),
// then confirm — WooCommerce acts on a change right away (e-mails the
// customer, restocks on cancel...). A single choice goes straight to confirm.
export default function OrderStatusMenu({ order, statuses, badgeClassName, label, onChanged }) {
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
    // NoteTooltip); opens upwards when there's no room below.
    const rect = triggerRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8));
    const openUp = rect.bottom + MENU_MAX_HEIGHT > window.innerHeight && rect.top > MENU_MAX_HEIGHT;
    setCoords(
      openUp
        ? { left, bottom: window.innerHeight - rect.top + 6 }
        : { left, top: rect.bottom + 6 }
    );
    if (!saving) {
      setPicked(statuses.length === 1 ? statuses[0] : null);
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

  const choice = CHOICES[picked];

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
                  <p className="order-status-title">{choice.question}</p>
                  <p className="order-status-hint">
                    Porudžbina #{order.number || order.id}
                    <br />
                    {choice.hint}
                  </p>
                </div>
              </div>
              {error && <p className="order-status-error">{error}</p>}
              <div className="order-status-actions">
                <button type="button" onClick={() => setOpen(false)} disabled={saving}>
                  Odustani
                </button>
                <button
                  type="button"
                  className={choice.danger ? "primary danger" : "primary"}
                  onClick={save}
                  disabled={saving}
                >
                  {saving ? choice.saving : choice.action}
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="order-status-menu-head">
                Promeni status <span>#{order.number || order.id}</span>
              </p>
              {statuses.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={"order-status-option" + (CHOICES[id].danger ? " danger" : "")}
                  onClick={() => setPicked(id)}
                >
                  <ChoiceIcon choice={CHOICES[id]} />
                  <span className="order-status-option-text">
                    <span className="order-status-title">{CHOICES[id].label}</span>
                    <span className="order-status-hint">{CHOICES[id].description}</span>
                  </span>
                  <span className="order-status-option-arrow">
                    <ChevronRightIcon />
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </span>
  );
}
