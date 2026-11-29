import { useQuery } from "@tanstack/react-query";
import { getShoppingList, getStockCover } from "../api/kitchen";

export function useShoppingList(options = {}) {
  return useQuery({ queryKey: ["kitchen", "shopping-list"], queryFn: getShoppingList, staleTime: 60 * 1000, ...options });
}

export function useKitchenCover(options = {}) {
  return useQuery({ queryKey: ["kitchen", "cover"], queryFn: getStockCover, staleTime: 60 * 1000, ...options });
}