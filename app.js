import {
  MINUTE, ROUNDS_PER_CYCLE, DURATION_LIMITS, PHASES,
  initialState, restoreState, remaining, overtimeElapsed, dayStart, addDays,
  periodFor, durationOf, recordsIn,
} from "./model.mjs";
import { calendarMarkup, clockText, clockTime, parseClock, timeOnDate, dateKey, pad, safe, shortDate, timeRange } from "./calendar.mjs";
import { indexTasks, taskTree } from "./tasks.mjs";
import { createTaskWorkspace } from "./task-workspace.mjs";
import MarkdownIt from "./vendor/markdown-it.mjs";

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

const icons = {
  logo: '<circle cx="12" cy="12" r="7.5"/><path d="M12 7.9v4.5l2.9 1.7M9.5 2.5h5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M9 2h6m-3 8v3l2 1m4.2-7.2L20 5"/>',
  tasks: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 2.5 2.5L16 9"/>',
  inbox: '<path d="M4 13l3-7h10l3 7v5H4zm0 0h5l1 2h4l1-2h5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  filter: '<path d="M4 6h16M7 12h10m-7 6h4"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  flag: '<path d="M5 21V4m0 1c6-4 8 4 14 0v9c-6 4-8-4-14 0"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0v4l2 3H4l2-3zm4 10a2 2 0 0 0 4 0"/>',
  branch: '<path d="M7 5v9a3 3 0 0 0 3 3h7m-3-3 3 3-3 3"/>',
  repeat: '<path d="M18 4l3 3-3 3m3-3H7a4 4 0 0 0-4 4m3 9-3-3 3-3m-3 3h14a4 4 0 0 0 4-4"/>',
  chart: '<path d="M4 4v16h16M8 15v-3m5 3V8m5 7V5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-.5 2.1-1.8 1-2-.6-1.8 3.1 1.5 1.5v2.8L3 14.5l1.8 3.1 2-.6 1.8 1 .5 2.1h3.7l.5-2.1 1.8-1 2 .6 1.8-3.1-1.5-1.6v-2.8l1.5-1.5-1.8-3.1-2 .6-1.8-1-.5-2.1Z" transform="translate(1 0)"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-11 4h1m4 0h1"/>',
  activity: '<path d="M2 12h4l3-6 4 12 3-6h6"/>',
  play: '<path d="M8 5.5v13l10-6.5Z" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  "sound-on": '<path d="M4 10v4h4l5 4V6l-5 4H4Zm12-1a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  "sound-off": '<path d="M4 10v4h4l5 4V6l-5 4H4Zm12 0 4 4m0-4-4 4"/>',
  logout: '<path d="M10 5H5v14h5m-1-7h10m-4-4 4 4-4 4"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  skip: '<path d="M5 5.5v13l10-6.5ZM19 6v12"/>',
  pause: '<path d="M9 6v12m6-12v12" stroke-width="2.75"/>',
  tag: '<path d="m3.5 12 8.7 8.4 8.3-8.3-8.7-8.4H3.5v8.3Z"/><circle cx="8" cy="8" r=".8"/>',
  note: '<path d="M7 3.5h7l4 4V20H6V3.5Zm7 0v4.2h4M9 12h6m-6 3.5h6"/>',
  history: '<path d="M3.5 11.5a8.5 8.5 0 1 1 2.1 6.1M3.5 5.4v6.1h6m2.5-4v4.7l3 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-2-13-4 16"/>',
  "arrow-up-right": '<path d="M7 17 17 7M7 7h10v10"/>',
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
markdown.core.ruler.before("inline", "task_checklist", state => {
  if (!state.env.taskChecklist) return;

  let offset = 0;
  const lines = state.src.split("\n").map(line => {
    const text = line.trimEnd();
    const source = { end: offset + text.length, text };
    offset += line.length + 1;
    return source;
  });
  state.tokens = state.tokens.flatMap((token, index, tokens) => {
    const item = tokens[index - 2];
    if (token.type !== "inline" || tokens[index - 1]?.type !== "paragraph_open" || item?.type !== "list_item_open") return [token];
    const marker = /^\[([ xX])\](?:[ \t]+|(?=\n|$))/.exec(token.content);
    if (!marker) return [token];

    // The inline token omits list markers, indentation, and blockquote prefixes.
    const line = lines[token.map[0]];
    const firstLine = token.content.split("\n", 1)[0].trimEnd();
    if (!line.text.endsWith(firstLine)) return [token];
    const checkbox = new state.Token("task_checkbox", "", 0);
    checkbox.meta = { offset: line.end - firstLine.length + 1, checked: marker[1] !== " " };
    item.attrJoin("class", "task-checklist-item");
    item.attrSet("role", "listitem");
    token.content = token.content.slice(marker[0].length);
    return [checkbox, token];
  });
});
markdown.renderer.rules.task_checkbox = (tokens, index, options, env, renderer) => {
  const { offset, checked } = tokens[index].meta;
  const label = renderer.renderInlineAsText(tokens[index + 1].children, options, env).trim() || "Checklist item";
  return `<input type="checkbox" data-task-checklist-offset="${offset}" aria-label="${safe(label)}"${checked ? " checked" : ""}> `;
};
const mobileLayout = matchMedia("(max-width: 640px)");
const accountChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("pomo-grid-account") : null;
const noteWriter = randomId();
const noTask = "No task";
const recordType = { complete: "Pomodoro", partial: "Ended early", manual: "Manual session" };
const headlineDate = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" });
const monthDate = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" });
const recordDateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

let state = initialState();
let session = null;
let registering = false;
let checkingSession = false;
let pendingDraft;
let noteRevision = 0;
let noteSaveTimer;
let noteSaveFailed = false;
let nextDeadlineAttempt = 0;
let confirmation;
let view = "focus";
let range = "day";
let viewDate = dayStart(Date.now());
let dayKey = dateKey(viewDate);
let taskFilter = "";
let currentRecord = null;
let recordFormId;
let audio;
let toastTimeout;
let checkingDeadline = false;
let noteMode = "write";
let shownDraft;
let previewAnchor;
let previewTimeout;

async function request(path, body, username, { keepalive = false } = {}) {
  const method = body === undefined ? "GET" : "POST";
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (username) headers["X-Pomo-User"] = username;
  let response;
  let payload;
  try {
    response = await fetch(path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin", cache: "no-store", keepalive,
      signal: keepalive ? undefined : AbortSignal.timeout(10_000),
    });
    payload = await response.json();
  } catch {
    throw new Error("Couldn’t reach the Pomo Grid server.");
  }
  if (!response.ok) {
    const error = new Error(payload.error || "The server couldn’t complete that request.");
    error.status = response.status;
    throw error;
  }
  return payload;
}

