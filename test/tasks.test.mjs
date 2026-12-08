import assert from "node:assert/strict";
import test from "node:test";
import { applyAction } from "../account-state.mjs";
import { initialState, restoreState } from "../model.mjs";
import { indexTasks, isInCompletedView, matchesTaskDate, nextTaskDate, taskTree } from "../tasks.mjs";

const now = Date.parse("2026-01-31T12:00:00Z");
const perform = (state, action, at = now) => applyAction(state, action, at);

function saveTask(state, id, fields = {}, revision = null) {
  const item = {
    id, title: id, notes: "", listId: "", sectionId: "", parentId: "", tags: [], priority: "none",
    date: "", time: "", endDate: "", endTime: "", repeat: null, reminders: [], ...fields,
  };
  return perform(state, { type: "save-task", item, revision });
}

function collect(state, kind, id, fields = {}) {
  perform(state, { type: "save-task-collection", kind, revision: null, item: { id, name: id, ...fields } });
}

function setCompleted(state, id, revision, completed = true) {
  perform(state, { type: "complete-task", id, revision, completed });
}

test("adding tasks to an existing account preserves the timer, notes, and history", () => {
  const { tasks, ...legacy } = initialState();
  legacy.draft.text = "A work in progress";
  legacy.records.push({ id: "old", task: "Legacy label" });
  assert.deepEqual(restoreState(legacy).tasks, tasks);

  const before = structuredClone(legacy);
  saveTask(legacy, "managed");
  const { tasks: workspace, ...unchanged } = legacy;
  assert.equal(workspace.items[0].title, "managed");
  assert.deepEqual(unchanged, before);
});

test("repeating tasks preserve their monthly anchor, duration, and nested task tree", () => {
  const state = initialState();
  saveTask(state, "monthly", {
    date: "2026-01-31", time: "09:00", endDate: "2026-02-02", endTime: "10:00",
    repeat: { unit: "month", interval: 1 }, reminders: [60, 0, 60, 10, 5, 1, 120],
    tags: ["Work", "work", "#Important"],
  });
  saveTask(state, "child", { parentId: "monthly", date: "2026-02-01" });
  saveTask(state, "grandchild", { parentId: "child" });
  setCompleted(state, "child", 1);
  setCompleted(state, "monthly", 1);

  const first = state.tasks.items[0];
  const next = state.tasks.items.find(item => item.id === first.nextId);
  const child = state.tasks.items.find(item => item.parentId === next.id);
  const grandchild = state.tasks.items.find(item => item.parentId === child.id);
  assert.equal(next.date, "2026-02-28");
  assert.equal(next.endDate, "2026-03-02");
  assert.deepEqual(next.reminders, [0, 1, 5, 10, 60, 120]);
  assert.deepEqual(next.tags, ["Work", "Important"]);
  assert.equal(child.date, "2026-03-01");
  assert.equal(child.completedAt, null);
  assert.equal(grandchild.title, "grandchild");

  assert.throws(() => setCompleted(state, first.id, 1), { status: 409 });
  setCompleted(state, first.id, 2, false);
  setCompleted(state, first.id, 3);
  assert.equal(state.tasks.items.length, 6);
  setCompleted(state, next.id, 1);
  assert.equal(state.tasks.items.find(item => item.id === next.nextId).date, "2026-03-31");
  assert.equal(nextTaskDate("2028-02-29", { unit: "year", interval: 1, anchor: 29 }), "2029-02-28");
});

test("deleting collections keeps their tasks and rejects stale task edits", () => {
  const state = initialState();
  collect(state, "folder", "folder");
  collect(state, "list", "list", { folderId: "folder" });
  collect(state, "section", "section", { listId: "list" });
  saveTask(state, "parent", { listId: "list", sectionId: "section" });
  saveTask(state, "child", { parentId: "parent" });
  assert.throws(() => saveTask(state, "parent", { parentId: "child" }, 1), { status: 400 });

  perform(state, { type: "delete-task-collection", kind: "folder", id: "folder", revision: 1 });
  assert.equal(state.tasks.lists[0].folderId, "");
  perform(state, { type: "delete-task-collection", kind: "list", id: "list", revision: 2 });
  assert.equal(state.tasks.sections.length, 0);
  assert.equal(state.tasks.items[0].listId, "");
  assert.equal(state.tasks.items[0].sectionId, "");
  assert.equal(state.tasks.items[1].parentId, "parent");
  assert.throws(() => saveTask(state, "parent", { title: "stale" }, 1), { status: 409 });
});

