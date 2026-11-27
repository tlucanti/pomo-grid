export const MINUTE = 60_000;
export const SHORT_BREAKS_PER_CYCLE = 3;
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
    shortBreaks: 0,
    task: "",
    draft: { id: 0, text: "" },
    records: [],
  };
}

export function restoreState(saved) {
  if (!saved?.settings || !Object.hasOwn(PHASES, saved.timer?.phase) || !Array.isArray(saved.records)) return initialState();
  const settings = Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) => [key, saved.settings[key] ?? fallback]));
  // Older records and timers are kept. A short break still on the old timer has yet to be counted.
  const finishedRounds = Math.max(0, (saved.rounds ?? 0) - (saved.timer.phase === "short" ? 1 : 0));
  const legacyBreaks = saved.timer.phase === "long" ? SHORT_BREAKS_PER_CYCLE : finishedRounds % (SHORT_BREAKS_PER_CYCLE + 1);
  return {
    settings,
    timer: saved.timer,
    task: saved.task || "",
    records: saved.records,
    shortBreaks: saved.shortBreaks ?? legacyBreaks,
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

export function saveTimerRecord(state, kind) {
  const { timer } = state;
  if (timer.phase !== "focus" || !timer.segments.length || state.records.some(record => record.id === timer.id)) return false;
  state.records.push({
    id: timer.id,
    kind,
    task: timer.task,
    note: state.draft.text,
    start: timer.startedAt,
    end: timer.segments.at(-1)[1],
    segments: timer.segments,
  });
  return true;
}

export function clearDraft(state) {
  state.draft = { id: state.draft.id + 1, text: "" };
}

export function skipBreak(state, now) {
  if (state.timer.phase === "long") state.shortBreaks = 0;
  const active = state.timer.status !== "idle";
  state.timer = freshTimer("focus", state.settings);
  if (active) startTimer(state, now);
}

export function finishOvertime(state, now) {
  const { timer, settings } = state;
  if (timer.status !== "overtime") return false;
  const last = timer.segments.at(-1);
  if (now > timer.overtimeAt) {
    if (last?.[1] === timer.overtimeAt) last[1] = now;
    else timer.segments.push([timer.overtimeAt, now]);
  }
  if (!saveTimerRecord(state, "complete")) return false;
  clearDraft(state);
  const next = state.shortBreaks >= SHORT_BREAKS_PER_CYCLE ? "long" : "short";
  state.timer = freshTimer(next, settings);
  return true;
}

export function settleTimer(state, now, autoStart = true) {
  const { timer, settings } = state;
  if (timer.status === "idle" || timer.status === "overtime" || remaining(timer, now) > 0) return null;
  const expiredAt = timer.status === "running" ? timer.deadline : now;
  if (timer.status === "running") pauseTimer(timer, expiredAt);

  if (timer.phase === "focus") {
    timer.status = "overtime";
    timer.overtimeAt = expiredAt;
    return { message: "Focus time is up. Click the overtime counter when you’re done.", sound: settings.sound };
  }
  if (timer.phase === "short") state.shortBreaks += 1;
  else state.shortBreaks = 0;
  state.timer = freshTimer("focus", settings);
  if (autoStart) startTimer(state, now);
  return { message: autoStart ? "Break complete. Focus timer started." : "Break complete. Ready to focus?", sound: settings.sound };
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
