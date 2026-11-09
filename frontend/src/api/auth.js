import { apiFetch } from "./client";

export const getMe = () => apiFetch("/api/auth/me").then((data) => data.user);

export const changePassword = (payload) =>
  apiFetch("/api/auth/change-password", { method: "POST", body: JSON.stringify(payload) });