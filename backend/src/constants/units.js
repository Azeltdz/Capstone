const UNITS = {
  g: { type: 'weight', factor: 1 }, kg: { type: 'weight', factor: 1000 },
  mL: { type: 'volume', factor: 1 }, L: { type: 'volume', factor: 1000 },
  pcs: { type: 'count', factor: 1 }, dozen: { type: 'count', factor: 12 },
};

const isWholeUnit = (unit) => ['pcs', 'pc'].includes(String(unit ?? '').trim().toLowerCase());

function convert(qty, from, to) {
  if (from === to) return qty;
  const a = UNITS[from];
  const b = UNITS[to];
  if (!a || !b || a.type !== b.type) {
    throw Object.assign(new Error(`Can't convert ${from} to ${to}.`), { statusCode: 400 });
  }
  return Math.round(((qty * a.factor) / b.factor) * 1000) / 1000;
}

module.exports = { UNITS, convert, isWholeUnit };