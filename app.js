import {
  MINUTE, SHORT_BREAKS_PER_CYCLE, DURATION_LIMITS, PHASES,
  freshTimer, initialState, restoreState, remaining, updateSettings, startTimer,
  pauseTimer, saveTimerRecord, clearDraft, leaveBreak, finishFocus, overtimeElapsed, settleTimer, dayStart, addDays,
  periodFor, durationOf, recordsIn,
} from "./model.mjs";
import { calendarMarkup, dateKey, pad, safe, shortDate, timeRange } from "./calendar.mjs";
import MarkdownIt from "./vendor/markdown-it.mjs";

const icons = {
  logo: '<circle cx="12" cy="12" r="7.5"/><path d="M12 7.9v4.5l2.9 1.7M9.5 2.5h5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M9 2h6m-3 8v3l2 1m4.2-7.2L20 5"/>',
  chart: '<path d="M4 4v16h16M8 15v-3m5 3V8m5 7V5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-.5 2.1-1.8 1-2-.6-1.8 3.1 1.5 1.5v2.8L3 14.5l1.8 3.1 2-.6 1.8 1 .5 2.1h3.7l.5-2.1 1.8-1 2 .6 1.8-3.1-1.5-1.6v-2.8l1.5-1.5-1.8-3.1-2 .6-1.8-1-.5-2.1Z" transform="translate(1 0)"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-11 4h1m4 0h1"/>',
  activity: '<path d="M2 12h4l3-6 4 12 3-6h6"/>',
  play: '<path d="M8 5.5v13l10-6.5Z" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  "sound-on": '<path d="M4 10v4h4l5 4V6l-5 4H4Zm12-1a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  "sound-off": '<path d="M4 10v4h4l5 4V6l-5 4H4Zm12 0 4 4m0-4-4 4"/>',
  pause: '<path d="M9 6v12m6-12v12" stroke-width="2.75"/>',
  reset: '<path d="M4 11a8 8 0 1 1 2 6.5M4 5v6h6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  skip: '<path d="M5 5.5v13l10-6.5ZM19 6v12"/>',
  tag: '<path d="m3.5 12 8.7 8.4 8.3-8.3-8.7-8.4H3.5v8.3Z"/><circle cx="8" cy="8" r=".8"/>',
  note: '<path d="M7 3.5h7l4 4V20H6V3.5Zm7 0v4.2h4M9 12h6m-6 3.5h6"/>',
  history: '<path d="M3.5 11.5a8.5 8.5 0 1 1 2.1 6.1M3.5 5.4v6.1h6m2.5-4v4.7l3 2"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01m3.3 0h.01m3.4 0h.01m3.3 0h.01M7 14h.01m3.1 0h7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const buttonIcon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
const icon = name => `<span data-icon="${name}" aria-hidden="true">${buttonIcon(name)}</span>`;
const markdown = new MarkdownIt({ html: false, breaks: true });
markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const label = safe(renderer.renderInlineAsText(token.children, options, env) || "Open image");
  const source = token.attrGet("src");
  return /^data:/i.test(source) ? label : `<a href="${safe(source)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
};
const storageKey = "pomo-grid-v1";
const noTask = "No task";
const recordType = { complete: "Pomodoro", partial: "Ended early", manual: "Manual session" };
const headlineDate = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" });
const monthDate = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" });
const localInput = time => {
  const date = new Date(time);
  return `${dateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

let state = initialState();
let memoryOnly = false;
let view = "focus";
let range = "day";
let viewDate = dayStart(Date.now());
let dayKey = dateKey(viewDate);
let taskFilter = "";
let currentRecord = null;
let confirmation;
let audio;
let toastTimeout;
let checkingDeadline = false;
let noteMode = "write";
let shownDraft;
let previewAnchor;
let previewTimeout;

function read() {
  if (memoryOnly) return state;
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return initialState();
    return restoreState(JSON.parse(saved));
  } catch {
    return state;
  }
}

function persist(next) {
  state = next;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    memoryOnly = false;
    return true;
  } catch {
    memoryOnly = true;
    return false;
  }
}

