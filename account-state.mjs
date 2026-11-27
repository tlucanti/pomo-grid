import {
  DURATION_LIMITS, MINUTE, PHASES, ROUNDS_PER_CYCLE, finishBreak, finishFocus,
  initialState, pauseTimer, restoreState, settleTimer, startTimer, updateSettings,
} from "./model.mjs";

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const timerActions = new Set(["start", "pause", "resume", "focus-complete", "end-focus", "include-overtime", "break-complete", "skip-break"]);
const timerStatuses = new Set(["idle", "running", "paused", "overtime"]);
const recordKinds = new Set(["complete", "partial", "manual"]);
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

function segmentsFrom(value, start, end) {
  if (!Array.isArray(value)) throw new RequestError(400, "Invalid focus segments.");
  let previous = start;
  return value.map(segment => {
    if (!Array.isArray(segment) || segment.length !== 2) throw new RequestError(400, "Invalid focus segments.");
    const [from, to] = segment;
    if (!validDate(from) || !validDate(to) || from < previous || to <= from || to > end) {
      throw new RequestError(400, "Invalid focus segments.");
    }
    previous = to;
    return [from, to];
  });
}

function recordFields(value) {
  if (!isObject(value) || !validId(value.id) || !validDate(value.start) || !validDate(value.end) || value.end <= value.start) {
    throw new RequestError(400, "Invalid session times.");
  }
  return { id: value.id, start: value.start, end: value.end, task: text(value.task, 80), note: text(value.note, 8000) };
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
  } else {
    switch (action.type) {
      case "sync":
      case "draft":
        break;
      case "settings":
        updateSettings(state, settingsChanges(action.changes), now);
        break;
      case "task":
        state.task = text(action.task, 80).trim();
        if (state.timer.phase === "focus" && state.timer.status !== "idle") state.timer.task = state.task;
        break;
      case "save-record": {
        const record = recordFields(action.record);
        if (record.end > now + MINUTE) throw new RequestError(400, "A session can’t end in the future.");
        const index = state.records.findIndex(item => item.id === record.id);
        const existing = state.records[index];
        if (action.edit && !existing) throw new RequestError(409, "This session has already been deleted.");
        if (!action.edit && existing) break;
        const unchanged = existing?.start === record.start && existing.end === record.end;
        const updated = { ...existing, ...record, kind: existing?.kind ?? "manual", segments: unchanged ? existing.segments : [[record.start, record.end]] };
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

function legacyTimer(timer) {
  if (!isObject(timer) || !Object.hasOwn(PHASES, timer.phase) || !timerStatuses.has(timer.status) ||
      !Number.isSafeInteger(timer.duration) || timer.duration < MINUTE || timer.duration > DURATION_LIMITS[timer.phase] * MINUTE ||
      !validCount(timer.left) || timer.left > timer.duration) throw new RequestError(400, "Invalid browser timer.");
  const output = { phase: timer.phase, status: timer.status, duration: timer.duration, left: timer.left, segments: [] };
  if (timer.status === "idle") return output;
  if (!validId(timer.id) || !validDate(timer.startedAt)) throw new RequestError(400, "Invalid browser timer.");
  Object.assign(output, {
    id: timer.id, startedAt: timer.startedAt, task: text(timer.task ?? "", 80),
    segments: segmentsFrom(timer.segments, timer.startedAt, dateLimit),
  });
  if (timer.status === "running") {
    if (!validDate(timer.runningAt) || !validDate(timer.deadline) || timer.deadline < timer.runningAt ||
        timer.runningAt < (output.segments.at(-1)?.[1] ?? timer.startedAt)) throw new RequestError(400, "Invalid browser timer.");
    Object.assign(output, { runningAt: timer.runningAt, deadline: timer.deadline });
  } else if (timer.status === "overtime") {
    if (!validDate(timer.overtimeAt) || timer.overtimeAt < (output.segments.at(-1)?.[1] ?? timer.startedAt)) {
      throw new RequestError(400, "Invalid browser timer.");
    }
    output.overtimeAt = timer.overtimeAt;
  }
  return output;
}

export function importBrowserState(state, source, isNew) {
  if (!isObject(source) || !isObject(source.settings) || !source.timer || !Array.isArray(source.records)) {
    throw new RequestError(400, "Couldn’t read the previous browser data.");
  }
  const legacy = restoreState(source);
  const imported = {
    settings: settingsChanges(legacy.settings),
    timer: legacyTimer(source.timer),
    round: legacy.round >= 1 && legacy.round <= ROUNDS_PER_CYCLE ? legacy.round : 1,
    task: text(legacy.task, 80),
    draft: { id: validCount(legacy.draft.id) ? legacy.draft.id : 0, text: text(legacy.draft.text, 8000) },
    records: legacy.records.map(value => {
      const record = recordFields(value);
      if (!recordKinds.has(value.kind)) throw new RequestError(400, "Invalid browser session.");
      return { ...record, kind: value.kind, segments: segmentsFrom(value.segments, record.start, record.end) };
    }),
  };
  const ids = new Set(state.records.map(record => record.id));
  const records = state.records.slice();
  for (const record of imported.records) {
    if (!ids.has(record.id)) records.push(record);
    ids.add(record.id);
  }
  if (isNew) return { ...initialState(), ...imported, records };

  const legacyActive = imported.timer.status !== "idle";
  if (legacyActive && state.timer.status !== "idle") {
    throw new RequestError(409, "Complete your account’s active timer before importing the browser timer.");
  }
  if (state.draft.text && imported.draft.text && state.draft.text !== imported.draft.text) {
    throw new RequestError(409, "Save your current draft with a focus session before importing the browser draft.");
  }
  if (legacyActive && ids.has(imported.timer.id) && records.some(record => record.id === imported.timer.id)) {
    throw new RequestError(409, "This browser timer already has a saved session in the account.");
  }
  return {
    ...state,
    records,
    timer: legacyActive ? imported.timer : state.timer,
    round: legacyActive ? imported.round : state.round,
    task: legacyActive ? imported.task : state.task || imported.task,
    draft: imported.draft.text ? { id: state.draft.id, text: imported.draft.text } : state.draft,
  };
}
