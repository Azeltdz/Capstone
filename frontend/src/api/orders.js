import { apiFetch } from "./client";

export function placeOrder(payload) {
  return apiFetch("/api/orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getOrders(params = {}) {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
  );
  const query = new URLSearchParams(clean).toString();
  return apiFetch(`/api/orders${query ? `?${query}` : ""}`);
}

export function getOrderById(id) {
  return apiFetch(`/api/orders/${id}`);
}

export const getReceipt = (id) => apiFetch(`/api/orders/${id}/receipt`);

export function settleOrder(orderId, body) {
  return apiFetch(`/api/orders/${orderId}/payment`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function updateOrderStatus(orderId, body) {
  return apiFetch(`/api/orders/${orderId}/status`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function voidOrder(orderId, body) {
  return apiFetch(`/api/orders/${orderId}/void`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function transferOrder(orderId, body) {
  return apiFetch(`/api/orders/${orderId}/transfer`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function combineOrders(body) {
  return apiFetch("/api/orders/combine", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function uploadPaymentProof(orderId, file) {
  const form = new FormData();
  form.append("proof", file);
  return apiFetch(`/api/orders/${orderId}/proof`, { method: "POST", body: form });
}
export const getPaymentProofUrl = (orderId) => apiFetch(`/api/orders/${orderId}/proof`);