function announce(message) {
  const toast = $("#toast");
  clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.hidden = false;
  toastTimeout = setTimeout(() => { toast.hidden = true; }, 4600);
}

function unlockSound(enabled = state.settings.sound) {
  if (!enabled) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  try {
    audio ??= new Audio();
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch {
    // Timing and logging still work when audio is unavailable.
  }
}

function chime() {
  if (audio?.state !== "running") return;
  const start = audio.currentTime;
  [523.25, 659.25, 783.99].forEach((frequency, index) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const time = start + index * .15;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(.14, time + .035);
    gain.gain.exponentialRampToValueAtTime(.001, time + .32);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(time);
    oscillator.stop(time + .33);
  });
}

async function update(mutate = () => {}, { draft } = {}) {
  const apply = () => {
    const next = read();
    const now = Date.now();
    // Persist the current draft in the same update as any timer changes.
    if (draft && next.draft.id === draft.id) next.draft.text = draft.text;
    const completion = settleTimer(next, now);
    const message = mutate(next, now);
    const transition = completion || settleTimer(next, now);
    const saved = persist(next);
    if (!draft || transition || state.draft.id !== draft.id) render();
    if (!saved) announce("Browser storage is unavailable. Changes will be lost when you reload.");
    else if (message || transition) announce(transition?.message || message);
    if (transition?.sound && state.settings.sound) chime();
  };
  if (navigator.locks) await navigator.locks.request(storageKey, apply);
  else apply();
}

function durationText(ms) {
  if (ms > 0 && ms < MINUTE) return "<1m";
  const total = Math.floor(ms / MINUTE);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return hours ? `${hours}h${minutes ? ` ${minutes}m` : ""}` : `${minutes}m`;
}