function applyPacket(packet) {
  if (packet.version < session.version) return;
  session.clockOffset = packet.now - Date.now();
  if (packet.version === session.version) return;
  session.version = packet.version;
  state = restoreState(packet.state);
  render();
  taskWorkspace.onAccountUpdate();
}

function openAccount(packet) {
  session = { username: packet.username, version: -1, clockOffset: 0, queue: Promise.resolve() };
  $("#auth-form").reset();
  if ($("#auth-dialog").open) $("#auth-dialog").close();
  $("#account-status").hidden = true;
  $("#account-name").textContent = packet.username;
  $("#app-shell").hidden = false;
  applyPacket(packet);
  route();
  renderClock();
}

function setAuthMode(register) {
  registering = register;
  const form = $("#auth-form");
  form.elements.password.value = "";
  form.elements.password.minLength = register ? 8 : 1;
  form.elements.password.autocomplete = register ? "new-password" : "current-password";
  $("#auth-heading").textContent = register ? "Create a Pomo Grid account" : "Sign in to Pomo Grid";
  $("#auth-submit").textContent = register ? "Create account" : "Sign in";
  $("#auth-switch").textContent = register ? "Back to sign in" : "Create an account";
  $("#auth-hint").hidden = !register;
  $("#auth-error").hidden = true;
}

