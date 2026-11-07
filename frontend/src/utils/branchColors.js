const PALETTE = [
  "#fc620e", // Primary Orange
  "#E9A23B", // Secondary
  "#2D9C78", // Teal Green
  "#3B82F6", // Blue
  "#D69E36", // Golden Yellow
  "#D65A72", // Rose
];

export function buildBranchColors(branches = []) {
  const sorted = [...branches].sort((a, b) => a.branch_id - b.branch_id);
  return new Map(sorted.map((b, i) => [b.branch_id, PALETTE[i % PALETTE.length]]));
}