function timerText(seconds) {
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

function countdownText(ms) {
  return timerText(Math.ceil(ms / 1000));
}

function renderOvertime(now) {
  const { timer } = state;
  const elapsed = overtimeElapsed(timer, now);
  const focus = timer.phase === "focus";
  const allowOvertime = focus && elapsed >= MINUTE;
  $("#overtime-timer").hidden = !allowOvertime;
  $("#break-overtime").hidden = focus;

  const value = `+${timerText(Math.floor(elapsed / 1000))}`;
  const digits = $(focus ? "#overtime-digits" : "#break-overtime-digits");
  if (digits.textContent !== value) digits.textContent = value;
  const label = focus ? allowOvertime ? "Overtime" : "Time’s up" : "Break complete";
  if ($("#timer-round").textContent !== label) $("#timer-round").textContent = label;
  const title = `${focus && !allowOvertime ? "Focus complete" : `${value} · ${PHASES[timer.phase].label} overtime`} · Pomo Grid`;
  if (document.title !== title) document.title = title;
}

function renderSound() {
  const enabled = state.settings.sound;
  const button = $("#toggle-sound");
  const label = enabled ? "Sound on" : "Sound off";
  button.setAttribute("aria-pressed", enabled);
  button.title = enabled ? "Turn completion sound off" : "Turn completion sound on";
  if (button.lastElementChild.textContent !== label) {
    button.innerHTML = `${icon(enabled ? "sound-on" : "sound-off")}<span>${label}</span>`;
  }
}

function summarize(entries) {
  return entries.reduce((total, item) => total + item.duration, 0);
}

function renderTimer() {
  const { timer, shortBreaks } = state;
  const now = Date.now();
  const left = remaining(timer, now);
  const value = countdownText(left);
  const digits = $("#timer-digits");
  if (digits.textContent !== value) {
    digits.textContent = value;
    const [minutes, seconds] = value.split(":").map(Number);
    digits.setAttribute("aria-label", `${minutes} ${minutes === 1 ? "minute" : "minutes"} and ${seconds} ${seconds === 1 ? "second" : "seconds"} remaining`);
    digits.classList.toggle("wide", value.length > 5);
  }
  $("#timer-ring").style.setProperty("--ratio", left / timer.duration);
  const overtime = timer.status === "overtime";
  if (overtime) {
    renderOvertime(now);
  } else {
    $("#overtime-timer").hidden = true;
    $("#break-overtime").hidden = true;
    document.title = timer.status === "idle" ? "Pomo Grid" : `${value} · ${PHASES[timer.phase].label} · Pomo Grid`;
    $("#timer-round").textContent = timer.status === "paused" ? "Paused" :
      timer.phase === "focus" ? `Round ${shortBreaks + 1} of ${SHORT_BREAKS_PER_CYCLE + 1}` : "Next up · Focus";
  }

  const running = timer.status === "running";
  const active = timer.status !== "idle";
  const completedFocus = overtime && timer.phase === "focus";
  const completedBreak = overtime && timer.phase !== "focus";
  const startLabel = completedFocus ? "Focus complete" : completedBreak ? "Start focus" :
    running ? "Pause" : active ? "Resume" : PHASES[timer.phase].start;
  const primary = $("#start-timer");
  if (primary.lastElementChild.textContent !== startLabel) {
    primary.innerHTML = `${icon(completedFocus ? "check" : running ? "pause" : "play")}<span>${startLabel}</span>`;
  }
  primary.title = completedFocus ? "Save the original focus time" : "";

  const stopLabel = timer.phase === "focus" ? "End session" : "Skip break";
  const stop = $("#end-timer");
  stop.disabled = completedBreak || (timer.phase === "focus" && !active);
  $("#reset-timer").disabled = completedBreak;
  if (stop.title !== stopLabel) {
    stop.title = stopLabel;
    stop.setAttribute("aria-label", stopLabel);
    stop.innerHTML = icon(timer.phase === "focus" ? "stop" : "skip");
  }

  $("#timer-card").dataset.phase = timer.phase;
  $("#timer-phase").textContent = PHASES[timer.phase].label.toUpperCase();
  const task = timer.phase === "focus" && active ? timer.task : state.task;
  $("#task-text").textContent = task || "Set a focus task";
  $("#choose-task").title = task || "Set a focus task";
}

function renderClock() {
  const now = Date.now();
  const key = dateKey(new Date(now));
  if (key !== dayKey) {
    if (dateKey(viewDate) === dayKey) viewDate = dayStart(now);
    dayKey = key;
    render();
  }
  if (state.timer.status === "running" && state.timer.deadline <= now && !checkingDeadline) {
    checkingDeadline = true;
    update().finally(() => { checkingDeadline = false; });
  } else if (state.timer.status === "running") {
    const digits = $("#timer-digits");
    if (digits.textContent !== countdownText(remaining(state.timer, now))) renderTimer();
  } else if (state.timer.status === "overtime") {
    renderOvertime(now);
  }
}

function renderGoal() {
  const today = dayStart(Date.now());
  const entries = recordsIn(state.records, today, addDays(today, 1));
  const total = summarize(entries);
  const goal = state.settings.goal;
  const percent = Math.min(100, Math.floor(total / (goal * MINUTE) * 100));
  $("#today-date").dateTime = dateKey(today);
  $("#today-date").textContent = headlineDate.format(today);
  for (const bar of [$("#goal-progress span"), $("#today-goal-progress span")]) {
    bar.style.width = `${percent}%`;
  }
  const goalLabel = `${Math.floor(total / MINUTE)} / ${goal} min`;
  $("#goal-current").textContent = goalLabel;
  $("#today-goal-current").textContent = goalLabel;
  $("#goal-percent").textContent = `${percent}%`;
  $("#today-minutes").textContent = durationText(total);
  $("#today-sessions").textContent = entries.length;
}

function recentRecordsMarkup(entries) {
  if (!entries.length) return `<div class="empty-state">${icon("history")}<p><strong>No focus sessions yet</strong><span>Finish a focus session to see it here.</span></p></div>`;
  let markup = "";
  let previousDate = "";
  for (const { record, segments, duration } of entries.slice(0, 4)) {
    const date = new Date(segments[0][0]);
    const key = dateKey(date);
    if (key !== previousDate) {
      if (previousDate) markup += "</div>";
      const label = key === dayKey ? "Today" : headlineDate.format(date);
      markup += `<div class="record-group"><h3 class="record-date">${label}</h3>`;
      previousDate = key;
    }
    const times = timeRange(record.start, record.end);
    const detail = `${record.task ? `${times} · ` : ""}${recordType[record.kind]}${record.note?.trim() ? " · Notes" : ""}`;
    markup += `<button class="record-item ${record.kind}" type="button" data-record="${safe(record.id)}">
      ${icon(record.kind === "manual" ? "calendar" : "timer")}
      <span class="record-copy"><strong>${safe(record.task || times)}</strong><small>${safe(detail)}</small></span>
      <span class="record-duration">${safe(durationText(duration))}</span>
    </button>`;
  }
  return markup + "</div>";
}

function renderMarkdown(container, value, empty) {
  if (value?.trim()) container.innerHTML = markdown.render(value);
  else container.textContent = empty;
}

function renderNotes() {
  if (shownDraft !== state.draft.id) {
    shownDraft = state.draft.id;
    noteMode = "write";
  }
  const editor = $("#session-note");
  const preview = $("#session-note-preview");
  editor.hidden = noteMode !== "write";
  preview.hidden = noteMode !== "preview";
  if (editor.value !== state.draft.text) editor.value = state.draft.text;
  if (!preview.hidden) renderMarkdown(preview, state.draft.text, "No notes yet.");
  $("#notes-context").textContent = state.timer.phase === "focus" ? "Current Pomo" : "Next Pomo";
  $$("[data-note-mode]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.noteMode === noteMode));
  });
}

