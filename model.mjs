import { emptyTasks } from "./tasks.mjs";

export const MINUTE = 60_000;
export const ROUNDS_PER_CYCLE = 4;
export const DURATION_LIMITS = { focus: 180, short: 60, long: 90 };

export const DEFAULT_SETTINGS = {
  focus: 25,
  short: 5,
  long: 15,
  goal: 100,
  sound: true,
};

export const PHASES = {
  focus: { label: "Focus session", start: "Start focus" },
  short: { label: "Short break", start: "Start break" },
  long: { label: "Long break", start: "Start break" },
};

export function freshTimer(phase, settings) {
  const duration = settings[phase] * MINUTE;
  return { phase, status: "idle", duration, left: duration, segments: [] };
}

export function initialState() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    timer: freshTimer("focus", DEFAULT_SETTINGS),
    round: 1,
    task: "",
    draft: { id: 0, text: "" },
    records: [],
    tasks: emptyTasks(),
  };
}

function restoreRound(saved) {
  if (Number.isInteger(saved.round) && saved.round >= 1 && saved.round <= ROUNDS_PER_CYCLE) return saved.round;
  if (saved.timer.phase === "long") return 1;
  if (Number.isInteger(saved.shortBreaks)) {
    // Older states counted short breaks at zero. A break still in progress has not been counted yet.
    const pendingShortBreak = saved.timer.phase === "short" && saved.timer.status !== "overtime";
    return Math.min(ROUNDS_PER_CYCLE, Math.max(0, saved.shortBreaks) + (pendingShortBreak ? 2 : 1));
  }
  const completed = Number.isInteger(saved.rounds) ? Math.max(0, saved.rounds) : 0;
  return completed % ROUNDS_PER_CYCLE + 1;
}

export function restoreState(saved) {
  if (!saved?.settings || !Object.hasOwn(PHASES, saved.timer?.phase) || !Array.isArray(saved.records)) return initialState();
  const settings = Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) => [key, saved.settings[key] ?? fallback]));
  return {
    settings,
    timer: saved.timer,
    task: saved.task || "",
    taskId: saved.taskId,
    tasks: saved.tasks ?? emptyTasks(),
    records: saved.records,
    round: restoreRound(saved),
    draft: saved.draft ?? { id: 0, text: "" },
  };
}

export function updateSettings(state, changes, now) {
  const timer = state.timer;
  Object.assign(state.settings, changes);
  if (timer.status === "overtime") return;
  const elapsed = timer.duration - remaining(timer, now);
  const duration = state.settings[timer.phase] * MINUTE;
  if (duration === timer.duration) return;
  timer.duration = duration;
  timer.left = Math.max(0, duration - elapsed);
  if (timer.status === "running") timer.deadline = now + timer.left;
}

export function remaining(timer, now) {
  if (timer.status === "running") return Math.max(0, Math.min(timer.duration, timer.deadline - now));
  return timer.left;
}

export function startTimer(state, now) {
  const timer = state.timer;
  if (timer.status !== "idle" && timer.status !== "paused") return;
  if (timer.status === "idle") {
    timer.id = crypto.randomUUID();
    timer.startedAt = now;
    timer.task = state.task;
    if (timer.phase === "focus" && state.taskId) timer.taskId = state.taskId;
  }
  timer.status = "running";
  timer.runningAt = now;
  timer.deadline = now + timer.left;
}

export function pauseTimer(timer, time) {
  const end = Math.min(time, timer.deadline);
  if (end > timer.runningAt) timer.segments.push([timer.runningAt, end]);
  timer.left = remaining(timer, time);
  timer.status = "paused";
  delete timer.runningAt;
  delete timer.deadline;
}

function saveTimerRecord(state, kind) {
  const { timer } = state;
  if (timer.phase !== "focus" || !timer.segments.length || state.records.some(record => record.id === timer.id)) return false;
  state.records.push({
    id: timer.id,
    kind,
    task: timer.task,
    ...(timer.taskId && { taskId: timer.taskId }),
    note: state.draft.text,
    draftId: state.draft.id,
    noteEdit: state.draft.noteEdit,
    start: timer.startedAt,
    end: timer.segments.at(-1)[1],
    segments: timer.segments,
  });
  return true;
}

function clearDraft(state) {
  state.draft = { id: state.draft.id + 1, text: "" };
}

export function finishBreak(state) {
  if (state.timer.phase === "focus" || state.timer.status === "idle") return false;
  state.timer = freshTimer("focus", state.settings);
  return true;
}

export function overtimeElapsed(timer, now) {
  return timer.status === "overtime" ? Math.max(0, now - timer.overtimeAt) : 0;
}

export function finishFocus(state, now, { includeOvertime = false } = {}) {
  const { timer, settings, round } = state;
  if (timer.phase !== "focus" || timer.status === "idle") return false;
  if (includeOvertime && overtimeElapsed(timer, now) < MINUTE) return false;

  const completed = remaining(timer, now) === 0;
  if (timer.status === "running") pauseTimer(timer, now);
  if (includeOvertime) {
    const last = timer.segments.at(-1);
    if (last?.[1] === timer.overtimeAt) last[1] = now;
    else timer.segments.push([timer.overtimeAt, now]);
  }
  saveTimerRecord(state, completed ? "complete" : "partial");
  clearDraft(state);
  state.round = round % ROUNDS_PER_CYCLE + 1;
  state.timer = freshTimer(round === ROUNDS_PER_CYCLE ? "long" : "short", settings);
  return true;
}

export function settleTimer(state, now) {
  const { timer, settings } = state;
  if (timer.status === "idle" || timer.status === "overtime" || remaining(timer, now) > 0) return null;
  const expiredAt = timer.status === "running" ? timer.deadline : now;
  if (timer.status === "running") pauseTimer(timer, expiredAt);

  timer.status = "overtime";
  timer.overtimeAt = expiredAt;
  const message = timer.phase === "focus" ? "Focus time is up." : "Break time is up.";
  return { message, sound: settings.sound };
}

export function dayStart(date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

export function addDays(date, count) {
  const result = new Date(date);
  result.setDate(result.getDate() + count);
  return result;
}

export function periodFor(date, range) {
  const day = dayStart(date);
  if (range === "day") return [day, addDays(day, 1)];
  if (range === "week") {
    const first = addDays(day, -((day.getDay() + 6) % 7));
    return [first, addDays(first, 7)];
  }
  return [new Date(day.getFullYear(), day.getMonth(), 1), new Date(day.getFullYear(), day.getMonth() + 1, 1)];
}

export function windowedSegments(record, start, end) {
  return record.segments
    .map(([from, to]) => [Math.max(from, start), Math.min(to, end)])
    .filter(([from, to]) => to > from);
}

export function durationOf(segments) {
  return segments.reduce((total, [start, end]) => total + end - start, 0);
}

export function recordsIn(records, start, end) {
  return records.flatMap(record => {
    const segments = windowedSegments(record, +start, +end);
    if (!segments.length) return [];
    return [{ record, segments, duration: durationOf(segments) }];
  }).sort((first, second) => second.segments[0][0] - first.segments[0][0]);
}
