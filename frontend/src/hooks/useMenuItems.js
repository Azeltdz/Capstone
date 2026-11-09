import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { getMenuItems, createMenuItem, updateMenuItem, deleteMenuItem } from "../api/menu";
import { getCategoryMeta } from "../constants/categoryMeta";

export function useMenuItems() {
  return useQuery({
    queryKey: ["menu-items"],
    queryFn: getMenuItems,
    staleTime: 60 * 1000, // menu doesn't change every few seconds
  });
}

export function useMenuCategories() {
  const { data: items, isLoading, error } = useMenuItems();

  const categories = useMemo(() => {
    if (!items) return [];
    // Each category takes the lowest menu id among its dishes, so the tabs follow the order the menu was built in
    const byName = new Map();
    for (const item of items) {
      const id = Number(item.menu_id ?? item.item_id);
      const cur = byName.get(item.category);
      if (cur) {
        cur.itemCount += 1;
        cur.menu_id = Math.min(cur.menu_id, id);
      } else {
        byName.set(item.category, { key: item.category, name: item.category, itemCount: 1, menu_id: id });
      }
    }
    return [...byName.values()]
      .sort((a, b) => a.menu_id - b.menu_id)
      .map((c) => ({ ...getCategoryMeta(c.name), ...c }));
  }, [items]);

  return { categories, isLoading, error };
}

export function useMenuItemsByCategory(categoryKey) {
  const { data: items, isLoading, error } = useMenuItems();
  const filtered = useMemo(
    () => (items ? items.filter((i) => i.category === categoryKey) : []),
    [items, categoryKey]
  );
  return { items: filtered, isLoading, error };
}

function invalidateMenu(queryClient) {
  for (const key of ["menu-items", "food-costing", "analytics"]) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export function useCreateMenuItem() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: createMenuItem, onSuccess: () => invalidateMenu(queryClient) });
}

export function useUpdateMenuItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => updateMenuItem(id, body),
    onSuccess: () => invalidateMenu(queryClient),
  });
}

export function useDeleteMenuItem() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: deleteMenuItem, onSuccess: () => invalidateMenu(queryClient) });
}