function renderDashboard() {
  renderNotes();
  const now = new Date();
  const [start, end] = periodFor(now, "day");
  renderCalendar($("#daily-activity"), state.records, start, end, "day", Math.max(0, now.getHours() - 3));
}

function hideCalendarPreview() {
  clearTimeout(previewTimeout);
  previewAnchor?.removeAttribute("aria-describedby");
  previewAnchor = undefined;
  $("#calendar-preview").hidden = true;
}

function showCalendarPreview(anchor) {
  clearTimeout(previewTimeout);
  if (previewAnchor === anchor) return;
  const record = state.records.find(item => item.id === anchor.dataset.record);
  if (!record) return;
  hideCalendarPreview();
  previewAnchor = anchor;
  const preview = $("#calendar-preview");
  $("#calendar-preview-time").textContent = `${timeRange(record.start, record.end)} · ${durationText(durationOf(record.segments))} focused`;
  renderMarkdown($("#calendar-preview-note"), record.note, "No notes for this session.");
  preview.hidden = false;
  preview.scrollTop = 0;
  anchor.setAttribute("aria-describedby", preview.id);
  positionCalendarPreview(anchor, preview);
}

function positionCalendarPreview(anchor, preview) {
  const edge = 12;
  const gap = 7;
  const rect = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = preview;
  const roomRight = innerWidth - rect.right;
  const roomLeft = rect.left;
  let x = roomRight >= width + gap + edge ? rect.right + gap : rect.left - width - gap;
  let y = rect.top;
  if (roomRight < width + gap + edge && roomLeft < width + gap + edge) {
    x = rect.left;
    y = rect.bottom + height + gap < innerHeight ? rect.bottom + gap : rect.top - height - gap;
  }
  preview.style.left = `${Math.max(edge, Math.min(x, innerWidth - width - edge))}px`;
  preview.style.top = `${Math.max(edge, Math.min(y, innerHeight - height - edge))}px`;
}

function renderCalendar(activity, records, start, end, calendarRange, defaultHour) {
  const scroll = activity.querySelector("[data-calendar-scroll]");
  const key = `${calendarRange}:${dateKey(start)}`;
  const previous = activity.dataset.periodKey === key && scroll ? { top: scroll.scrollTop, left: scroll.scrollLeft } : null;
  activity.dataset.periodKey = key;
  if (previewAnchor && activity.contains(previewAnchor)) hideCalendarPreview();
  activity.innerHTML = calendarMarkup(records, start, end, calendarRange, dayKey, defaultHour);
  const next = activity.querySelector("[data-calendar-scroll]");
  next.scrollTop = previous?.top ?? Number(next.dataset.startScroll || 0);
  next.scrollLeft = previous?.left ?? 0;
}