test("focus records preserve managed task identity after a rename", () => {
  const state = initialState();
  saveTask(state, "managed", { title: "Before" });
  perform(state, { type: "focus-task", id: "managed", revision: 1 });
  perform(state, { type: "start", phase: "focus", timerId: null });
  perform(state, { type: "task", task: "Before" }, now + 500);
  saveTask(state, "managed", { title: "After" }, 1);
  perform(state, { type: "end-focus", phase: "focus", timerId: state.timer.id }, now + 3000);
  const [record] = state.records;
  assert.equal(record.taskId, "managed");
  assert.equal(record.task, "Before");
  assert.equal(state.task, "After");
  perform(state, { type: "save-record", record, edit: true }, now + 3000);
  assert.equal(state.records[0].taskId, "managed");
});

test("collection and task counts exceed subscription-tier quotas", () => {
  const state = initialState();
  for (let i = 0; i < 305; i++) collect(state, "list", "list_" + i, { folderId: "" });
  for (let i = 0; i < 1010; i++) saveTask(state, "task_" + i, { listId: "list_0" });
  assert.equal(state.tasks.lists.length, 305);
  assert.equal(state.tasks.items.length, 1010);
  saveTask(state, "task_0", { title: "Duplicate create", listId: "list_0" });
  assert.equal(state.tasks.items.length, 1010);
  assert.equal(state.tasks.items[0].title, "task_0");
});

test("smart dates match any day within a scheduled task range", () => {
  const item = { date: "2026-01-30", endDate: "2026-02-03" };
  assert.equal(matchesTaskDate(item, "today", "2026-01-31"), true);
  assert.equal(matchesTaskDate(item, "tomorrow", "2026-01-31"), true);
  assert.equal(matchesTaskDate(item, "upcoming", "2026-01-31"), true);
  assert.equal(matchesTaskDate(item, "overdue", "2026-02-03"), false);
  assert.equal(matchesTaskDate(item, "overdue", "2026-02-04"), true);
});

test("the Completed view includes nested subtasks without changing their completion status", () => {
  const state = initialState();
  saveTask(state, "parent");
  saveTask(state, "unchecked", { parentId: "parent" });
  saveTask(state, "nested", { parentId: "unchecked" });
  saveTask(state, "checked", { parentId: "parent" });
  saveTask(state, "unrelated");
  setCompleted(state, "checked", 1);
  setCompleted(state, "parent", 1);
  const visible = () => taskTree(indexTasks(state.tasks.items).children).filter(isInCompletedView)
    .map(({ item, depth }) => [item.id, depth, Boolean(item.completedAt)]);

  assert.deepEqual(visible(), [
    ["parent", 0, true], ["unchecked", 1, false], ["nested", 2, false], ["checked", 1, true],
  ]);
  setCompleted(state, "parent", 2, false);
  assert.deepEqual(visible(), [["checked", 1, true]]);
});

test("moving a task between sections also moves its subtasks through the parent", () => {
  const state = initialState();
  collect(state, "list", "list", { folderId: "" });
  collect(state, "section", "plan", { listId: "list" });
  collect(state, "section", "build", { listId: "list" });
  saveTask(state, "parent", { listId: "list", sectionId: "plan" });
  saveTask(state, "subtask", { parentId: "parent", date: "2026-02-01", time: "09:00", endTime: "10:00" });
  const action = { type: "move-task", id: "parent", listId: "list", sectionId: "build", revision: 1 };

  perform(state, action);
  assert.throws(() => perform(state, action), { status: 409 });

  const [parent, child] = state.tasks.items;
  assert.equal(parent.sectionId, "build");
  assert.equal(child.parentId, parent.id);
  assert.equal(child.endDate, child.date);
});