function lockAccount() {
  session = null;
  state = initialState();
  pendingDraft = null;
  noteSaveFailed = false;
  shownDraft = undefined;
  currentRecord = null;
  confirmation = null;
  checkingDeadline = false;
  nextDeadlineAttempt = 0;
  clearTimeout(noteSaveTimer);
  clearTimeout(toastTimeout);
  $("#toast").hidden = true;
  $("#app-shell").hidden = true;
  $("#account-status").hidden = true;
  $("#account-name").textContent = "";
  document.title = "Pomo Grid";
  hideCalendarPreview();
  for (const element of $$("#daily-activity, #period-activity, #recent-records, #task-breakdown, #calendar-preview-note, #session-note-preview, #task-suggestions, #task-filter, #record-note-preview")) {
    element.replaceChildren();
  }
  for (const element of $$("#record-date-label, #record-summary, #task-text, #confirm-text")) {
    element.textContent = "";
  }
  $("#session-note").value = "";
  $("#task-form").reset();
  $("#managed-focus-task").replaceChildren();
  taskWorkspace.reset();
  $("#record-form").reset();
  for (const dialog of $$("dialog[open]:not(#auth-dialog)")) dialog.close();
  $("#auth-form").reset();
  setAuthMode(false);
  if (!$("#auth-dialog").open) $("#auth-dialog").showModal();
}

async function checkSession() {
  if (checkingSession || (!session && $("#auth-dialog").open)) return;
  checkingSession = true;
  const context = session;
  try {
    const packet = await request("/api/session", undefined, context?.username);
    if (context !== session) return;
    if (context) {
      applyPacket(packet);
      if (pendingDraft && noteSaveFailed) flushDraft();
    } else openAccount(packet);
  } catch (error) {
    if (context !== session) return;
    if (error.status === 401) lockAccount();
    else if (!context) {
      $("#account-message").textContent = error.message;
      $("#retry-session").hidden = false;
    }
  } finally {
    checkingSession = false;
  }
}

function runForAccount(operation, onError = undefined) {
  const context = session;
  if (!context) return Promise.resolve(null);
  const result = context.queue.then(async () => {
    if (session !== context) return null;
    try {
      return await operation(context);
    } catch (error) {
      if (session !== context) return null;
      if (error.status === 401) lockAccount();
      else {
        if (pendingDraft) {
          noteSaveFailed = true;
          renderNoteStatus();
        }
        if (onError) onError(error);
        else announce(error.message);
      }
      return null;
    }
  });
  context.queue = result;
  return result;
}

function update(action, { onError, quiet = false } = {}) {
  return runForAccount(async context => {
    const draft = pendingDraft;
    if (action.type === "draft" && !draft) return true;
    const previousVersion = context.version;
    const packet = await request("/api/actions", { ...action, ...(draft && { draft }) }, context.username,
      { keepalive: action.type === "draft" });
    if (session !== context) return null;
    if (pendingDraft === draft && packet.draftSaved) pendingDraft = null;
    noteSaveFailed = !packet.draftSaved;
    applyPacket(packet);
    if (draft && packet.version === previousVersion && view === "focus") renderNotes();
    else renderNoteStatus();
    if (packet.message && !quiet) announce(packet.message);
    if (packet.sound) chime();
    if (packet.version > previousVersion) accountChannel?.postMessage("state");
    return action.type === "draft" && !packet.draftSaved ? null : packet;
  }, onError);
}

function flushDraft() {
  clearTimeout(noteSaveTimer);
  if (!pendingDraft) return Promise.resolve(true);
  return update({ type: "draft" });
}

function saveDraftBeforeLeaving() {
  if (!session || !pendingDraft || noteSaveFailed) return;
  clearTimeout(noteSaveTimer);
  request("/api/actions", { type: "draft", draft: pendingDraft }, session.username, { keepalive: true }).catch(() => {});
}

