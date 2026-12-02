import { dateKey, safe } from "./calendar.mjs";
import { MINUTE, durationOf } from "./model.mjs";
import {
  dateFilters, indexTasks, matchesTaskDate, parseTaskDate, priorities, shiftTaskDate, tagKey, taskTree,
} from "./tasks.mjs";

const smartViews = {
  inbox: ["Inbox", "inbox"],
  today: ["Today", "calendar"],
  tomorrow: ["Tomorrow", "calendar"],
  upcoming: ["Next 7 days", "calendar"],
  all: ["All tasks", "tasks"],
  completed: ["Completed", "check"],
};
const kinds = { folder: "folders", list: "lists", section: "sections", filter: "filters" };
const priorityRanks = { high: 0, medium: 1, low: 2, none: 3 };
const dayFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const fullDayFormat = new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" });
const reminderFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const relativeDates = { today: 0, tomorrow: 1 };
const taskFieldNames = ["title", "notes", "priority", "tags", "date", "time", "endDate", "endTime", "repeat", "interval"];
const $ = selector => document.querySelector(selector);
const alpha = (first, second) => first.localeCompare(second);
const todayKey = () => dateKey(new Date());

function options(entries, value) {
  return entries.map(([id, label]) => `<option value="${safe(id)}"${id === value ? " selected" : ""}>${safe(label)}</option>`).join("");
}

function blankTask(overrides = {}) {
  return {
    title: "", notes: "", parentId: "", listId: "", sectionId: "", priority: "none", tags: [],
    date: "", time: "", endDate: "", endTime: "", repeat: null, reminders: [], ...overrides,
  };
}

function scheduleLabel(item) {
  const start = `${dayFormat.format(parseTaskDate(item.date))}${item.time ? ` · ${item.time}` : ""}`;
  if (!item.endDate) return start;
  if (item.date === item.endDate) return item.endTime ? `${start}–${item.endTime}` : start;
  return `${start} – ${dayFormat.format(parseTaskDate(item.endDate))}${item.endTime ? ` · ${item.endTime}` : ""}`;
}

function matchesSearch(item, query) {
  return !query || [item.title, item.notes, ...item.tags].some(part => part.toLowerCase().includes(query));
}

