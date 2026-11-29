import { apiFetch } from "./client";

export const getShoppingList = () => apiFetch("/api/kitchen/shopping-list");
export const getStockCover = () => apiFetch("/api/kitchen/stock-cover");