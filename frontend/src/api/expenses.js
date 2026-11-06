import { apiFetch } from "./client";

export function addExpense(payload) {
  return apiFetch("/api/expenses", { method: "POST", body: JSON.stringify(payload) });
}

export function getExpenses(params = {}) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const q = new URLSearchParams(clean).toString();
  return apiFetch(`/api/expenses${q ? `?${q}` : ""}`);
}