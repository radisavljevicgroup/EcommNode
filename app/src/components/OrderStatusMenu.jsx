import { useEffect, useRef, useState } from "react";
import { updateOrderStatus } from "../api/woocommerce";
import { ChevronDownIcon } from "../icons";

const MENU_WIDTH = 280;
const MENU_MAX_HEIGHT = 200;

// The status badge as a button: the only change allowed from the app is
// cancelling the order (the server enforces it too). Asks first, because
// WooCommerce acts on it right away (e-mails the customer, restocks...).
export default function OrderStatusMenu({ order, badgeClassName, label, onChanged }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState(null);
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
    if (!saving) setError("");
    setOpen(true);
  };

  const save = () => {
    setSaving(true);
    setError("");
    updateOrderStatus(order.connectionId, order.id, "cancelled")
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
        title="Otkaži porudžbinu"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={toggle}
      >
        {label}
        <ChevronDownIcon />
      </button>
      {open && coords && (
        <div className="order-status-popover" ref={menuRef} style={{ ...coords, width: MENU_WIDTH }}>
          <div className="order-status-confirm">
            <p>
              Otkazati porudžbinu <strong>#{order.number || order.id}</strong>?
            </p>
            <p className="order-status-hint">
              Otkazuje se i na sajtu, a prodavnica može poslati mejl kupcu.
            </p>
            {error && <p className="order-status-error">{error}</p>}
            <div className="order-status-actions">
              <button type="button" onClick={() => setOpen(false)} disabled={saving}>
                Odustani
              </button>
              <button type="button" className="primary" onClick={save} disabled={saving}>
                {saving ? "Otkazujem…" : "Otkaži porudžbinu"}
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
