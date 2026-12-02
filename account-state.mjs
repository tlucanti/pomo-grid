import {
  DURATION_LIMITS, MINUTE, finishBreak, finishFocus, pauseTimer, settleTimer, startTimer, updateSettings,
} from "./model.mjs";

import { applyTaskAction, RequestError } from "./task-state.mjs";

const timerActions = new Set(["start", "pause", "resume", "focus-complete", "end-focus", "include-overtime", "break-complete", "skip-break"]);
const workspaceActions = new Set([
  "save-task", "delete-task", "complete-task", "move-task", "focus-task", "save-task-collection", "delete-task-collection",
]);
const dateLimit = 8_640_000_000_000_000;
const settingRanges = { ...DURATION_LIMITS, goal: 960 };
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const validDate = value => Number.isSafeInteger(value) && Math.abs(value) <= dateLimit;
const validCount = value => Number.isSafeInteger(value) && value >= 0;

function text(value, maximum) {
  if (typeof value !== "string" || value.length > maximum) throw new RequestError(400, "Text is missing or too long.");
  return value;
}

function settingsChanges(value) {
  if (!isObject(value)) throw new RequestError(400, "Invalid timer settings.");
  const changes = {};
  for (const [key, input] of Object.entries(value)) {
    if (key === "sound" && typeof input === "boolean") {
      changes.sound = input;
    } else if (Object.hasOwn(settingRanges, key) && Number.isInteger(input) && input >= 1 && input <= settingRanges[key]) {
      changes[key] = input;
    } else {
      throw new RequestError(400, "Invalid timer settings.");
    }
  }
  return changes;
}

function recordFields(value) {
  if (!isObject(value) || !validId(value.id) || !validDate(value.start) || !validDate(value.end) || value.end <= value.start) {
    throw new RequestError(400, "Invalid session times.");
  }
  return { id: value.id, start: value.start, end: value.end, task: text(value.task, Infinity), note: text(value.note, 8000) };
}

function applyDraft(state, value) {
  if (!isObject(value) || !validCount(value.id) || !validId(value.writer) || !validCount(value.sequence)) {
    throw new RequestError(400, "Invalid note.");
  }
  const content = text(value.text, 8000);
  const isCurrent = value.id === state.draft.id;
  const target = isCurrent ? state.draft : state.records.find(record => record.draftId === value.id);
  if (!target) return false;
  if (target.noteEdit?.writer === value.writer && target.noteEdit.sequence >= value.sequence) return true;
  if (isCurrent) target.text = content;
  else target.note = content;
  target.noteEdit = { writer: value.writer, sequence: value.sequence };
  return true;
}

function timerAction(state, action, now) {
  const { timer } = state;
  if (timer.phase !== action.phase || (timer.id ?? null) !== action.timerId) return;
  const focus = timer.phase === "focus";
  const counting = timer.status === "running" || timer.status === "paused";
  const elapsed = timer.status === "overtime";
  if ((action.type === "start" && timer.status === "idle") || (action.type === "resume" && timer.status === "paused")) {
    startTimer(state, now);
  } else if (action.type === "pause" && timer.status === "running") {
    pauseTimer(timer, now);
  } else if (!focus && ((action.type === "break-complete" && elapsed) || (action.type === "skip-break" && (counting || elapsed)))) {
    finishBreak(state);
  } else if (focus && ((action.type === "focus-complete" && elapsed) || (action.type === "end-focus" && (counting || elapsed)) ||
                      (action.type === "include-overtime" && elapsed))) {
    const before = state.records.length;
    const includeOvertime = action.type === "include-overtime";
    finishFocus(state, now, { includeOvertime });
    if (state.records.length > before) return includeOvertime ? "Focus session saved with overtime." : "Focus session saved.";
  }
}

export function applyAction(state, action, now) {
  if (!isObject(action)) throw new RequestError(400, "Invalid request.");
  const draftSaved = action.draft === undefined || applyDraft(state, action.draft);
  const completion = settleTimer(state, now);
  let message;
  if (timerActions.has(action.type)) {
    message = timerAction(state, action, now);
  } else if (workspaceActions.has(action.type)) {
    message = applyTaskAction(state, action, now);
  } else {
    switch (action.type) {
      case "sync":
      case "draft":
        break;
      case "settings":
        updateSettings(state, settingsChanges(action.changes), now);
        break;
      case "task": {
        const label = text(action.task, Infinity).trim();
        const activeFocus = state.timer.phase === "focus" && state.timer.status !== "idle";
        if (activeFocus && state.timer.task === label) break;
        if (state.task !== label) delete state.taskId;
        state.task = label;
        if (activeFocus) {
          state.timer.task = label;
          delete state.timer.taskId;
        }
        break;
      }
      case "save-record": {
        const record = recordFields(action.record);
        if (record.end > now + MINUTE) throw new RequestError(400, "A session can’t end in the future.");
        const index = state.records.findIndex(item => item.id === record.id);
        const existing = state.records[index];
        if (action.edit && !existing) throw new RequestError(409, "This session has already been deleted.");
        if (!action.edit && existing) break;
        const unchanged = existing?.start === record.start && existing.end === record.end;
        const updated = { ...existing, ...record, kind: existing?.kind ?? "manual", segments: unchanged ? existing.segments : [[record.start, record.end]] };
        if (existing && existing.task !== record.task) delete updated.taskId;
        if (existing && existing.note !== record.note) {
          delete updated.draftId;
          delete updated.noteEdit;
        }
        if (existing) state.records[index] = updated;
        else state.records.push(updated);
        message = "Session saved.";
        break;
      }
      case "delete-record":
        if (!validId(action.id)) throw new RequestError(400, "Invalid session.");
        state.records = state.records.filter(record => record.id !== action.id);
        message = "Session deleted.";
        break;
      default:
        throw new RequestError(400, "Unknown action.");
    }
  }
  const transition = completion ?? settleTimer(state, now);
  return { draftSaved, message: message ?? transition?.message, sound: Boolean(transition?.sound && state.settings.sound) };
}