function knownTasks() {
  return [...new Set([state.task, ...state.records.map(record => record.task)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function renderFilters() {
  const select = $("#task-filter");
  const options = new Map([["", "All tasks"]]);
  if (state.records.some(record => !record.task)) options.set("untitled", noTask);
  for (const name of knownTasks()) options.set(`task:${name}`, name);
  if (!options.has(taskFilter)) taskFilter = "";
  select.replaceChildren(...[...options].map(([key, label]) => new Option(label, key)));
  select.value = taskFilter;
}

function renderTimeline() {
  const [start, end] = periodFor(viewDate, range);
  $$(".range-tabs button").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.range === range));
  });
  const periodLabel = {
    day: shortDate.format(start) + (start.getFullYear() === new Date().getFullYear() ? "" : `, ${start.getFullYear()}`),
    week: `${shortDate.format(start)} – ${shortDate.format(addDays(end, -1))}`,
    month: monthDate.format(start),
  };
  $("#period-label").textContent = periodLabel[range];
  $("#period-date").value = dateKey(viewDate);
  renderFilters();

  const filtered = state.records.filter(record => !taskFilter || (record.task ? `task:${record.task}` : "untitled") === taskFilter);
  const entries = recordsIn(filtered, start, end);
  const total = summarize(entries);
  $("#period-time").textContent = durationText(total);
  $("#period-count").textContent = entries.length;
  $("#period-average").textContent = durationText(entries.length ? total / entries.length : 0);
  renderCalendar($("#period-activity"), filtered, start, end, range);

  const byTask = new Map();
  for (const item of entries) {
    const task = item.record.task;
    byTask.set(task, (byTask.get(task) || 0) + item.duration);
  }
  $("#breakdown-card").hidden = !byTask.size;
  const latest = recordsIn(state.records, new Date(0), new Date(8.64e15));
  $("#recent-records").innerHTML = recentRecordsMarkup(latest);
  $("#task-breakdown").innerHTML = [...byTask].sort((first, second) => second[1] - first[1]).map(([task, time]) => `
    <div class="breakdown-row"><span title="${safe(task || noTask)}">${safe(task || noTask)}</span>
    <div class="breakdown-track" aria-hidden="true"><span style="width:${time / total * 100}%"></span></div><strong>${safe(durationText(time))}</strong></div>`).join("");
}

function render() {
  renderTimer();
  renderSound();
  renderGoal();
  if (view === "focus") renderDashboard();
  if (view === "timeline") renderTimeline();
  $("#task-suggestions").replaceChildren(...knownTasks().map(task => new Option(task)));
}

