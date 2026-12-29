// Local-calendar-day helpers. Stored timestamps are UTC; the shop thinks
// in local days, so every day boundary here is local midnight (same
// convention as lib/reports.js parseRange / dayKey).

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 'YYYY-MM-DD' in local time.
function dayKey(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// [start, end) covering one local day. `date` may be 'YYYY-MM-DD' or a Date.
function dayRange(date) {
  const start = typeof date === 'string' && DATE_RE.test(date) ? new Date(`${date}T00:00:00`) : startOfDay(date || new Date());
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end, date: dayKey(start) };
}

// Inclusive from/to 'YYYY-MM-DD' query params -> [start, end).
// Defaults: `to` = today, `from` = `to` (single day) unless defaultDays set.
function rangeFromQuery(from, to, defaultDays = 0) {
  const endDay = to && DATE_RE.test(String(to)) ? String(to) : dayKey(new Date());
  const { end } = dayRange(endDay);
  let start;
  if (from && DATE_RE.test(String(from))) start = new Date(`${from}T00:00:00`);
  else {
    start = new Date(end);
    start.setDate(start.getDate() - (defaultDays + 1));
  }
  return { start, end, from: dayKey(start), to: dayKey(new Date(end.getTime() - 1)) };
}

// Parse a client-supplied expense/entry date: 'YYYY-MM-DD' is anchored at
// local noon so the stored instant keys to that same local day in every
// timezone; full ISO datetimes are taken as-is. Returns null if invalid.
function parseEntryDate(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && DATE_RE.test(value.trim())) {
    const d = new Date(`${value.trim()}T12:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const isToday = (d) => dayKey(d) === dayKey(new Date());

module.exports = { dayKey, startOfDay, dayRange, rangeFromQuery, parseEntryDate, isToday, DATE_RE };
