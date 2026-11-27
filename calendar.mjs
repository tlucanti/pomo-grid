import { MINUTE, addDays, dayStart } from "./model.mjs";

const HOUR_HEIGHT = 64;
const DAY_MINUTES = 24 * 60;
const weekDay = new Intl.DateTimeFormat("en", { weekday: "short" });
const dayLabel = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" });
export const shortDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
export const pad = value => String(value).padStart(2, "0");
export const dateKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const safe = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function clockText(minutes) {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export function clockTime(timestamp) {
  return clockText(Math.floor(minutesOf(timestamp)));
}

export function parseClock(value) {
  const text = value.trim();
  const parts = text.match(/^(\d{1,2}):(\d{1,2})$/) || text.match(/^(\d{1,2})(\d{2})$/);
  if (!parts && !/^\d{1,2}$/.test(text)) return null;
  const hours = Number(parts ? parts[1] : text);
  const minutes = parts ? Number(parts[2]) : 0;
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

export function timeOnDate(timestamp, clock) {
  const date = new Date(timestamp);
  const hour = Math.floor(clock / 60);
  const minute = clock % 60;
  date.setHours(hour, minute, 0, 0);
  return date.getHours() === hour && date.getMinutes() === minute ? +date : NaN;
}

export function timeRange(start, end) {
  const first = clockTime(start);
  const last = clockTime(end);
  if (dateKey(new Date(start)) === dateKey(new Date(end))) return `${first} – ${last}`;
  return `${shortDate.format(start)} ${first} – ${shortDate.format(end)} ${last}`;
}

function isWeekend(day) {
  return day.getDay() === 0 || day.getDay() === 6;
}

function minutesOf(time) {
  const date = new Date(time);
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function dayEvents(records, day, minimumPixels = 24) {
  const next = +addDays(day, 1);
  return records.filter(record => record.start < next && record.end > day).map(record => {
    const from = Math.max(+day, record.start);
    const to = Math.min(next, record.end);
    const first = minutesOf(from);
    const last = to === next ? DAY_MINUTES : minutesOf(to);
    return {
      record,
      from,
      to,
      first,
      last: Math.min(DAY_MINUTES, Math.max(last, first + minimumPixels * 60 / HOUR_HEIGHT)),
    };
  }).sort((a, b) => a.first - b.first || b.last - a.last || a.from - b.from);
}

function placeEvents(events) {
  const groups = [];
  let group = [];
  let laneEnds = [];
  let groupEnd = 0;
  for (const event of events) {
    if (event.first >= groupEnd && group.length) {
      groups.push({ events: group, lanes: laneEnds.length });
      group = [];
      laneEnds = [];
    }
    let lane = laneEnds.findIndex(end => end <= event.first);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = event.last;
    group.push({ ...event, lane });
    groupEnd = Math.max(groupEnd, event.last);
  }
  if (group.length) groups.push({ events: group, lanes: laneEnds.length });
  return groups.flatMap(group => group.events.map(event => ({ ...event, lanes: group.lanes })));
}

function eventButton(event, className, placement = "") {
  const { record, from, to } = event;
  const color = record.kind === "manual" ? "manual" : record.kind === "partial" ? "partial" : "complete";
  const times = `${clockTime(from)} – ${clockTime(to)}`;
  const note = record.note?.replace(/\s+/g, " ").trim();
  const label = timeRange(record.start, record.end);
  return `<button type="button" class="calendar-event ${className} ${color}" ${placement} data-calendar-event data-record="${safe(record.id)}" aria-label="${safe(label)}">
    <strong class="event-time">${times}</strong>${note ? `<span class="event-note">${safe(note)}</span>` : ""}
  </button>`;
}

function timeGrid(records, start, end, today, defaultHour, compact) {
  const columns = [];
  const minimumPixels = compact ? 42 : 24;
  for (let day = start; day < end; day = addDays(day, 1)) columns.push({ day, events: dayEvents(records, day, minimumPixels) });
  const hours = Array.from({ length: 24 }, (_, hour) => `<span style="--hour:${hour}">${pad(hour)}:00</span>`).join("");
  const dates = columns.map(({ day }) => {
    const key = dateKey(day);
    const classes = `calendar-date${key === today ? " is-today" : ""}`;
    const content = `<span>${weekDay.format(day)}</span><strong>${day.getDate()}</strong>`;
    if (columns.length === 1) return `<div class="${classes}" aria-label="${dayLabel.format(day)}">${content}</div>`;
    return `<button type="button" class="${classes}" data-calendar-day="${key}" aria-label="${dayLabel.format(day)}">${content}</button>`;
  }).join("");
  const days = columns.map(({ events, day }) => `<div class="calendar-day${dateKey(day) === today ? " is-today" : ""}${isWeekend(day) ? " is-weekend" : ""}" aria-label="${dayLabel.format(day)}">
    ${placeEvents(events).map(event => {
      const { first, last, lane, lanes } = event;
      const style = `style="--top:${first / DAY_MINUTES * 100}%;--height:${(last - first) / DAY_MINUTES * 100}%;--left:${lane / lanes * 100}%;--width:${100 / lanes}%"`;
      return eventButton(event, "timed-event", style);
    }).join("")}</div>`).join("");
  const firstEvent = Math.min(...columns.map(({ events }) => events[0]?.first ?? Infinity), DAY_MINUTES);
  const initialHour = defaultHour ?? (firstEvent < DAY_MINUTES ? Math.max(0, Math.floor(firstEvent / 60) - 1) : 8);
  return `<div class="calendar-scroll" data-calendar-scroll data-start-scroll="${initialHour * HOUR_HEIGHT}" tabindex="0" role="region" aria-label="Hourly calendar">
    <div class="calendar-time-grid${columns.length === 1 ? " single-day" : ""}" style="--days:${columns.length};--hour-height:${HOUR_HEIGHT}px">
      <div class="calendar-header"><div class="calendar-corner"></div>${dates}</div>
      <div class="calendar-body"><div class="calendar-time-labels" aria-hidden="true">${hours}</div>${days}</div>
    </div>
  </div>`;
}

function monthBounds(start, end) {
  return [addDays(start, -((start.getDay() + 6) % 7)), addDays(end, (7 - (end.getDay() + 6) % 7) % 7)];
}

function weekdayLabels(first) {
  return Array.from({ length: 7 }, (_, offset) => `<span>${weekDay.format(addDays(first, offset))}</span>`).join("");
}

function monthGrid(records, start, end, today) {
  const [first, last] = monthBounds(start, end);
  const headers = weekdayLabels(first);
  const cells = [];
  for (let day = first; day < last; day = addDays(day, 1)) {
    const key = dateKey(day);
    const active = day >= start && day < end;
    const dates = active ? dayEvents(records, day).map(event => eventButton(event, "month-event")).join("") : "";
    cells.push(`<div class="month-cell${active ? "" : " outside-month"}${key === today ? " is-today" : ""}${isWeekend(day) ? " is-weekend" : ""}">
      <button type="button" class="month-date" data-calendar-day="${key}" aria-label="${dayLabel.format(day)}">${day.getDate()}</button>
      ${dates}</div>`);
  }
  return `<div class="month-scroll" data-calendar-scroll tabindex="0" role="region" aria-label="Monthly calendar">
    <div class="calendar-month"><div class="month-header">${headers}</div><div class="month-cells">${cells.join("")}</div></div>
  </div>`;
}

function compactDates(records, start, end, selected, today, range) {
  const [first, last] = range === "month" ? monthBounds(start, end) : [start, end];
  const dates = [];
  for (let day = first; day < last; day = addDays(day, 1)) {
    if (day < start || day >= end) {
      dates.push('<span aria-hidden="true"></span>');
      continue;
    }
    const key = dateKey(day);
    const next = +addDays(day, 1);
    const hasSessions = records.some(record => record.start < next && record.end > day);
    const label = `${dayLabel.format(day)}${hasSessions ? ", sessions logged" : ""}`;
    dates.push(`<button class="compact-date${key === today ? " is-today" : ""}${hasSessions ? " has-sessions" : ""}"
      type="button" data-calendar-select="${key}" aria-label="${label}" aria-pressed="${key === selected}"><span>${day.getDate()}</span></button>`);
  }
  return `<div class="compact-calendar" role="group" aria-label="Days in this ${range}">
    <div class="compact-weekdays" aria-hidden="true">${weekdayLabels(first)}</div>
    <div class="compact-dates">${dates.join("")}</div>
  </div>`;
}

export function calendarMarkup(records, start, end, range, today, { defaultHour, compact = false, selectedDate = start } = {}) {
  if (compact && range !== "day") {
    const day = selectedDate >= start && selectedDate < end ? dayStart(selectedDate) : start;
    return compactDates(records, start, end, dateKey(day), today, range) +
      timeGrid(records, day, addDays(day, 1), today, defaultHour, true);
  }
  return range === "month" ? monthGrid(records, start, end, today) : timeGrid(records, start, end, today, defaultHour, compact);
}
