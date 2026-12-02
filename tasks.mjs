export const priorities = { none: "None", low: "Low", medium: "Medium", high: "High" };
export const repeatUnits = { day: "Day", week: "Week", month: "Month", year: "Year" };
export const dateFilters = {
  "": "Any date", today: "Today", tomorrow: "Tomorrow", upcoming: "Next 7 days",
  overdue: "Overdue", undated: "No date",
};

const DAY = 86_400_000;

export function emptyTasks() {
  return { folders: [], lists: [], sections: [], filters: [], items: [] };
}

export function parseTaskDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? date : null;
}

function utcKey(date) {
  const full = date.toISOString();
  return full.length === 24 && !full.startsWith("0000") ? full.slice(0, 10) : "";
}

export function shiftTaskDate(date, days) {
  const source = parseTaskDate(date);
  if (!source) return "";
  const shifted = new Date(+source + days * DAY);
  return Number.isFinite(+shifted) ? utcKey(shifted) : "";
}

export function nextTaskDate(date, { unit, interval, anchor }) {
  if (unit === "day" || unit === "week") return shiftTaskDate(date, interval * (unit === "week" ? 7 : 1));
  const next = parseTaskDate(date);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + interval * (unit === "year" ? 12 : 1));
  if (!Number.isFinite(+next)) return "";
  const after = new Date(+next);
  after.setUTCMonth(after.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(anchor, after.getUTCDate()));
  return utcKey(next);
}

export function shiftTaskSchedule(item, oldDate, newDate) {
  const days = (+parseTaskDate(newDate) - +parseTaskDate(oldDate)) / DAY;
  const date = item.date && shiftTaskDate(item.date, days);
  const endDate = date && item.endDate && shiftTaskDate(item.endDate, days);
  return {
    date, time: date ? item.time : "", endDate, endTime: endDate ? item.endTime : "",
    reminders: date ? item.reminders : [],
  };
}

export function tagKey(value) {
  return value.trim().replace(/^#+/, "").trim().toLowerCase();
}

export function matchesTaskDate(item, filter, today) {
  if (!filter) return true;
  if (filter === "undated") return !item.date;
  if (!item.date) return false;
  const end = item.endDate || item.date;
  if (filter === "overdue") return end < today;
  if (filter === "today") return item.date <= today && end >= today;
  const tomorrow = shiftTaskDate(today, 1);
  if (filter === "tomorrow") return item.date <= tomorrow && end >= tomorrow;
  return item.date <= shiftTaskDate(today, 7) && end >= tomorrow;
}

export function indexTasks(items) {
  const byId = new Map(items.map(item => [item.id, item]));
  const children = new Map();
  for (const item of items) {
    if (!children.has(item.parentId)) children.set(item.parentId, []);
    children.get(item.parentId).push(item);
  }
  return { byId, children };
}

export function isInCompletedView({ item, blocked }) {
  return Boolean(item.completedAt) || blocked;
}

export function taskTree(children, roots = children.get("") ?? []) {
  const result = [];
  const stack = roots.map(item => ({ item, root: item, depth: 0, blocked: false })).reverse();
  while (stack.length) {
    const entry = stack.pop();
    result.push(entry);
    const subtasks = children.get(entry.item.id) ?? [];
    for (let i = subtasks.length - 1; i >= 0; i--) {
      stack.push({ item: subtasks[i], root: entry.root, depth: entry.depth + 1, blocked: entry.blocked || Boolean(entry.item.completedAt) });
    }
  }
  return result;
}
