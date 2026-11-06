import { useMutation, useQueryClient } from "@tanstack/react-query";
import { combineOrders, transferOrder, voidOrder } from "../api/orders";

function useRefresh() {
  const qc = useQueryClient();
  return () => ["tables", "orders", "transactions", "analytics", "inventory"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}
export const useVoidOrder = () => {
  const refresh = useRefresh();
  return useMutation({ mutationFn: ({ orderId, reason }) => voidOrder(orderId, { reason }), onSuccess: refresh });
};
export const useTransferOrder = () => {
  const refresh = useRefresh();
  return useMutation({ mutationFn: ({ orderId, to_table_id }) => transferOrder(orderId, { to_table_id }), onSuccess: refresh });
};
export const useCombineOrders = () => {
  const refresh = useRefresh();
  return useMutation({ mutationFn: ({ main_id, other_ids }) => combineOrders({ main_id, other_ids }), onSuccess: refresh });
};