function route() {
  const requested = location.hash.slice(1);
  const next = requested === "timeline" ? "timeline" : "focus";
  if (view !== next) {
    hideCalendarPreview();
    window.scrollTo(0, 0);
  }
  view = next;
  document.body.dataset.view = view;
  $$(".page").forEach(page => { page.hidden = page.id !== `${view}-page`; });
  $$(".navigation a").forEach(link => {
    if (link.dataset.page === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  render();
}

async function completeFocus(includeOvertime) {
  const id = state.timer.id;
  let saved = false;
  await update((next, now) => {
    if (next.timer.id !== id) return;
    saved = finishFocus(next, now, { includeOvertime });
    if (saved) return includeOvertime ? "Focus session saved with overtime." : "Focus session saved.";
  });
  if (saved && view === "focus") $("#start-timer").focus();
}

function toggleTimer() {
  const { id, phase, status } = state.timer;
  if (phase === "focus" && status === "overtime") {
    completeFocus(false);
    return;
  }
  unlockSound();
  update((next, now) => {
    if (next.timer.id !== id || next.timer.phase !== phase) return;
    if (status === "overtime") {
      if (next.timer.status !== "overtime") return;
      leaveBreak(next);
    } else if (status === "running") {
      if (next.timer.status === "running") pauseTimer(next.timer, now);
      return;
    }
    startTimer(next, now);
  });
}

function openConfirmation({ title, text, accept, discard, onAccept, onDiscard }) {
  confirmation = { onAccept, onDiscard };
  $("#confirm-title").textContent = title;
  $("#confirm-text").textContent = text;
  $("#confirm-accept").textContent = accept;
  $("#confirm-discard").textContent = discard || "";
  $("#confirm-discard").hidden = !discard;
  $("#confirm-dialog").showModal();
}

function stopTimer(action) {
  const { timer } = state;
  const focus = timer.phase === "focus";
  const reset = (next, now, keep) => {
    if (next.timer.id !== timer.id || next.timer.phase !== timer.phase) return;
    if (!focus && next.timer.status === "overtime") return;
    if (!focus && action === "end") {
      leaveBreak(next);
      return;
    }
    if (keep && finishFocus(next, now)) return "Focus session saved.";
    if (next.timer.status === "running") pauseTimer(next.timer, now);
    const logged = keep && saveTimerRecord(next, "partial");
    if (focus && timer.status !== "idle") clearDraft(next);
    next.timer = freshTimer(timer.phase, next.settings);
    return logged ? "Focus session saved." : undefined;
  };
  if (!focus && timer.status === "overtime") return;
  if (timer.status === "idle" || (!focus && action === "end")) {
    update((next, now) => reset(next, now, false));
    return;
  }

  openConfirmation({
    title: action === "reset" ? "Reset timer?" : "End focus session?",
    text: focus ? "Save the focus time and notes you’ve logged so far, or discard this session." : "This will restart the current break.",
    accept: focus ? "Save session" : "Reset break",
    discard: focus ? "Discard" : null,
    onAccept: () => update((next, now) => reset(next, now, focus)),
    onDiscard: () => update((next, now) => reset(next, now, false)),
  });
}

function renderRecordNote(value) {
  $("#record-note-details").hidden = !value.trim();
  renderMarkdown($("#record-note-preview"), value, "");
}

function openRecord(record = null) {
  const dialog = $("#record-dialog");
  const form = $("#record-form");
  const { task, start, end, note } = form.elements;
  currentRecord = record;
  const recent = Math.floor(Date.now() / MINUTE) * MINUTE;
  const reference = dateKey(viewDate) < dayKey && view === "timeline" ? new Date(viewDate).setHours(12, 0, 0, 0) : recent;
  task.value = record?.task || "";
  start.value = localInput(record?.start ?? reference - state.settings.focus * MINUTE);
  end.value = localInput(record?.end ?? reference);
  note.value = record?.note || "";
  $("#record-note-details").open = Boolean(record?.note?.trim());
  renderRecordNote(note.value);
  $("#record-title").textContent = record ? "Edit session" : "Add session";
  $("#delete-record").hidden = !record;
  $("#record-error").hidden = true;
  const summary = $("#record-summary");
  summary.hidden = !record;
  if (record) summary.textContent = `${recordType[record.kind]} · ${durationText(durationOf(record.segments))} of active focus · ${record.segments.length} focus ${record.segments.length === 1 ? "block" : "blocks"}`;
  dialog.showModal();
}

function saveRecord(event) {
  event.preventDefault();
  const { task, start, end, note } = event.currentTarget.elements;
  const original = currentRecord;
  const unchanged = original && start.value === localInput(original.start) && end.value === localInput(original.end);
  const from = unchanged ? original.start : new Date(start.value).getTime();
  const to = unchanged ? original.end : new Date(end.value).getTime();
  const error = $("#record-error");
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to > Date.now()) {
    error.textContent = to > Date.now() ? "A session can’t end in the future." : "The end time must be after the start time.";
    error.hidden = false;
    return;
  }
  const record = {
    id: original?.id || crypto.randomUUID(),
    kind: original?.kind || "manual",
    task: task.value.trim(),
    note: note.value,
    start: from,
    end: to,
    segments: unchanged ? original.segments : [[from, to]],
  };
  $("#record-dialog").close();
  update(next => {
    if (original) {
      const index = next.records.findIndex(item => item.id === original.id);
      if (index < 0) return "This session has already been deleted.";
      next.records[index] = record;
    } else {
      next.records.push(record);
    }
    if (view === "timeline" && !original) {
      viewDate = dayStart(from);
      taskFilter = "";
    }
    return "Session saved.";
  });
}

function movePeriod(delta) {
  if (range === "month") viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + delta, 1);
  else viewDate = addDays(viewDate, delta * (range === "week" ? 7 : 1));
  renderTimeline();
}

function finishConfirmation(action) {
  const handler = confirmation?.[action];
  $("#confirm-dialog").close();
  handler?.();
}

function openSettingsDialog(dialog) {
  for (const input of dialog.querySelectorAll("input[name]")) input.value = state.settings[input.name];
  dialog.showModal();
}

function bindSettings(form, message) {
  form.addEventListener("submit", event => {
    event.preventDefault();
    const inputs = [...form.querySelectorAll("input[name]")];
    const changes = Object.fromEntries(inputs.map(input => [input.name, input.valueAsNumber]));
    form.closest("dialog").close();
    update((next, now) => {
      updateSettings(next, changes, now);
      return message;
    });
  });
}

for (const input of $$("#duration-form input[name]")) input.max = DURATION_LIMITS[input.name];

$$("[data-icon]").forEach(element => {
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = buttonIcon(element.dataset.icon);
});
state = read();

$("#start-timer").addEventListener("click", toggleTimer);
$("#overtime-timer").addEventListener("click", () => completeFocus(true));
$("#reset-timer").addEventListener("click", () => stopTimer("reset"));
$("#end-timer").addEventListener("click", () => stopTimer("end"));
$("#edit-durations").addEventListener("click", () => openSettingsDialog($("#duration-dialog")));
$("#toggle-sound").addEventListener("click", () => {
  const enabled = !state.settings.sound;
  unlockSound(enabled);
  update((next, now) => { updateSettings(next, { sound: enabled }, now); });
});

for (const button of $$("[data-edit-goal]")) {
  button.addEventListener("click", () => openSettingsDialog($("#goal-dialog")));
}
$("#open-daily-timeline").addEventListener("click", () => {
  viewDate = dayStart(Date.now());
  range = "day";
  taskFilter = "";
});

$("#session-note").addEventListener("input", event => {
  const draft = { id: state.draft.id, text: event.currentTarget.value };
  state.draft = draft;
  update(undefined, { draft });
});
$$("[data-note-mode]").forEach(button => button.addEventListener("click", () => {
  noteMode = button.dataset.noteMode;
  renderNotes();
}));

$("#choose-task").addEventListener("click", () => {
  const { task, timer } = state;
  $("#task-form").elements.task.value = timer.phase === "focus" && timer.status !== "idle" ? timer.task : task;
  $("#task-dialog").showModal();
});
$("#task-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = event.currentTarget.elements.task.value.trim();
  $("#task-dialog").close();
  update(next => {
    next.task = name;
    if (next.timer.phase === "focus" && next.timer.status !== "idle") next.timer.task = name;
  });
});