function renderNoteStatus() {
  const hint = $("#note-save-status");
  const label = pendingDraft
    ? noteSaveFailed ? "This note is unsaved. Copy it before reloading." : "Saving note…"
    : "Saved with your Pomodoro";
  if (hint.textContent !== label) hint.textContent = label;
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

function roundLabel() {
  const { round, timer } = state;
  const label = `Round ${round} of ${ROUNDS_PER_CYCLE}`;
  return timer.phase === "focus" ? label : `Next · ${label}`;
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
  const label = focus ? `${roundLabel()} · ${allowOvertime ? "Overtime" : "Time’s up"}` : roundLabel();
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

function timerNow() {
  return Date.now() + (session?.clockOffset ?? 0);
}

function renderTimer() {
  const { timer } = state;
  const now = timerNow();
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
    $("#timer-round").textContent = timer.status === "paused" ? `${roundLabel()} · Paused` : roundLabel();
  }

  const running = timer.status === "running";
  const paused = timer.status === "paused";
  const focus = timer.phase === "focus";
  const action = overtime ? (focus ? "Focus complete" : "Break complete") :
    running ? "Pause" : paused ? "Resume" : PHASES[timer.phase].start;
  const primary = $("#start-timer");
  if (primary.lastElementChild.textContent !== action) {
    primary.innerHTML = `${icon(overtime ? "check" : running ? "pause" : "play")}<span>${action}</span>`;
  }
  primary.title = overtime && focus ? "Save the original focus time" : "";

  const early = $("#early-timer");
  early.hidden = !running && !paused;
  const earlyLabel = focus ? "End focus" : "Skip break";
  if (early.title !== earlyLabel) {
    early.title = earlyLabel;
    early.setAttribute("aria-label", earlyLabel);
    early.innerHTML = icon(focus ? "stop" : "skip");
  }

  $("#timer-card").dataset.phase = timer.phase;
  $("#timer-phase").textContent = PHASES[timer.phase].label.toUpperCase();
  const task = focus && timer.status !== "idle" ? timer.task : state.task;
  $("#task-text").textContent = task || "Set a focus task";
  $("#choose-task").title = task || "Set a focus task";
}

function renderClock() {
  if (!session) return;
  const localNow = Date.now();
  const now = timerNow();
  const key = dateKey(new Date(localNow));
  if (key !== dayKey) {
    if (dateKey(viewDate) === dayKey) viewDate = dayStart(localNow);
    dayKey = key;
    render();
  }
  if (state.timer.status === "running" && state.timer.deadline <= now && !checkingDeadline && now >= nextDeadlineAttempt) {
    checkingDeadline = true;
    update({ type: "sync" }).then(result => {
      if (!result) nextDeadlineAttempt = timerNow() + 4000;
    }).finally(() => { checkingDeadline = false; });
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
  $("#today-goal-progress span").style.width = `${percent}%`;
  $("#today-goal-current").textContent = `${Math.floor(total / MINUTE)} / ${goal} min`;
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

function renderMarkdown(container, value, empty, { taskChecklist = false } = {}) {
  if (value?.trim()) container.innerHTML = markdown.render(value, { taskChecklist });
  else container.textContent = empty;
}

function renderNotes() {
  const draft = pendingDraft ?? state.draft;
  if (shownDraft !== draft.id) {
    shownDraft = draft.id;
    noteMode = "write";
  }
  const editor = $("#session-note");
  const preview = $("#session-note-preview");
  editor.hidden = noteMode !== "write";
  preview.hidden = noteMode !== "preview";
  if (editor.value !== draft.text) editor.value = draft.text;
  if (!preview.hidden) renderMarkdown(preview, draft.text, "No notes yet.");
  renderNoteStatus();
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
  const compact = mobileLayout.matches;
  const selectedDate = compact && calendarRange !== "day" ? viewDate : start;
  const key = `${calendarRange}:${dateKey(start)}:${compact}:${dateKey(selectedDate)}`;
  const previous = activity.dataset.periodKey === key && scroll ? { top: scroll.scrollTop, left: scroll.scrollLeft } : null;
  activity.dataset.periodKey = key;
  if (previewAnchor && activity.contains(previewAnchor)) hideCalendarPreview();
  activity.innerHTML = calendarMarkup(records, start, end, calendarRange, dayKey, { defaultHour, compact, selectedDate });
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
  const choices = document.createDocumentFragment();
  for (const [key, label] of options) choices.append(new Option(label, key));
  select.replaceChildren(choices);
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
  if (view === "tasks") taskWorkspace.render();
  const suggestions = document.createDocumentFragment();
  for (const task of knownTasks()) suggestions.append(new Option(task));
  $("#task-suggestions").replaceChildren(suggestions);
}

function route() {
  if (!session) return;
  const requested = location.hash.slice(1);
  const next = ["timeline", "tasks"].includes(requested) ? requested : "focus";
  if (view !== next) {
    if (view === "tasks") taskWorkspace.flushEdits();
    hideCalendarPreview();
    window.scrollTo(0, 0);
  }
  view = next;
  $$("main > section.page").forEach(page => { page.hidden = page.id !== `${view}-page`; });
  $$(".navigation a").forEach(link => {
    if (link.dataset.page === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  render();
}

function timerAction(type, timer = state.timer) {
  return update({ type, timerId: timer.id ?? null, phase: timer.phase });
}

function activateTimer() {
  const { phase, status } = state.timer;
  if (status === "idle" || status === "paused") unlockSound();
  if (status === "overtime") timerAction(phase === "focus" ? "focus-complete" : "break-complete");
  else timerAction({ idle: "start", running: "pause", paused: "resume" }[status]);
}

function confirmAction(title, description, label, action) {
  confirmation = action;
  $("#confirm-title").textContent = title;
  $("#confirm-text").textContent = description;
  $("#confirm-accept").textContent = label;
  $("#confirm-dialog").showModal();
}

function confirmEarlyFinish() {
  const timer = state.timer;
  if (timer.status !== "running" && timer.status !== "paused") return;
  if (timer.phase === "focus") {
    confirmAction("End focus early?", "Your elapsed focus time and notes will be saved, and the next break will be ready.",
      "End focus", () => timerAction("end-focus", timer));
  } else {
    confirmAction("Skip this break?", "The next focus timer will be ready to start.",
      "Skip break", () => timerAction("skip-break", timer));
  }
}

function renderRecordNote(value) {
  $("#record-note-details").hidden = !value.trim();
  renderMarkdown($("#record-note-preview"), value, "");
}

function updateRecordTimeHint() {
  const { start, end } = $("#record-form").elements;
  const from = parseClock(start.value);
  const to = parseClock(end.value);
  const nextDay = !currentRecord && from !== null && to !== null && to < from;
  $("#record-time-hint").textContent = nextDay ? "End time is on the next day." : "Use 24-hour time. Enter 09:30 or 0930.";
}

function openRecord(record = null) {
  const dialog = $("#record-dialog");
  const { task, date, start, end, note } = $("#record-form").elements;
  currentRecord = record;
  recordFormId = record?.id ?? randomId();
  const recent = Math.floor(Date.now() / MINUTE) * MINUTE;
  const reference = dateKey(viewDate) < dayKey && view === "timeline" ? new Date(viewDate).setHours(12, 0, 0, 0) : recent;
  const from = record?.start ?? reference - state.settings.focus * MINUTE;
  const to = record?.end ?? reference;
  task.value = record?.task || "";
  date.disabled = Boolean(record);
  $("#record-date-field").hidden = Boolean(record);
  date.max = dayKey;
  date.value = dateKey(new Date(from));
  start.value = clockTime(from);
  end.value = clockTime(to);
  updateRecordTimeHint();
  note.value = record?.note || "";
  $("#record-note-details").open = Boolean(record?.note?.trim());
  renderRecordNote(note.value);
  $("#record-title").textContent = record ? "Edit session" : "Add session";
  $("#delete-record").hidden = !record;
  $("#record-error").hidden = true;
  $("#record-meta").hidden = !record;
  if (record) {
    $("#record-date-label").textContent = recordDateFormat.formatRange(from, to);
    $("#record-summary").textContent = `${recordType[record.kind]} · ${durationText(durationOf(record.segments))} of active focus · ${record.segments.length} focus ${record.segments.length === 1 ? "block" : "blocks"}`;
  }
  dialog.showModal();
}

function recordTime(timestamp, clock) {
  // Minute-only edits to other fields should keep the original timestamp's seconds and offset.
  return parseClock(clockTime(timestamp)) === clock ? timestamp : timeOnDate(timestamp, clock);
}

async function saveRecord(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const { task, date, start, end, note } = form.elements;
  const original = currentRecord;
  const startClock = parseClock(start.value);
  const endClock = parseClock(end.value);
  const error = $("#record-error");
  if (startClock === null || endClock === null) {
    error.textContent = "Use a 24-hour time between 00:00 and 23:59.";
    error.hidden = false;
    (startClock === null ? start : end).focus();
    return;
  }

  const day = new Date(`${date.value}T00:00:00`);
  const endDay = endClock < startClock ? addDays(day, 1) : day;
  const from = original ? recordTime(original.start, startClock) : timeOnDate(day, startClock);
  const to = original ? recordTime(original.end, endClock) : timeOnDate(endDay, endClock);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    error.textContent = "Choose a valid local time for the session date.";
  } else if (to <= from) {
    error.textContent = "The end time must be after the start time.";
  } else if (to > Date.now()) {
    error.textContent = "A session can’t end in the future.";
  } else {
    error.textContent = "";
  }
  error.hidden = !error.textContent;
  if (!error.hidden) return;

  const record = { id: recordFormId, task: task.value.trim(), note: note.value, start: from, end: to };
  const submit = form.querySelector("button[type=submit]");
  submit.disabled = true;
  const saved = await update({ type: "save-record", record, edit: Boolean(original) });
  submit.disabled = false;
  const dialog = $("#record-dialog");
  if (!saved || recordFormId !== record.id || !dialog.open) return;

  dialog.close();
  if (view === "timeline" && !original) {
    viewDate = dayStart(from);
    taskFilter = "";
    renderTimeline();
  }
}

function movePeriod(delta) {
  if (range === "month") viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + delta, 1);
  else viewDate = addDays(viewDate, delta * (range === "week" ? 7 : 1));
  renderTimeline();
}

function openSettingsDialog(dialog) {
  for (const input of dialog.querySelectorAll("input[name]")) input.value = state.settings[input.name];
  dialog.showModal();
}

function bindSettings(form, message) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const inputs = [...form.querySelectorAll("input[name]")];
    const changes = Object.fromEntries(inputs.map(input => [input.name, input.valueAsNumber]));
    if (await update({ type: "settings", changes })) {
      form.closest("dialog").close();
      announce(message);
    }
  });
}

for (const input of $$("#duration-form input[name]")) input.max = DURATION_LIMITS[input.name];

$$("[data-icon]").forEach(element => {
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = buttonIcon(element.dataset.icon);
});
$("#start-timer").addEventListener("click", activateTimer);
$("#early-timer").addEventListener("click", confirmEarlyFinish);
$("#overtime-timer").addEventListener("click", async () => {
  if (await timerAction("include-overtime") && state.timer.phase !== "focus" && view === "focus") $("#start-timer").focus();
});
$("#edit-durations").addEventListener("click", () => openSettingsDialog($("#duration-dialog")));
$("#toggle-sound").addEventListener("click", () => {
  const enabled = !state.settings.sound;
  unlockSound(enabled);
  update({ type: "settings", changes: { sound: enabled } });
});

$("[data-edit-goal]").addEventListener("click", () => openSettingsDialog($("#goal-dialog")));
$("#open-daily-timeline").addEventListener("click", () => {
  viewDate = dayStart(Date.now());
  range = "day";
  taskFilter = "";
});

$("#session-note").addEventListener("input", event => {
  pendingDraft = { id: state.draft.id, text: event.currentTarget.value, writer: noteWriter, sequence: ++noteRevision };
  noteSaveFailed = false;
  renderNoteStatus();
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(flushDraft, 250);
});
$("#session-note").addEventListener("blur", flushDraft);
$$("[data-note-mode]").forEach(button => button.addEventListener("click", () => {
  noteMode = button.dataset.noteMode;
  renderNotes();
}));

$("#choose-task").addEventListener("click", () => {
  const { task, timer } = state;
  const picker = $("#managed-focus-task");
  const inProgress = timer.phase === "focus" && timer.status !== "idle";
  picker.replaceChildren(new Option("Choose a task…", ""));
  if (!inProgress) {
    for (const { item, blocked } of taskTree(indexTasks(state.tasks.items).children)) {
      if (!item.completedAt && !blocked) picker.append(new Option(item.title, item.id));
    }
    if (state.taskId) picker.value = state.taskId;
  }
  $("#managed-focus-task-field").hidden = inProgress || picker.options.length <= 1;
  $("#task-form").elements.task.value = inProgress ? timer.task : task;
  $("#task-dialog").showModal();
});
$("#task-form").addEventListener("submit", async event => {
  event.preventDefault();
  const name = event.currentTarget.elements.task.value.trim();
  const id = $("#managed-focus-task").value;
  const item = id && state.tasks.items.find(task => task.id === id);
  const action = item ? { type: "focus-task", id, revision: item.revision } : { type: "task", task: name };
  if (await update(action)) $("#task-dialog").close();
});
$("#managed-focus-task").addEventListener("change", event => {
  const title = state.tasks.items.find(task => task.id === event.target.value)?.title;
  if (title) $("#task-form").elements.task.value = title;
});
$("#task-form").elements.task.addEventListener("input", () => { $("#managed-focus-task").value = ""; });

$("#record-form").addEventListener("submit", saveRecord);
$("#record-form").elements.note.addEventListener("input", event => renderRecordNote(event.currentTarget.value));
for (const input of $$("#record-form .clock-input")) {
  input.addEventListener("focus", () => input.select());
  input.addEventListener("blur", () => {
    const clock = parseClock(input.value);
    if (clock !== null) input.value = clockText(clock);
  });
  input.addEventListener("input", () => {
    $("#record-error").hidden = true;
    updateRecordTimeHint();
  });
}
$("#delete-record").addEventListener("click", () => {
  const id = currentRecord.id;
  confirmAction("Delete this session?", "It will be removed from your timeline and focus totals.", "Delete session", async () => {
    if (await update({ type: "delete-record", id })) $("#record-dialog").close();
  });
});
$("#confirm-accept").addEventListener("click", () => {
  const action = confirmation;
  confirmation = null;
  $("#confirm-dialog").close();
  action?.();
});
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
  const compactDate = event.target.closest("[data-calendar-select]");
  if (compactDate && compactDate.dataset.calendarSelect !== dateKey(viewDate)) {
    const selected = compactDate.dataset.calendarSelect;
    viewDate = new Date(`${selected}T00:00:00`);
    renderTimeline();
    $(`[data-calendar-select="${selected}"]`)?.focus({ preventScroll: true });
    return;
  }
  const day = event.target.closest("[data-calendar-day]");
  if (day && range !== "day") {
    viewDate = new Date(`${day.dataset.calendarDay}T00:00:00`);
    range = "day";
    renderTimeline();
  }
});
addEventListener("hashchange", route);
mobileLayout.addEventListener("change", () => { if (session) render(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveDraftBeforeLeaving();
  else if (session) {
    checkSession();
    renderClock();
  }
});
addEventListener("pagehide", saveDraftBeforeLeaving);
accountChannel?.addEventListener("message", () => {
  if (session) checkSession();
});
setInterval(() => { if (session && !document.hidden) checkSession(); }, 15_000);
setInterval(renderClock, 200);

$("#auth-dialog").addEventListener("cancel", event => event.preventDefault());
$("#auth-switch").addEventListener("click", () => {
  setAuthMode(!registering);
  const { username, password } = $("#auth-form").elements;
  (username.value ? password : username).focus();
});
$("#auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $("#auth-submit");
  const switchMode = $("#auth-switch");
  const output = $("#auth-error");
  const { username, password } = form.elements;
  output.hidden = true;
  submit.disabled = true;
  switchMode.disabled = true;
  try {
    const packet = await request(registering ? "/api/register" : "/api/login", { username: username.value, password: password.value });
    openAccount(packet);
    accountChannel?.postMessage("session");
  } catch (error) {
    output.textContent = error.message;
    output.hidden = false;
    password.select();
  } finally {
    submit.disabled = false;
    switchMode.disabled = false;
  }
});
$("#retry-session").addEventListener("click", checkSession);

function signOut() {
  return runForAccount(async context => {
    await request("/api/logout", {}, context.username);
    if (session !== context) return;
    lockAccount();
    accountChannel?.postMessage("session");
  });
}

$("#logout").addEventListener("click", async () => {
  const button = $("#logout");
  button.disabled = true;
  try {
    const noteSaved = await flushDraft();
    const tasksSaved = await taskWorkspace.flushEdits();
    if (noteSaved && tasksSaved) {
      await signOut();
    } else if (session) {
      confirmAction("Log out with unsaved edits?", "Unsaved edits will be discarded if you log out now.",
        "Log out", signOut);
    }
  } finally {
    button.disabled = false;
  }
});

const taskWorkspace = createTaskWorkspace({
  getState: () => state, getUsername: () => session?.username,
  update, announce, icon, newId: randomId, confirmAction, renderMarkdown, durationText, refreshAccount: checkSession,
});
checkSession();
