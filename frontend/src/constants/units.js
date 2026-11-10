export const UNITS = {
  g: { type: "weight", factor: 1 }, kg: { type: "weight", factor: 1000 },
  mL: { type: "volume", factor: 1 }, L: { type: "volume", factor: 1000 },
  pcs: { type: "count", factor: 1 }, dozen: { type: "count", factor: 12 },
};

export const UNIT_OPTIONS = ["g", "kg", "mL", "L", "pcs"];

export const WHOLE_UNITS = new Set(["pcs", "pc"]);
export const isWholeUnit = (unit) => WHOLE_UNITS.has(String(unit ?? "").trim().toLowerCase());

export function compatibleUnits(unit) {
  const u = UNITS[unit];
  if (!u) return [unit];
  return Object.keys(UNITS).filter((k) => UNITS[k].type === u.type);
}

export function convert(qty, from, to) {
  if (from === to) return qty;
  const a = UNITS[from];
  const b = UNITS[to];
  if (!a || !b || a.type !== b.type) return null;
  return Math.round(((qty * a.factor) / b.factor) * 1000) / 1000;
}