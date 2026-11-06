import { useMutation, useQueryClient } from "@tanstack/react-query";
import { addExpense } from "../api/expenses";

export function useAddExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: addExpense,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
}