export function createTaskWorkspace({ getState, getUsername, update, announce, icon, newId, confirmAction, renderMarkdown, durationText }) {
  const page = $("#tasks-page");
  const navigation = $("#task-navigation");
  const navToggle = page.querySelector(".task-nav-toggle");
  const editor = $("#managed-task-panel");
  const form = $("#managed-task-form");
  const editorHeading = $("#managed-task-title");
  const editorBody = editor.querySelector(".task-pane-body");
  const fields = form.elements;
  const collectionDialog = $("#task-collection-dialog");
  const collectionForm = $("#task-collection-form");
  const collectionFields = collectionForm.elements;
  const reminderDialog = $("#task-reminders-dialog");
  const search = $("#task-search");
  const sort = $("#task-sort");
  const quickForm = $("#quick-task-form");
  const notifications = () => globalThis.Notification;
  const delivered = new Set();
  const editorDrafts = new Map();

  let selection = "inbox";
  let mode = "list";
  let calendarDate = todayKey();
  let activeEditor;
  let activeCollection;
  let draggedTask;
  let editingParent;
  let editorValues;
  let active = false;
  let quickAttempt;

  function setNavigation(open) {
    navToggle.setAttribute("aria-expanded", String(open));
  }

  function currentView(workspace) {
    const colon = selection.indexOf(":");
    const kind = colon < 0 ? "" : selection.slice(0, colon);
    const id = selection.slice(colon + 1);
    if (kind === "tag") return { name: `#${id}`, kind, id };
    if (kind === "list" || kind === "filter") {
      const entry = workspace[kinds[kind]].find(value => value.id === id);
      if (entry) return { ...entry, kind };
      selection = "inbox";
    }
    return { name: smartViews[selection][0], kind: selection };
  }

  function select(key) {
    selection = key;
    quickAttempt = null;
    search.value = "";
    setNavigation(false);
    if (key === "today") calendarDate = todayKey();
    if (key === "tomorrow") calendarDate = shiftTaskDate(todayKey(), 1);
    render();
  }

  function taskButton(action, text, { value = "", id = "", css = "button compact-button", label = "", graphic = "", saveFirst = false } = {}) {
    return `<button type="button"${saveFirst ? " data-save-first" : ""} class="${css}" data-task-action="${action}" data-value="${safe(value)}" data-id="${safe(id)}"${label ? ` aria-label="${safe(label)}" title="${safe(label)}"` : ""}>${graphic ? icon(graphic) : ""}${text}</button>`;
  }

  function replaceRegion(target, html) {
    if (target.innerHTML === html) return;
    const focused = document.activeElement?.closest("[data-task-action]");
    const data = target.contains(focused) ? { ...focused.dataset } : null;
    target.innerHTML = html;
    if (data) {
      [...target.querySelectorAll("[data-task-action]")].find(button =>
        button.dataset.taskAction === data.taskAction && button.dataset.value === data.value && button.dataset.id === data.id
      )?.focus({ preventScroll: true });
    }
  }

  function renderNavigation(workspace, counts, tags, view) {
    const row = (key, name, graphic, count) => `<button type="button" class="task-nav-row" data-task-action="select" data-value="${safe(key)}"
        aria-current="${selection === key ? "true" : "false"}">${icon(graphic)}<span class="task-nav-name">${safe(name)}</span>
        ${count ? `<span class="task-nav-count">${count}</span>` : ""}</button>`;
    const listRow = list => row(`list:${list.id}`, list.name, "list", counts.get(`list:${list.id}`));
    const controls = (kind, label) => taskButton("add-collection", "", { value: kind, label, graphic: "plus", css: "task-quiet-button" });
    const byFolder = Map.groupBy(workspace.lists, list => list.folderId);
    const listGroups = workspace.folders.map(folder => `<div class="task-folder">
      <div class="task-folder-heading">${icon("folder")}<span>${safe(folder.name)}</span>
        ${taskButton("add-collection", "", { value: "list", id: folder.id, label: `Add list to ${folder.name}`, graphic: "plus", css: "task-quiet-button" })}
        ${taskButton("edit-collection", "", { value: "folder", id: folder.id, label: `Edit folder ${folder.name}`, graphic: "settings", css: "task-quiet-button" })}
      </div>
      ${(byFolder.get(folder.id) ?? []).map(listRow).join("")}</div>`).join("");
    const html = `
      <div class="task-nav-group">${Object.entries(smartViews).map(([key, [name, graphic]]) => row(key, name, graphic, counts.get(key))).join("")}</div>
      <div class="task-nav-group">
        <div class="task-sidebar-heading"><h3>Lists</h3>${controls("folder", "Add folder")}${controls("list", "Add list")}</div>
        ${(byFolder.get("") ?? []).map(listRow).join("")}${listGroups}
      </div>
      <div class="task-nav-group">
        <div class="task-sidebar-heading"><h3>Saved filters</h3>${controls("filter", "Add saved filter")}</div>
        ${workspace.filters.map(filter => row(`filter:${filter.id}`, filter.name, "filter")).join("")}
      </div>
      ${tags.size ? `<div class="task-nav-group"><div class="task-sidebar-heading"><h3>Tags</h3></div>
        ${[...tags].sort((a, b) => alpha(a[1], b[1])).map(([key, label]) => row(`tag:${key}`, label, "tag", counts.get(`tag:${key}`))).join("")}</div>` : ""}`;
    replaceRegion(navigation, html);
    $("#task-nav-label").textContent = view.name;
  }

  function matchesView(entry, view, today) {
    const { item, root, blocked } = entry;
    if (view.kind === "completed") return Boolean(item.completedAt);
    if (view.kind === "filter") {
      const status = view.status === "all" || (view.status === "completed" ? item.completedAt : !item.completedAt && !blocked);
      return status && (view.listId === "*" || view.listId === root.listId) &&
        (!view.priority || view.priority === item.priority) &&
        (!view.tag || item.tags.some(tag => tagKey(tag) === view.tag)) &&
        matchesTaskDate(item, view.date, today) && matchesSearch(item, view.query.toLowerCase());
    }
    if (blocked || item.completedAt) return false;
    switch (view.kind) {
      case "inbox": return !root.listId;
      case "list": return root.listId === view.id;
      case "tag": return item.tags.some(tag => tagKey(tag) === view.id);
      case "today": return matchesTaskDate(item, "today", today) || matchesTaskDate(item, "overdue", today);
      case "tomorrow":
      case "upcoming": return matchesTaskDate(item, view.kind, today);
      default: return true;
    }
  }

  function sectionGroups(entries, sections) {
    const map = Map.groupBy(entries, entry => entry.root.sectionId);
    return [
      { id: "", name: "Unsectioned", entries: map.get("") ?? [] },
      ...sections.map(section => ({ ...section, entries: map.get(section.id) ?? [] })),
    ];
  }

  function emptyMarkup(view) {
    const searching = Boolean(search.value.trim());
    const completed = view.kind === "completed" || view.status === "completed";
    const label = searching ? "No matching tasks" : completed ? "No completed tasks" : "No tasks here yet";
    return `<div class="task-empty"><span class="section-icon lime">${icon(searching ? "search" : "tasks")}</span><strong>${label}</strong>
      ${searching ? taskButton("clear-search", "Clear search") : completed ? "" : taskButton("add", "Add a task", { graphic: "plus" })}</div>`;
  }

  function selectTaskRow() {
    $("#task-results .task-title-button[aria-current]")?.removeAttribute("aria-current");
    if (activeEditor?.item) {
      $(`#task-results .task-title-button[data-id="${CSS.escape(activeEditor.item.id)}"]`)?.setAttribute("aria-current", "true");
    }
  }

  function taskRow({ item, root, depth }, context) {
    const { view, today, lists, byId, children, board } = context;
    const completed = Boolean(item.completedAt);
    const overdue = !completed && matchesTaskDate(item, "overdue", today);
    const draggable = board && view.kind === "list" && !item.parentId;
    const list = lists.get(root.listId);
    const parent = byId.get(item.parentId);
    const subtaskCount = children.get(item.id)?.length ?? 0;
    const metadata = [
      item.date ? `<span class="task-meta ${overdue ? "task-overdue" : ""}">${icon("calendar")}${safe(scheduleLabel(item))}</span>` : "",
      view.kind !== "list" && view.kind !== "inbox" ? `<span class="task-meta">${icon("list")}${safe(list?.name ?? "Inbox")}</span>` : "",
      parent ? `<span class="task-meta" title="${safe(parent.title)}">${icon("branch")}${safe(parent.title)}</span>` : "",
      subtaskCount ? `<span class="task-meta" aria-label="${subtaskCount} ${subtaskCount === 1 ? "subtask" : "subtasks"}">${icon("tasks")}${subtaskCount}</span>` : "",
      item.repeat ? `<span class="task-meta" title="Repeats">${icon("repeat")}<span class="sr-only">Repeats</span></span>` : "",
      item.reminders.length ? `<span class="task-meta" title="Has reminders">${icon("bell")}<span class="sr-only">Has reminders</span></span>` : "",
    ].filter(Boolean);
    return `<li class="task-row" data-task-row="${safe(item.id)}" data-done="${completed}"${draggable ? ' draggable="true"' : ""} style="--task-depth:${Math.min(depth, 4)}">
      ${taskButton("complete", completed ? icon("check") : "", { id: item.id, css: `task-check priority-${item.priority}`,
        label: `${completed ? "Reopen" : "Complete"} ${item.title}` })}
      <div class="task-row-body">
        ${taskButton("edit", safe(item.title), { id: item.id, css: "task-title-button" })}
        ${metadata.length || item.tags.length ? `<div class="task-metadata">${metadata.join("")}
          ${item.tags.map(tag => taskButton("select", `#${safe(tag)}`, { value: `tag:${tagKey(tag)}`, css: "task-tag" })).join("")}</div>` : ""}
      </div>
      ${item.priority !== "none" ? `<span class="task-priority priority-${item.priority}" title="${priorities[item.priority]} priority">
        ${icon("flag")}<span class="sr-only">${priorities[item.priority]} priority</span></span>` : ""}
    </li>`;
  }

  function taskRows(entries, context) {
    return `<ul class="task-rows">${entries.map(entry => taskRow(entry, context)).join("")}</ul>`;
  }

  function renderGroups(entries, context, sections) {
    const { view, board, today } = context;
    if (view.kind !== "list" && !board && view.kind !== "today") {
      return entries.length ? taskRows(entries, context) : emptyMarkup(view);
    }
    let groups;
    if (view.kind === "list") {
      groups = sectionGroups(entries, sections);
      if (!board && sections.length === 0) return entries.length ? taskRows(entries, context) : emptyMarkup(view);
      if (!board && groups[0].entries.length === 0) groups.shift();
    } else if (board) {
      const byPriority = Map.groupBy(entries, ({ item }) => item.priority);
      groups = Object.keys(priorityRanks).map(id => ({
        id, name: id === "none" ? "No priority" : `${priorities[id]} priority`, priority: id, entries: byPriority.get(id) ?? [],
      }));
    } else {
      const byDate = Map.groupBy(entries, ({ item }) => matchesTaskDate(item, "overdue", today) ? "overdue" : "today");
      groups = [...byDate.entries()].sort(([a], [b]) => alpha(a, b)).map(([id, dated]) => ({
        id, name: dateFilters[id], entries: dated,
      }));
    }
    if (!groups.length) return emptyMarkup(view);
    return `<div class="${board ? "task-board" : "task-groups"}">${groups.map(group =>
      `<section class="task-group${board ? " task-column" : ""}"${board && view.kind === "list" ? ` data-drop-section="${safe(group.id)}"` : ""}>
        <header><h3>${safe(group.name)} <span>${group.entries.length}</span></h3>
        ${view.kind === "list" || board && view.kind !== "completed" && view.status !== "completed" ? taskButton("add", "", { value: group.priority ?? group.id, id: group.priority ? "priority" : "section",
          label: `Add task to ${group.name}`, graphic: "plus", css: "task-quiet-button" }) : ""}
        ${view.kind === "list" && group.id ? taskButton("edit-collection", "", { value: "section", id: group.id,
          label: `Edit section ${group.name}`, graphic: "settings", css: "task-quiet-button" }) : ""}</header>
        ${group.entries.length ? taskRows(group.entries, context) : '<p class="task-group-empty muted">No tasks</p>'}
      </section>`).join("")}</div>`;
  }

  function renderCalendar(entries, context) {
    const monthStart = calendarDate.slice(0, 7) + "-01";
    const month = parseTaskDate(monthStart);
    const leadingDays = (month.getUTCDay() + 6) % 7;
    const monthStep = offset => {
      const stepped = new Date(+month);
      stepped.setUTCMonth(stepped.getUTCMonth() + offset);
      const key = stepped.toISOString().slice(0, 10);
      return parseTaskDate(key) ? key : "";
    };
    const weeks = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const days = [];
    let selectedEntries = [];
    for (let offset = 0; offset < 42; offset++) {
      const date = shiftTaskDate(monthStart, offset - leadingDays);
      if (!date) {
        days.push("<span></span>");
        continue;
      }
      const selected = date === calendarDate;
      const dayEntries = entries.filter(({ item }) => item.date && item.date <= date && (item.endDate || item.date) >= date);
      if (selected) selectedEntries = dayEntries;
      const label = `${fullDayFormat.format(parseTaskDate(date))}, ${dayEntries.length} ${dayEntries.length === 1 ? "task" : "tasks"}`;
      days.push(`<button type="button" class="task-calendar-day" data-task-action="calendar-day" data-value="${date}" aria-label="${safe(label)}"
        aria-pressed="${selected}"${date === context.today ? ' aria-current="date"' : ""} data-other-month="${date.slice(0, 7) !== monthStart.slice(0, 7)}">
        <span>${Number(date.slice(8))}</span>${dayEntries.length ? `<small>${dayEntries.length}</small>` : ""}</button>`);
    }
    return `<div class="task-calendar">
      <header class="task-calendar-controls">
        ${monthStep(-1) ? taskButton("calendar-day", "", { value: monthStep(-1), graphic: "left", label: "Previous task month", css: "button icon-button small" }) : ""}
        <label class="field task-calendar-month"><span class="sr-only">Choose task month</span>
          <input type="month" id="task-calendar-month" value="${monthStart.slice(0, 7)}" min="0001-01" max="9999-12" title="${monthFormat.format(month)}"></label>
        ${monthStep(1) ? taskButton("calendar-day", "", { value: monthStep(1), graphic: "right", label: "Next task month", css: "button icon-button small" }) : ""}
        ${taskButton("calendar-day", "Today", { value: context.today })}
      </header>
      <div class="task-calendar-grid">${weeks.map(day => `<span class="task-weekday">${day}</span>`).join("")}${days.join("")}</div>
      <div class="task-calendar-agenda"><header class="task-small-heading"><h3>${fullDayFormat.format(parseTaskDate(calendarDate))}</h3>
        ${context.view.kind === "completed" || context.view.status === "completed" ? "" : taskButton("add", "Schedule task", { value: calendarDate, id: "date", graphic: "plus" })}</header>
        ${selectedEntries.length ? taskRows(selectedEntries, context) : '<p class="task-group-empty muted">No tasks scheduled for this date.</p>'}
      </div></div>`;
  }

  function render() {
    active = true;
    const workspace = getState().tasks;
    const view = currentView(workspace);
    const today = todayKey();
    const counts = new Map();
    const tags = new Map();
    const lists = new Map(workspace.lists.map(list => [list.id, list]));
    const { byId, children } = indexTasks(workspace.items);
    const created = new Map(workspace.items.map((item, index) => [item.id, index]));
    const bump = key => counts.set(key, (counts.get(key) ?? 0) + 1);
    const priority = (a, b) => priorityRanks[a.priority] - priorityRanks[b.priority];
    const dateOrder = (a, b) => Number(!a.date) - Number(!b.date) || alpha(a.date, b.date) || alpha(a.time, b.time);
    const compare = {
      date: dateOrder, priority, title: (a, b) => alpha(a.title, b.title),
      created: (a, b) => created.get(b.id) - created.get(a.id),
    }[sort.value];
    for (const siblings of children.values()) siblings.sort((a, b) => compare(a, b) || dateOrder(a, b) || priority(a, b) || alpha(a.title, b.title));
    const matches = [];
    const query = search.value.trim().toLowerCase();
    for (const entry of taskTree(children)) {
      const { item, root } = entry;
      for (const label of item.tags) tags.set(tagKey(label), label);
      if (item.completedAt) bump("completed");
      else if (!entry.blocked) {
        bump("all");
        bump(root.listId ? `list:${root.listId}` : "inbox");
        for (const kind of ["today", "tomorrow", "upcoming"]) if (matchesView(entry, { kind }, today)) bump(kind);
        for (const label of item.tags) bump(`tag:${tagKey(label)}`);
      }
      if (matchesView(entry, view, today) && matchesSearch(item, query)) matches.push(entry);
    }
    renderNavigation(workspace, counts, tags, view);
    const heading = $("#task-view-heading");
    heading.textContent = view.kind === "tag" ? `#${tags.get(view.id) ?? view.id}` : view.name;
    $("#task-view-summary").textContent = `${matches.length} ${matches.length === 1 ? "task" : "tasks"}`;
    const tagOptions = [...tags.values()].map(tag => `<option value="${safe(tag)}"></option>`).join("");
    $("#task-tag-suggestions").innerHTML = tagOptions;
    replaceRegion($("#task-view-actions"), [
      view.kind === "list" ? taskButton("add-collection", "Section", { value: "section", id: view.id, graphic: "plus" }) : "",
      view.kind === "filter" || view.kind === "list" ? taskButton("edit-collection", "", {
        id: view.id, value: view.kind, label: `Edit ${view.kind}`, graphic: "settings", css: "button icon-button small",
      }) : "",
    ].join(""));

    quickForm.hidden = view.kind === "completed" || view.status === "completed";
    const context = { view, today, lists, byId, children, board: mode === "board" };
    const sections = workspace.sections.filter(section => section.listId === view.id);
    replaceRegion($("#task-results"), mode === "calendar" ? renderCalendar(matches, context) : renderGroups(matches, context, sections));
    selectTaskRow();
    for (const button of page.querySelectorAll("[data-task-action='mode']")) {
      button.setAttribute("aria-pressed", String(button.dataset.value === mode));
    }
  }

  function listOptions(workspace, value, all = false) {
    return options([
      ...(all ? [["*", "Any list"]] : []), ["", "Inbox"], ...workspace.lists.map(list => [list.id, list.name]),
    ], value);
  }

  function replaceSections(listId, sectionId = "") {
    const sections = getState().tasks.sections.filter(section => section.listId === listId);
    fields.sectionId.innerHTML = options([["", "Unsectioned"], ...sections.map(section => [section.id, section.name])], sectionId);
    fields.sectionId.disabled = !sections.length;
  }

  function taskDefaults(button = {}) {
    const view = currentView(getState().tasks);
    const dates = { ...relativeDates, upcoming: 1 };
    const date = kind => Object.hasOwn(dates, kind) ? shiftTaskDate(todayKey(), dates[kind]) : "";
    const { id, value } = button;
    return blankTask({
      listId: view.kind === "list" ? view.id : view.kind === "filter" && view.listId !== "*" ? view.listId : "",
      sectionId: id === "section" ? value : "",
      priority: id === "priority" ? value : view.priority || "none",
      tags: view.kind === "tag" ? [view.id] : view.tag ? [view.tag] : [],
      date: id === "date" ? value : date(view.date ?? view.kind),
    });
  }

  function reminderField(minutes) {
    const row = document.createElement("div");
    row.className = "task-reminder-row";
    row.innerHTML = `<label class="field"><span class="sr-only">Minutes before start</span><input name="reminder" type="number" step="1" min="0" required aria-describedby="managed-reminder-help"></label>
      <span class="muted">min before</span>
      ${taskButton("remove-reminder", "", { label: "Remove reminder", graphic: "close", css: "button icon-button small" })}`;
    row.querySelector("input").value = minutes;
    $("#managed-task-reminders").append(row);
    return row.querySelector("input");
  }

  function renderNote() {
    const details = $("#managed-task-preview");
    details.hidden = !fields.notes.value.trim();
    if (details.open && !details.hidden) renderMarkdown($("#managed-task-markdown"), fields.notes.value, "");
    else $("#managed-task-markdown").replaceChildren();
  }

  function renderLocation() {
    const { byId } = indexTasks(getState().tasks.items);
    const parent = byId.get(editingParent);
    const relationship = $("#managed-task-parent");
    relationship.hidden = !parent;
    relationship.innerHTML = parent ? `<span>Subtask of</span> ${taskButton("edit", safe(parent.title), { id: parent.id, css: "task-inline-link", saveFirst: true })}
      ${taskButton("detach", "Make top-level")}` : "";
    $("#managed-task-location").hidden = Boolean(parent);
  }

  function readEditor() {
    return {
      ...Object.fromEntries(taskFieldNames.map(key => [key, fields[key].value])),
      listId: fields.listId.value, sectionId: fields.sectionId.value, parentId: editingParent,
      reminders: new FormData(form).getAll("reminder"),
    };
  }

  function isEditorDirty() {
    return JSON.stringify(readEditor()) !== editorValues;
  }

  function closeEditor({ restoreFocus = true } = {}) {
    const context = activeEditor;
    const hadFocus = editor.contains(document.activeElement);
    editor.hidden = true;
    activeEditor = null;
    selectTaskRow();
    if (!context) return;
    editorDrafts.delete(context.key);
    if (!restoreFocus || !hadFocus) return;
    const trigger = context.trigger;
    const row = context.item && $(`#task-results .task-title-button[data-id="${CSS.escape(context.item.id)}"]`);
    const focusTarget = trigger?.isConnected && !trigger.closest("dialog, #managed-task-panel")
      ? trigger : row || $("#task-view-heading");
    focusTarget.focus({ preventScroll: true });
  }

  function focusEditor() {
    const bounds = editor.getBoundingClientRect();
    if (bounds.top < 0 || bounds.top >= innerHeight) editor.scrollIntoView({ block: "start" });
    (activeEditor.item ? editorHeading : fields.title).focus({ preventScroll: true });
  }

  function updateEditorInputs() {
    fields.interval.disabled = !fields.repeat.value;
    if (!fields.interval.value && fields.interval.disabled) fields.interval.value = 1;
    const dirty = isEditorDirty();
    for (const button of form.querySelectorAll("[data-save-first]")) {
      button.disabled = dirty || (button.dataset.taskAction === "focus" && Boolean(activeEditor.item?.completedAt));
      if (dirty) button.title = "Save your changes to use this action";
      else button.removeAttribute("title");
    }
  }

  function showFormError(target, error) {
    target.textContent = error?.message ?? "";
    target.hidden = !error;
  }

  function openEditor(item = null, defaults = taskDefaults(), trigger = null) {
    const state = getState();
    const workspace = state.tasks;
    const { children } = indexTasks(workspace.items);
    const previous = activeEditor;
    const key = item?.id ?? `new:${JSON.stringify(defaults)}`;
    const switching = previous?.key !== key;
    if (!switching && trigger) {
      focusEditor();
      return;
    }
    if (switching && previous && isEditorDirty()) {
      editorDrafts.set(previous.key, {
        id: previous.id, revision: previous.revision, values: editorValues, data: readEditor(),
      });
    }
    const draft = switching ? editorDrafts.get(key) : undefined;
    if (draft) editorDrafts.delete(key);
    if (!item && draft?.revision != null) item = taskById(draft.id);
    activeEditor = {
      key, item, id: draft?.id ?? item?.id ?? newId(),
      revision: draft ? draft.revision : item?.revision ?? null,
      trigger: trigger ?? previous?.trigger,
    };
    const source = item ?? defaults;
    const value = draft?.data ?? {
      ...source, tags: source.tags.join(", "), repeat: source.repeat?.unit ?? "", interval: source.repeat?.interval ?? 1,
    };
    editingParent = value.parentId;
    form.reset();
    showFormError($("#managed-task-error"), null);
    editorHeading.textContent = item ? "Task details" : editingParent ? "New subtask" : "New task";
    for (const key of taskFieldNames) fields[key].value = value[key];
    fields.listId.innerHTML = listOptions(workspace, value.listId);
    replaceSections(fields.listId.value, value.sectionId);
    fields.interval.disabled = !fields.repeat.value;
    $("#managed-task-reminders").replaceChildren();
    for (const minutes of value.reminders) reminderField(minutes);
    $("#managed-task-preview").open = false;
    renderNote();
    renderLocation();

    const subtasks = item ? children.get(item.id) ?? [] : [];
    const subtaskList = $("#managed-task-subtasks");
    subtaskList.hidden = !subtasks.length;
    subtaskList.innerHTML = subtasks.length ? `<div class="task-small-heading"><span>Subtasks</span><span class="muted">${subtasks.filter(task => task.completedAt).length} / ${subtasks.length}</span></div>
      <ul class="task-child-list">${subtasks.map(task => `<li data-done="${Boolean(task.completedAt)}">
      ${taskButton("child-complete", task.completedAt ? icon("check") : "", {
        id: task.id, css: `task-check priority-${task.priority}`, label: `${task.completedAt ? "Reopen" : "Complete"} ${task.title}`, saveFirst: true,
      })}
      ${taskButton("edit", safe(task.title), { id: task.id, css: "task-inline-link", saveFirst: true })}</li>`).join("")}</ul>` : "";

    const sessions = item ? state.records.filter(record => record.taskId === item.id) : [];
    const history = $("#managed-task-history");
    history.hidden = !sessions.length;
    if (sessions.length) {
      const ms = sessions.reduce((total, record) => total + durationOf(record.segments), 0);
      history.textContent = `${sessions.length} focus ${sessions.length === 1 ? "session" : "sessions"} · ${durationText(ms)}`;
    } else history.textContent = "";
    $("#managed-task-tools").hidden = !item;
    $("#delete-managed-task").hidden = !item;
    $("[data-task-action='editor-complete']").textContent = item?.completedAt ? "Reopen" : "Complete";
    editorValues = draft?.values ?? JSON.stringify(readEditor());
    updateEditorInputs();
    editor.hidden = false;
    selectTaskRow();
    if (switching) {
      editorBody.scrollTop = 0;
      focusEditor();
    }
  }

  function openCollection(kind, entry = null, containerId = "") {
    const workspace = getState().tasks;
    activeCollection = { kind, entry, id: entry?.id ?? newId() };
    collectionForm.reset();
    showFormError($("#task-collection-error"), null);
    $("#task-collection-title").textContent = `${entry ? "Edit" : "New"} ${kind === "filter" ? "saved filter" : kind}`;
    collectionFields.name.value = entry?.name ?? "";
    $("#task-collection-folder").hidden = kind !== "list";
    $("#task-collection-list").hidden = kind !== "section" && kind !== "filter";
    $("#saved-task-filter-fields").hidden = kind !== "filter";
    $("#delete-task-collection").hidden = !entry;
    collectionFields.folderId.innerHTML = options([["", "No folder"], ...workspace.folders.map(folder => [folder.id, folder.name])],
      entry?.folderId ?? containerId);
    collectionFields.listId.innerHTML = kind === "section"
      ? options(workspace.lists.map(list => [list.id, list.name]), entry?.listId ?? containerId)
      : listOptions(workspace, entry?.listId ?? "*", true);
    collectionFields.listId.disabled = kind === "section";
    collectionFields.date.innerHTML = options(Object.entries(dateFilters), entry?.date ?? "");
    collectionFields.status.value = entry?.status ?? "open";
    collectionFields.priority.innerHTML = options([["", "Any priority"], ...Object.entries(priorities)], entry?.priority ?? "");
    collectionFields.tag.value = entry?.tag ?? "";
    collectionFields.query.value = entry?.query ?? "";
    collectionDialog.showModal();
  }

  function taskById(id) {
    return getState().tasks.items.find(item => item.id === id);
  }

  async function updateFromEditor(context, action) {
    if (context.pending) return null;
    context.pending = true;
    try {
      return await update(action, { onError: error => {
        if (activeEditor === context) showFormError($("#managed-task-error"), error);
        else announce(error.message);
      } });
    } finally {
      context.pending = false;
    }
  }

  function toggleTask(item, context) {
    if (!item) return;
    const action = { type: "complete-task", id: item.id, revision: item.revision, completed: !item.completedAt };
    return context ? updateFromEditor(context, action) : update(action);
  }

  async function submitTask(event) {
    event.preventDefault();
    const context = activeEditor;
    const button = form.querySelector("button[type='submit']");
    if (button.disabled || context.pending) return;
    button.disabled = true;
    showFormError($("#managed-task-error"), null);
    const value = readEditor();
    const submitted = JSON.stringify(value);
    const item = {
      ...value, id: context.id, tags: value.tags.split(","), reminders: value.reminders.map(Number),
      repeat: value.repeat ? { unit: value.repeat, interval: Number(value.interval) } : null,
    };
    try {
      if (!await updateFromEditor(context, { type: "save-task", item, revision: context.revision })) return;
      const saved = taskById(context.id);
      if (!saved) return;
      const draft = editorDrafts.get(context.key);
      if (draft?.id === saved.id) {
        if (JSON.stringify(draft.data) === submitted) editorDrafts.delete(context.key);
        else Object.assign(draft, { revision: saved.revision, values: submitted });
      }
      if (activeEditor?.id === saved.id) {
        if (JSON.stringify(readEditor()) === submitted) closeEditor();
        else {
          Object.assign(activeEditor, { item: saved, revision: saved.revision });
          editorValues = submitted;
          updateEditorInputs();
          selectTaskRow();
        }
      }
    } finally {
      button.disabled = false;
    }
  }

  async function submitCollection(event) {
    event.preventDefault();
    const context = activeCollection;
    const button = collectionForm.querySelector("button[type='submit']");
    if (button.disabled) return;
    button.disabled = true;
    const errorOutput = $("#task-collection-error");
    const value = { ...Object.fromEntries(new FormData(collectionForm)), listId: collectionFields.listId.value, id: context.id };
    showFormError(errorOutput, null);
    try {
      const action = { type: "save-task-collection", kind: context.kind, item: value, revision: context.entry?.revision ?? null };
      if (await update(action, { onError: error => { if (activeCollection === context) showFormError(errorOutput, error); } })
        && activeCollection === context) {
        collectionDialog.close();
        if (context.kind === "list" || context.kind === "filter") select(`${context.kind}:${context.id}`);
      }
    } finally {
      button.disabled = false;
    }
  }

  function taskReminders() {
    const result = [];
    const { children } = indexTasks(getState().tasks.items);
    for (const { item, blocked } of taskTree(children)) {
      if (blocked || item.completedAt || !item.reminders.length) continue;
      const start = +new Date(`${item.date}T${item.time || "09:00"}:00`);
      for (const minutes of item.reminders) {
        const timestamp = start - minutes * MINUTE;
        if (Number.isFinite(+new Date(timestamp))) result.push({ item, timestamp, minutes });
      }
    }
    return result;
  }

  function renderReminders() {
    const api = notifications();
    const notify = reminderDialog.querySelector("[data-task-action='enable-notifications']");
    notify.hidden = !api || api.permission !== "default";
    $("#task-notification-status").textContent = api?.permission === "granted"
      ? "Browser notifications are enabled. Keep Pomo Grid open to receive reminders."
      : "Reminders appear in Pomo Grid while it’s open.";
    const reminders = taskReminders().sort((a, b) => a.timestamp - b.timestamp);
    $("#task-reminder-list").innerHTML = reminders.length ? `<ul class="task-rows">${reminders.map(({ item, timestamp }) =>
      `<li class="task-reminder-summary">${taskButton("edit", safe(item.title), { id: item.id, css: "task-inline-link" })}
        <time>${safe(reminderFormat.format(timestamp))}</time></li>`).join("")}</ul>`
      : '<p class="muted">No pending task reminders.</p>';
  }

  function checkReminders() {
    const user = getUsername();
    if (!user || document.hidden && notifications()?.permission !== "granted") return;
    const now = Date.now();
    const triggered = [];
    const prefix = `pomo-reminder:${user}:`;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(prefix)) ?? {}; } catch { /* Storage can be disabled. */ }
    if (!Object.keys(saved).length) saved = {};
    for (const [key, due] of Object.entries(saved)) if (due < now - 86_400_000) delete saved[key];
    for (const { item, timestamp, minutes } of taskReminders()) {
      if (timestamp > now || timestamp < now - 86_400_000) continue;
      const key = `${item.id}:${timestamp}:${minutes}`;
      if (Object.hasOwn(saved, key) || delivered.has(key)) continue;
      saved[key] = timestamp;
      delivered.add(key);
      triggered.push(item);
    }
    if (!triggered.length) return;
    try { localStorage.setItem(prefix, JSON.stringify(saved)); } catch { /* The in-memory receipt still works. */ }
    const label = triggered.length === 1 ? `Reminder · ${triggered[0].title}` : `${triggered.length} task reminders are due.`;
    announce(label);
    if (notifications()?.permission === "granted") {
      try { new Notification("Pomo Grid", { body: label }); } catch { /* In-app alerts remain available. */ }
    }
  }

  async function handleAction(event) {
    const button = event.target.closest("button[data-task-action]");
    if (!button) return;
    const { taskAction, value, id } = button.dataset;
    const workspace = getState().tasks;
    const view = currentView(workspace);
    switch (taskAction) {
      case "select":
        select(value);
        if (!navigation.contains(button) || navToggle.getClientRects().length) $("#task-view-heading").focus({ preventScroll: true });
        break;
      case "mode":
        mode = value;
        render();
        break;
      case "clear-search":
        search.value = "";
        render();
        search.focus();
        break;
      case "calendar-day":
        if (!parseTaskDate(value)) return;
        calendarDate = value;
        render();
        break;
      case "close-editor":
        closeEditor();
        break;
      case "add":
        openEditor(null, taskDefaults(button.dataset), button);
        break;
      case "edit": {
        const item = taskById(id);
        if (!item) return;
        if (reminderDialog.open) reminderDialog.close();
        openEditor(item, undefined, button);
        break;
      }
      case "add-child":
        openEditor(null, blankTask({ parentId: activeEditor.item.id }), button);
        break;
      case "detach": {
        const { byId } = indexTasks(workspace.items);
        let root = byId.get(editingParent);
        while (root?.parentId) root = byId.get(root.parentId);
        fields.listId.value = root?.listId ?? "";
        replaceSections(fields.listId.value, root?.sectionId);
        editingParent = "";
        renderLocation();
        updateEditorInputs();
        break;
      }
      case "complete":
        await toggleTask(taskById(id));
        break;
      case "child-complete": {
        const context = activeEditor;
        if (await toggleTask(taskById(id), context) && activeEditor === context && !isEditorDirty()) {
          openEditor(taskById(context.item.id));
          form.querySelector(`[data-task-action="child-complete"][data-id="${id}"]`)?.focus();
        }
        break;
      }
      case "editor-complete": {
        const context = activeEditor;
        if (await toggleTask(context.item, context) && activeEditor === context && !isEditorDirty()) closeEditor();
        break;
      }
      case "focus": {
        const context = activeEditor;
        const item = context.item;
        if (await updateFromEditor(context, { type: "focus-task", id: item.id, revision: context.revision }) && activeEditor === context) {
          closeEditor({ restoreFocus: false });
          location.hash = "focus";
        }
        break;
      }
      case "remove-task": {
        const context = activeEditor;
        const item = context.item;
        confirmAction("Delete this task?", "This also deletes its subtasks.", "Delete task", async () => {
          if (await updateFromEditor(context, { type: "delete-task", id: item.id, revision: context.revision }) && activeEditor === context) closeEditor();
        });
        break;
      }
      case "add-reminder":
        reminderField(0).focus();
        updateEditorInputs();
        break;
      case "remove-reminder":
        button.closest(".task-reminder-row").remove();
        $("[data-task-action='add-reminder']").focus();
        updateEditorInputs();
        break;
      case "add-collection":
        openCollection(value, null, id);
        break;
      case "edit-collection": {
        const entry = workspace[kinds[value]].find(item => item.id === id);
        if (entry) openCollection(value, entry);
        break;
      }
      case "remove-collection": {
        const context = activeCollection;
        const { kind, entry } = context;
        const detail = {
          folder: "Its lists will move out of the folder.", list: "Its tasks will move to Inbox and its sections will be removed.",
          section: "Its tasks will move to Unsectioned.", filter: "Its tasks will stay in their lists.",
        };
        confirmAction(`Delete this ${kind}?`, detail[kind], `Delete ${kind}`, async () => {
          if (await update({ type: "delete-task-collection", kind, id: entry.id, revision: entry.revision },
            { onError: error => showFormError($("#task-collection-error"), error) }) && activeCollection === context && collectionDialog.open) collectionDialog.close();
        });
        break;
      }
      case "notifications":
        renderReminders();
        reminderDialog.showModal();
        break;
      case "enable-notifications":
        try { await notifications().requestPermission(); } catch { /* Permission can be unavailable in embedded browsers. */ }
        if (reminderDialog.open) renderReminders();
        break;
    }
  }

  quickForm.addEventListener("submit", async event => {
    event.preventDefault();
    const input = quickForm.elements.title;
    const title = input.value.trim();
    const button = quickForm.querySelector("button");
    if (!title || button.disabled) return;
    const value = input.value;
    button.disabled = true;
    try {
      const item = quickAttempt?.title === title ? quickAttempt : { ...taskDefaults(), title, id: newId() };
      quickAttempt = item;
      if (await update({ type: "save-task", item, revision: null }) && quickAttempt === item) {
        quickAttempt = null;
        if (input.value === value) input.value = "";
      }
    } finally {
      button.disabled = false;
    }
  });

  quickForm.elements.title.addEventListener("input", () => { quickAttempt = null; });
  navToggle.addEventListener("click", () => setNavigation(navToggle.getAttribute("aria-expanded") !== "true"));
  search.addEventListener("input", render);
  sort.addEventListener("change", render);
  for (const element of [page, collectionDialog, reminderDialog]) element.addEventListener("click", handleAction);
  editor.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closeEditor();
    }
  });
  form.addEventListener("submit", submitTask);
  form.addEventListener("input", updateEditorInputs);
  fields.listId.addEventListener("change", () => {
    replaceSections(fields.listId.value);
    updateEditorInputs();
  });
  fields.notes.addEventListener("input", renderNote);
  $("#managed-task-preview").addEventListener("toggle", renderNote);
  collectionForm.addEventListener("submit", submitCollection);

  const results = $("#task-results");
  results.addEventListener("change", event => {
    if (event.target.id !== "task-calendar-month") return;
    const date = event.target.value + "-01";
    if (!parseTaskDate(date)) return;
    calendarDate = date;
    render();
    $("#task-calendar-month")?.focus({ preventScroll: true });
  });
  results.addEventListener("dragstart", event => {
    const row = event.target.closest("[data-task-row][draggable]");
    if (!row) return;
    draggedTask = taskById(row.dataset.taskRow);
    if (!draggedTask) return;
    event.dataTransfer.setData("text/plain", draggedTask.id);
    event.dataTransfer.effectAllowed = "move";
  });
  results.addEventListener("dragover", event => {
    const target = event.target.closest("[data-drop-section]");
    if (!target || !draggedTask) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    results.querySelector(".task-drop-target")?.classList.remove("task-drop-target");
    target.classList.add("task-drop-target");
  });
  results.addEventListener("drop", event => {
    const target = event.target.closest("[data-drop-section]");
    if (!target || !draggedTask) return;
    event.preventDefault();
    const { id, listId, sectionId, revision } = draggedTask;
    draggedTask = null;
    target.classList.remove("task-drop-target");
    if (sectionId !== target.dataset.dropSection) update({ type: "move-task", id, listId, revision, sectionId: target.dataset.dropSection });
  });
  results.addEventListener("dragend", () => {
    draggedTask = null;
    results.querySelector(".task-drop-target")?.classList.remove("task-drop-target");
  });
  setInterval(checkReminders, 15_000);
  document.addEventListener("visibilitychange", checkReminders);

  return {
    render,
    onAccountUpdate() {
      const current = activeEditor?.item && taskById(activeEditor.item.id);
      if (activeEditor?.item && !current) closeEditor();
      else if (current && current.revision !== activeEditor.revision && !activeEditor.pending && !isEditorDirty()) {
        openEditor(current);
      }
      if (reminderDialog.open) renderReminders();
      queueMicrotask(checkReminders);
    },
    reset() {
      if (active || reminderDialog.open) {
        for (const element of [navigation, results, $("#task-view-actions"), $("#task-tag-suggestions"),
          $("#managed-task-subtasks"), $("#managed-task-parent"), $("#managed-task-history"), $("#managed-task-markdown"),
          $("#managed-task-reminders"), $("#task-reminder-list")]) element.replaceChildren();
        for (const input of [search, quickForm.elements.title, fields.title, fields.tags, fields.notes, collectionFields.name, collectionFields.tag, collectionFields.query]) input.value = "";
        for (const select of [fields.listId, fields.sectionId, collectionFields.folderId, collectionFields.listId]) select.replaceChildren();
        $("#task-view-heading").textContent = "Inbox";
        $("#task-nav-label").textContent = "Inbox";
        $("#task-view-summary").textContent = "";
        setNavigation(false);
        showFormError($("#managed-task-error"), null);
        showFormError($("#task-collection-error"), null);
      }
      active = false;
      selection = "inbox";
      mode = "list";
      calendarDate = todayKey();
      sort.value = "date";
      closeEditor({ restoreFocus: false });
      editorDrafts.clear();
      activeCollection = null;
      quickAttempt = null;
      draggedTask = null;
      editingParent = "";
      editorValues = "";
      delivered.clear();
    },
  };
}
