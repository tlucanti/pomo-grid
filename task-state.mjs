import {
  dateFilters, emptyTasks, indexTasks, nextTaskDate, parseTaskDate, priorities,
  repeatUnits, shiftTaskSchedule, tagKey, taskTree,
} from "./tasks.mjs";

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const collectionKinds = { folder: "folders", list: "lists", section: "sections", filter: "filters" };
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const oneOf = (choices, value) => typeof value === "string" && Object.hasOwn(choices, value);
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;

function requireValue(condition, message = "Invalid task details.") {
  if (!condition) throw new RequestError(400, message);
}

function valueText(value) {
  requireValue(typeof value === "string", "Expected text.");
  return value.trim();
}

function name(value) {
  const result = valueText(value);
  requireValue(result, "Enter a name.");
  return result;
}

function reference(items, id, label) {
  if (id === "") return "";
  requireValue(validId(id));
  if (!items.some(item => item.id === id)) throw new RequestError(409, `This ${label} is no longer available.`);
  return id;
}

function checkRevision(item, revision) {
  if (!item || item.revision !== revision) throw new RequestError(409, "This item changed in another view. Reopen it and try again.");
}

function normalizeTags(values) {
  requireValue(Array.isArray(values));
  const tags = new Map();
  for (const value of values) {
    const label = valueText(value).replace(/^#+/, "").trim();
    requireValue(!label.includes(","), "Separate tags with commas.");
    if (label && !tags.has(tagKey(label))) tags.set(tagKey(label), label);
  }
  return [...tags.values()];
}

function taskSchedule(value, existing) {
  const { date, time, endTime, repeat, reminders } = value;
  const endDate = value.endDate === "" && endTime ? date : value.endDate;
  requireValue(date === "" || parseTaskDate(date), "Enter a valid scheduled date.");
  requireValue(time === "" || (date && typeof time === "string" && clock.test(time)), "Set a date before adding a time.");
  requireValue(endDate === "" || (date && parseTaskDate(endDate) && endDate >= date), "The end date must be on or after the scheduled date.");
  requireValue(endTime === "" || (endDate && typeof endTime === "string" && clock.test(endTime)), "Set an end date before adding an end time.");
  requireValue(!(endDate === date && time && endTime && endTime < time), "The end time cannot be before the start time.");
  requireValue(Array.isArray(reminders) && reminders.every(minutes => Number.isSafeInteger(minutes) && minutes >= 0), "Enter reminder offsets as whole minutes.");
  requireValue(!reminders.length || date, "Set a scheduled date before adding reminders.");
  let rule = null;
  if (repeat !== null) {
    requireValue(date && isObject(repeat) && oneOf(repeatUnits, repeat.unit) &&
      Number.isSafeInteger(repeat.interval) && repeat.interval > 0, "Enter a date and a positive repeat interval.");
    const anchor = date === existing?.date && repeat.unit === existing?.repeat?.unit
      ? existing.repeat.anchor : parseTaskDate(date).getUTCDate();
    rule = { unit: repeat.unit, interval: repeat.interval, anchor };
  }
  return { date, time, endDate, endTime, repeat: rule, reminders: [...new Set(reminders)].sort((a, b) => a - b) };
}

function location(workspace, value) {
  const listId = reference(workspace.lists, value.listId, "list");
  const sectionId = reference(workspace.sections, value.sectionId, "section");
  requireValue(!sectionId || workspace.sections.some(section => section.id === sectionId && section.listId === listId),
    "Choose a section from the selected list.");
  return { listId, sectionId };
}

function clearFocusSelection(state, id) {
  if (state.taskId !== id) return;
  state.task = "";
  delete state.taskId;
}

function saveTask(state, workspace, value, revision) {
  requireValue(isObject(value) && validId(value.id));
  const index = workspace.items.findIndex(item => item.id === value.id);
  const existing = workspace.items[index];
  if (revision === null && existing) return;
  if (revision !== null) checkRevision(existing, revision);

  const parentId = reference(workspace.items, value.parentId, "parent task");
  const { byId } = indexTasks(workspace.items);
  for (let parent = byId.get(parentId); parent; parent = byId.get(parent.parentId)) {
    requireValue(parent.id !== value.id, "A task can’t be moved under itself or its subtasks.");
  }
  requireValue(oneOf(priorities, value.priority));
  requireValue(typeof value.notes === "string");
  const item = {
    ...existing, id: value.id, revision: (existing?.revision ?? 0) + 1,
    title: name(value.title), notes: value.notes, parentId,
    ...(parentId ? { listId: "", sectionId: "" } : location(workspace, value)),
    priority: value.priority, tags: normalizeTags(value.tags),
    ...taskSchedule(value, existing),
    completedAt: existing?.completedAt ?? null,
  };
  if (existing) workspace.items[index] = item;
  else workspace.items.push(item);
  if (state.taskId === item.id) state.task = item.title;
  return existing ? "Task updated." : "Task added.";
}

function completeTask(state, workspace, item, completed, now) {
  if (Boolean(item.completedAt) === completed) return;
  item.completedAt = completed ? now : null;
  item.revision++;
  if (!completed) return "Task reopened.";

  const { children } = indexTasks(workspace.items);
  const subtree = taskTree(children, [item]);
  if (subtree.some(({ item }) => item.id === state.taskId)) clearFocusSelection(state, state.taskId);
  if (!item.repeat || item.nextId) return "Task completed.";
  const nextDate = nextTaskDate(item.date, item.repeat);
  if (!nextDate) return "Task completed.";
  const copies = new Map();
  const members = new Set(subtree.map(({ item }) => item.id));
  for (const { item: original } of subtree) {
    // When a subtask already rolled forward, carry its latest occurrence into the new parent.
    if (original !== item && (!copies.has(original.parentId) || members.has(original.nextId))) continue;
    const { nextId, ...source } = original;
    const schedule = shiftTaskSchedule(source, item.date, nextDate);
    const copy = {
      ...source, ...schedule, id: crypto.randomUUID(), revision: 1, completedAt: null,
      repeat: schedule.date ? source.repeat : null,
      parentId: copies.get(source.parentId) ?? source.parentId,
    };
    workspace.items.push(copy);
    copies.set(source.id, copy.id);
  }
  item.nextId = copies.get(item.id);
  return "Task completed. Next occurrence added.";
}

function saveCollection(workspace, kind, value, revision) {
  requireValue(isObject(value) && validId(value.id));
  const entries = workspace[collectionKinds[kind]];
  const index = entries.findIndex(entry => entry.id === value.id);
  const existing = entries[index];
  if (revision === null && existing) return;
  if (revision !== null) checkRevision(existing, revision);

  const entry = { id: value.id, name: name(value.name), revision: (existing?.revision ?? 0) + 1 };
  if (kind === "list") entry.folderId = reference(workspace.folders, value.folderId, "folder");
  if (kind === "section") {
    entry.listId = reference(workspace.lists, value.listId, "list");
    requireValue(entry.listId && (!existing || existing.listId === entry.listId), "Choose a list for the section.");
  }
  if (kind === "filter") {
    requireValue(oneOf(dateFilters, value.date) && ["open", "completed", "all"].includes(value.status));
    requireValue(value.priority === "" || oneOf(priorities, value.priority));
    const listId = value.listId === "*" ? "*" : reference(workspace.lists, value.listId, "list");
    Object.assign(entry, { listId, date: value.date, status: value.status, priority: value.priority,
      tag: tagKey(valueText(value.tag)), query: valueText(value.query) });
  }
  if (existing) entries[index] = entry;
  else entries.push(entry);
  return existing ? "Changes saved." : "Collection added.";
}

function deleteCollection(workspace, kind, item) {
  const key = collectionKinds[kind];
  workspace[key] = workspace[key].filter(entry => entry.id !== item.id);
  if (kind === "folder") {
    for (const list of workspace.lists) {
      if (list.folderId !== item.id) continue;
      list.folderId = "";
      list.revision++;
    }
  } else if (kind === "list") {
    workspace.sections = workspace.sections.filter(section => section.listId !== item.id);
    for (const task of workspace.items) {
      if (task.listId !== item.id) continue;
      task.listId = "";
      task.sectionId = "";
      task.revision++;
    }
    for (const filter of workspace.filters) {
      if (filter.listId !== item.id) continue;
      filter.listId = "";
      filter.revision++;
    }
  } else if (kind === "section") {
    for (const task of workspace.items) {
      if (task.sectionId !== item.id) continue;
      task.sectionId = "";
      task.revision++;
    }
  }
  return "Collection deleted.";
}

export function applyTaskAction(state, action, now) {
  const workspace = state.tasks ??= emptyTasks();
  const { type, id, revision, kind } = action;
  if (type === "save-task") return saveTask(state, workspace, action.item, revision);
  if (type === "save-task-collection" || type === "delete-task-collection") {
    requireValue(oneOf(collectionKinds, kind), "Unknown collection.");
    if (type === "save-task-collection") return saveCollection(workspace, kind, action.item, revision);
    const entry = workspace[collectionKinds[kind]].find(value => value.id === id);
    checkRevision(entry, revision);
    return deleteCollection(workspace, kind, entry);
  }
  requireValue(validId(id));
  const { byId, children } = indexTasks(workspace.items);
  const item = byId.get(id);
  checkRevision(item, revision);
  switch (type) {
    case "complete-task":
      requireValue(typeof action.completed === "boolean");
      return completeTask(state, workspace, item, action.completed, now);
    case "move-task":
      requireValue(!item.parentId, "Move the parent task to change a subtask’s section.");
      Object.assign(item, location(workspace, action));
      item.revision++;
      return "Task moved.";
    case "delete-task": {
      const removed = new Set(taskTree(children, [item]).map(({ item }) => item.id));
      workspace.items = workspace.items.filter(task => !removed.has(task.id));
      if (removed.has(state.taskId)) clearFocusSelection(state, state.taskId);
      return "Task deleted.";
    }
    case "focus-task":
      for (let ancestor = item; ancestor; ancestor = byId.get(ancestor.parentId)) {
        requireValue(!ancestor.completedAt, "Reopen the completed task before focusing on it.");
      }
      state.task = item.title;
      state.taskId = item.id;
      return state.timer.phase === "focus" && state.timer.status !== "idle"
        ? "Task selected for the next focus session." : "Task selected for focus.";
    default:
      throw new RequestError(400, "Unknown task action.");
  }
}