$("#record-form").addEventListener("submit", saveRecord);
$("#record-form").elements.note.addEventListener("input", event => renderRecordNote(event.currentTarget.value));
$("#delete-record").addEventListener("click", () => {
  const id = currentRecord.id;
  openConfirmation({
    title: "Delete this session?",
    text: "It will be removed from your timeline and focus totals.",
    accept: "Delete session",
    onAccept: () => {
      $("#record-dialog").close();
      update(next => {
        next.records = next.records.filter(record => record.id !== id);
        return "Session deleted.";
      });
    },
  });
});
$("#confirm-accept").addEventListener("click", () => finishConfirmation("onAccept"));
$("#confirm-discard").addEventListener("click", () => finishConfirmation("onDiscard"));
$$("[data-close]").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
$$("[data-add-record]").forEach(button => button.addEventListener("click", () => openRecord()));

$$(".range-tabs button").forEach(button => button.addEventListener("click", () => {
  range = button.dataset.range;
  renderTimeline();
}));
$("#task-filter").addEventListener("change", event => {
  taskFilter = event.currentTarget.value;
  renderTimeline();
});
$("#previous-period").addEventListener("click", () => movePeriod(-1));
$("#next-period").addEventListener("click", () => movePeriod(1));
$("#current-period").addEventListener("click", () => {
  viewDate = dayStart(Date.now());
  renderTimeline();
});
const datePicker = $("#period-date");
datePicker.hidden = false;
datePicker.tabIndex = -1;
$("#period-label").addEventListener("click", () => {
  if (datePicker.showPicker) {
    try {
      datePicker.showPicker();
      return;
    } catch {
      // Let the browser's native date field receive focus when embedded.
    }
  }
  datePicker.classList.add("is-open");
  datePicker.tabIndex = 0;
  datePicker.focus();
});
datePicker.addEventListener("blur", () => {
  datePicker.classList.remove("is-open");
  datePicker.tabIndex = -1;
});
datePicker.addEventListener("change", () => {
  if (!datePicker.value) return;
  viewDate = new Date(`${datePicker.value}T00:00:00`);
  renderTimeline();
});

