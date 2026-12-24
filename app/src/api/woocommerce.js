import { authHeaders } from "../lib/authHeaders";
import { noteResponse } from "../lib/dataRefresh";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000/api";

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: await authHeaders(),
    ...options,
  });
  noteResponse(res);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "Došlo je do greške.");
  }
  return data;
}

export function connectWoo(payload) {
  return request("/connect", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchWooStatus() {
  return request("/status");
}

export function disconnectWoo(id) {
  return request("/disconnect", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
}

export function fetchWooOrders(
  connectionId,
  {
    page = 1,
    perPage = 10,
    search = "",
    stale = false,
    unfiscalized = false,
    personalization = false,
    status,
    fulfillment,
    fiscal,
    personalized,
    view,
    viewArg,
  } = {}
) {
  const params = new URLSearchParams();
  if (connectionId) params.set("connectionId", connectionId);
  params.set("page", page);
  params.set("perPage", perPage);
  if (search) params.set("search", search);
  if (stale) params.set("stale", "true");
  if (unfiscalized) params.set("unfiscalized", "true");
  if (personalization) params.set("personalization", "true");
  // Sent even when empty — an empty (but present) list means "every status
  // deselected", which must match nothing rather than falling back to "all".
  if (status !== undefined) params.set("status", status.join(","));
  if (fulfillment) params.set("fulfillment", fulfillment);
  if (fiscal) params.set("fiscal", fiscal);
  if (personalized) params.set("personalized", personalized);
  // Premium banner view (see Orders.jsx premiumBannerModules).
  if (view) params.set("view", view);
  if (view && viewArg) params.set("viewArg", viewArg);
  return request(`/orders?${params.toString()}`);
}

export function fetchStaleOrderCount() {
  return request("/orders/stale-count");
}

export function fetchOrderStatuses() {
  return request("/orders/statuses");
}

export function fetchUnfiscalizedCount() {
  return request("/orders/unfiscalized-count");
}

export function fetchPersonalizationCount() {
  return request("/orders/personalization-count");
}

export function adjustOrderCallCount(connectionId, orderId, delta) {
  return request("/orders/calls", {
    method: "POST",
    body: JSON.stringify({ connectionId, orderId, delta }),
  });
}

// Marks an order read (opened) or unread again — the blue bar in Orders.jsx.
export function setOrderRead(connectionId, orderId, read) {
  return request("/orders/read", {
    method: "POST",
    body: JSON.stringify({ connectionId, orderId, read }),
  });
}

// Changes the order's status on the WooCommerce store itself.
export function updateOrderStatus(connectionId, orderId, status) {
  return request("/orders/status", {
    method: "POST",
    body: JSON.stringify({ connectionId, orderId, status }),
  });
}
