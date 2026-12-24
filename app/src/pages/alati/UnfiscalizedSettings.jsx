import { useEffect, useState } from "react";
import { fetchOrderStatuses } from "../../api/woocommerce";
import { fetchSettings, updateSettings } from "../../api/settings";
import { ORDER_STATUS_OPTIONS } from "../../constants/orderStatuses";
import { CloseIcon } from "../../icons";

// Same list as NOT_OUTSIDE_FISCAL in server/routes/settings.js.
const NOT_OFFERED = new Set([
  "completed",
  "pending",
  "cancelled",
  "refunded",
  "failed",
  "checkout-draft",
  "trash",
]);

// Settings of "Praćenje nefiskalizovanih računa": which order statuses mean
// the receipt was issued outside the web store.
export default function UnfiscalizedSettings({ onClose }) {
  const [options, setOptions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    // The statuses found on orders only add custom ones the app doesn't know;
    // the settings work without them.
    Promise.all([fetchSettings(), fetchOrderStatuses().catch(() => ({ statuses: [] }))])
      .then(([settings, { statuses = [] }]) => {
        if (cancelled) return;
        if (!Array.isArray(settings.outsideFiscalStatuses)) throw new Error();
        const saved = settings.outsideFiscalStatuses;
        const known = new Map(ORDER_STATUS_OPTIONS.map((s) => [s.id, s.label]));
        const ids = new Set([...known.keys(), ...statuses, ...saved]);
        setOptions(
          [...ids].filter((id) => !NOT_OFFERED.has(id)).map((id) => ({ id, label: known.get(id) || id }))
        );
        setSelected(saved);
      })
      .catch(() => !cancelled && setError("Ne mogu da učitam podešavanja. Zatvori i pokušaj ponovo."));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = (id) =>
    setSelected((cur) => (cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id]));

  const save = () => {
    setSaving(true);
    setError("");
    updateSettings({ outsideFiscalStatuses: selected })
      .then(onClose)
      .catch((err) => {
        setError(err.message);
        setSaving(false);
      });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-label="Praćenje nefiskalizovanih računa"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Zatvori">
          <CloseIcon />
        </button>
        <h2 className="modal-title">Praćenje nefiskalizovanih računa</h2>
        <p className="modal-subtitle">
          Izaberi statuse koji znače da je račun izdat van sajta. Te porudžbine ne ulaze u
          nefiskalizovane i nose oznaku „Fiskalizovano van sajta“.
        </p>
        {selected && (
          <div className="fiscal-status-list">
            {options.map((s) => (
              <label className="fiscal-status-option" key={s.id}>
                <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
                {s.label}
              </label>
            ))}
          </div>
        )}
        {!selected && !error && <p className="modal-subtitle">Učitavam…</p>}
        {error && <div className="auth-error">{error}</div>}
        <button className="auth-submit woo-submit" type="button" onClick={save} disabled={!selected || saving}>
          {saving ? "Čuvam…" : "Sačuvaj"}
        </button>
      </div>
    </div>
  );
}
