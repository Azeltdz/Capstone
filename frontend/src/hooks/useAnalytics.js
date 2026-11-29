import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getDashboard, getTrends, getProcurement, getBranchAnomalies, refreshForecasts, getAllocation, getBranchComparison,
  getInsights,
} from "../api/analytics";

export function useDashboard(range) {
  return useQuery({
    queryKey: ["analytics", "dashboard", range?.from ?? "default", range?.to ?? "default"],
    queryFn: () => getDashboard(range),
    staleTime: 30 * 1000,
    refetchInterval: 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

export function useTrends(branchId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ["analytics", "trends", branchId ?? "all"],
    queryFn: () => getTrends(branchId),
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useProcurement(branchId) {
  return useQuery({
    queryKey: ["analytics", "procurement", branchId ?? "all"],
    queryFn: () => getProcurement(branchId),
    retry: 2,
    retryDelay: 800,
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

export function useBranchAnomalies() {
  return useQuery({
    queryKey: ["analytics", "anomalies"],
    queryFn: getBranchAnomalies,
    retry: 2,
    retryDelay: 800,
    staleTime: 60 * 1000,
  });
}

export function useRefreshForecasts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: refreshForecasts,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["analytics", "dashboard"] }),
  });
}

export function useAllocation(options = {}) {
  return useQuery({
    queryKey: ["analytics", "allocation"],
    queryFn: getAllocation,
    retry: 2,
    retryDelay: 800,
    staleTime: 60 * 1000,
    ...options,
  });
}

export function useBranchComparison(range) {
  return useQuery({
    queryKey: ["analytics", "branch-comparison", range],
    queryFn: () => getBranchComparison(range),
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

export function useInsights(branchId, { enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: ["analytics", "insights", branchId ?? "all"],
    queryFn: () => getInsights(branchId),
    staleTime: (query) => (query.state.data?.status === "ok" ? 10 * 60 * 1000 : 0),
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export function useRegenerateInsights(branchId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => getInsights(branchId, true),
    onSuccess: (data) => {
      if (data?.status === "ok") queryClient.setQueryData(["analytics", "insights", branchId ?? "all"], data);
    },
  });
}