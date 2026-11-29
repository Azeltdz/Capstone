import { apiFetch } from "./client";

const scope = (branchId) => (branchId ? `?branchId=${branchId}` : "");
const rangeQuery = (range) => (range?.from && range?.to ? `?from=${range.from}&to=${range.to}` : "");

export const getDashboard = (range) => apiFetch(`/api/analytics/dashboard${rangeQuery(range)}`);
export const getTrends = (branchId) => apiFetch(`/api/analytics/trends${scope(branchId)}`);
export const getProcurement = (branchId) => apiFetch(`/api/analytics/procurement${scope(branchId)}`);
export const getBranchAnomalies = () => apiFetch("/api/analytics/branch-anomalies");
export const refreshForecasts = () => apiFetch("/api/analytics/forecasts/refresh", { method: "POST" });
export const getFoodCosting = () => apiFetch("/api/analytics/food-costing");
export const getAllocation = () => apiFetch("/api/analytics/allocation");
export const getInsights = (branchId, force = false) => {
  const q = new URLSearchParams();
  if (branchId) q.set("branchId", branchId);
  if (force) q.set("force", "1");
  const s = q.toString();
  return apiFetch(`/api/analytics/insights${s ? `?${s}` : ""}`);
};
export const getBranchComparison = (range) =>
  apiFetch(`/api/analytics/branch-comparison${typeof range === "string" ? `?period=${range}` : rangeQuery(range)}`);