bindSettings($("#duration-form"), "Timer durations saved.");
bindSettings($("#goal-form"), "Daily goal saved.");

const calendarPreview = $("#calendar-preview");
const eventAnchor = event => event.target.closest("[data-calendar-event]");

document.addEventListener("pointerover", event => {
  const anchor = eventAnchor(event);
  if (anchor && event.pointerType !== "touch") showCalendarPreview(anchor);
});
document.addEventListener("pointerout", event => {
  const anchor = eventAnchor(event);
  if (!anchor || anchor !== previewAnchor || anchor.contains(event.relatedTarget)) return;
  clearTimeout(previewTimeout);
  previewTimeout = setTimeout(hideCalendarPreview, 165);
});
document.addEventListener("focusin", event => {
  const anchor = eventAnchor(event);
  if (anchor) showCalendarPreview(anchor);
});
document.addEventListener("focusout", event => {
  if (eventAnchor(event) === previewAnchor && !calendarPreview.contains(event.relatedTarget)) hideCalendarPreview();
});
calendarPreview.addEventListener("pointerenter", () => clearTimeout(previewTimeout));
calendarPreview.addEventListener("pointerleave", hideCalendarPreview);
addEventListener("resize", hideCalendarPreview);
addEventListener("scroll", event => {
  if (!previewAnchor || (event.target instanceof Node && calendarPreview.contains(event.target))) return;
  const rect = previewAnchor.getBoundingClientRect();
  const scroller = previewAnchor.closest("[data-calendar-scroll]");
  const clip = scroller.getBoundingClientRect();
  const header = scroller.querySelector(".calendar-header")?.offsetHeight || 0;
  if (rect.bottom <= Math.max(0, clip.top + header) || rect.top >= Math.min(innerHeight, clip.bottom) ||
      rect.right <= Math.max(0, clip.left) || rect.left >= Math.min(innerWidth, clip.right)) {
    hideCalendarPreview();
  } else {
    positionCalendarPreview(previewAnchor, calendarPreview);
  }
}, true);

document.addEventListener("click", event => {
  const entry = event.target.closest("[data-record]");
  if (entry) {
    const record = state.records.find(item => item.id === entry.dataset.record);
    if (record) {
      hideCalendarPreview();
      openRecord(record);
    }
  }
  const day = event.target.closest("[data-calendar-day]");
  if (day && range !== "day") {
    viewDate = new Date(`${day.dataset.calendarDay}T00:00:00`);
    range = "day";
    renderTimeline();
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && previewAnchor) hideCalendarPreview();
  if (view !== "focus" || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
      $("dialog[open]") || event.target.closest("input, textarea, select, button, a, [contenteditable]")) return;
  if (event.code === "Space") {
    event.preventDefault();
    if (state.timer.phase !== "focus" || state.timer.status !== "overtime") toggleTimer();
  }
  if (event.key.toLowerCase() === "r") stopTimer("reset");
});

addEventListener("hashchange", route);
addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) {
    state = read();
    render();
    renderClock();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) renderClock();
});
route();
renderClock();
setInterval(renderClock, 200);
