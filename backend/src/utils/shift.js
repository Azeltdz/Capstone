const { TZ } = require('./dates');

const BEFORE_OPEN_MIN = 30; // cashiers may sign in this long before opening
const AFTER_CLOSE_MIN = 60; // and stay this long after closing, to finish their last bills

const toMinutes = (t) => {
  const [h, m] = String(t).split(':');
  return Number(h) * 60 + Number(m);
};

function manilaMinutes(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return get('hour') * 60 + get('minute');
}

// opens / closes are "HH:MM" or "HH:MM:SS" strings from a Postgres time column, or null for "no limit".
// A closing time earlier than the opening time means the shift runs past midnight.
function isWithinHours(opens, closes, now = new Date()) {
  if (!opens || !closes) return true;
  const open = toMinutes(opens);
  const close = toMinutes(closes);
  const span = close > open ? close - open : close - open + 1440;
  const window = Math.min(1440, BEFORE_OPEN_MIN + span + AFTER_CLOSE_MIN);
  const start = (((open - BEFORE_OPEN_MIN) % 1440) + 1440) % 1440;
  const offset = (manilaMinutes(now) - start + 1440) % 1440;
  return offset <= window;
}

function formatHour(t) {
  const [h, m] = String(t).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

const describeHours = (opens, closes) => `${formatHour(opens)} to ${formatHour(closes)}`;

module.exports = { isWithinHours, describeHours, BEFORE_OPEN_MIN, AFTER_CLOSE_MIN };