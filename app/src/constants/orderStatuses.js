// Status filter options for the Porudžbine (Orders) page. Kept separate
// from the badge labels in Orders.jsx (there "on-hold" reads as "Na
// čekanju") — here it's labeled "Poslato" per the filter spec.
export const ORDER_STATUS_OPTIONS = [
  { id: "pending", label: "Na čekanju" },
  { id: "processing", label: "U obradi" },
  // Custom status registered on papagaj.rs only.
  { id: "peak-obradjeno", label: "Obrađeno u Peak-u" },
  // Custom status registered on rotringsrbija.rs only (not WooCommerce's own
  // pending/on-hold).
  { id: "na-cekanju", label: "Na čekanju (Rotring)" },
  { id: "on-hold", label: "Poslato" },
  // Custom status registered on casiosrbija.rs only.
  { id: "isporuka", label: "Isporuka" },
  { id: "completed", label: "Gotovo" },
  // Custom status registered on all our WooCommerce stores.
  { id: "zavrseno-2", label: "Završeno 2" },
  { id: "cancelled", label: "Otkazano" },
  { id: "refunded", label: "Vraćeno" },
  { id: "failed", label: "Neuspešno" },
];

// Custom statuses that exist on one store only (hostname without www) — the
// status menu offers them just there; any other store would reject them.
export const STATUS_SITES = {
  "na-cekanju": "rotringsrbija.rs",
  isporuka: "casiosrbija.rs",
};

// Finished and fiscalized outside the web store — the store has no receipt
// for these. Same rule as isFiscalizedAnywhere in server/lib/ordersCache.js.
export const FISCALIZED_OUTSIDE_STATUS = "zavrseno-2";

// Labels for displaying an order's actual WooCommerce status (badges, table
// cells). Use these — not ORDER_STATUS_OPTIONS — wherever a status is shown.
export const ORDER_STATUS_LABELS = {
  pending: "Na čekanju",
  processing: "U obradi",
  "peak-obradjeno": "Obrađeno u Peak-u",
  "na-cekanju": "Na čekanju (Rotring)",
  "on-hold": "Na čekanju",
  isporuka: "Isporuka",
  completed: "Završeno",
  "zavrseno-2": "Završeno 2",
  cancelled: "Otkazano",
  refunded: "Refundirano",
  failed: "Neuspešno",
};
