import { dateKey, safe } from "./calendar.mjs";
import { MINUTE, durationOf } from "./model.mjs";
import {
  dateFilters, indexTasks, isInCompletedView, matchesTaskDate, parseTaskDate, priorities, shiftTaskDate, shiftTaskSchedule, tagKey, taskTree,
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
const taskSaveDelay = 450;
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

export function createTaskWorkspace({ getState, getUsername, update, announce, icon, newId, confirmAction, renderMarkdown, durationText, refreshAccount }) {
  const page = $("#tasks-page");
  const navigation = $("#task-navigation");
  const navToggle = page.querySelector(".task-nav-toggle");
  const editor = $("#managed-task-panel");
  const form = $("#managed-task-form");
  const editorHeading = $("#managed-task-title");
  const editorBody = editor.querySelector(".task-pane-body");
  const fields = form.elements;
  const schedule = $("#managed-task-schedule");
  const notesPreview = $("#managed-task-markdown");
  const notesField = fields.notes.closest("label");
  const editorPopovers = [...editor.querySelectorAll("[data-task-popover]")];
  const subtaskInput = $("#managed-subtask-title");
  const subtaskAdd = $('[data-task-action="add-child"]');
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
  const saveStatus = $("#managed-task-save-status");
  const retrySave = $('[data-task-action="retry-autosave"]');

  let selection = "inbox";
  let mode = "list";
  let calendarDate = todayKey();
  let activeEditor;
  let activeCollection;
  let draggedTask;
  let editingParent;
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

  function taskButton(action, text, { value = "", id = "", css = "button compact-button", label = "", graphic = "" } = {}) {
    return `<button type="button" class="${css}" data-task-action="${action}" data-value="${safe(value)}" data-id="${safe(id)}"${label ? ` aria-label="${safe(label)}" title="${safe(label)}"` : ""}>${graphic ? icon(graphic) : ""}${text}</button>`;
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
    if (view.kind === "completed") return isInCompletedView(entry);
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

  function taskRow({ item, root, blocked }, context, depth) {
    const { view, today, lists, byId, children, board } = context;
    const completed = Boolean(item.completedAt);
    const overdue = !completed && !blocked && matchesTaskDate(item, "overdue", today);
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
    const visibleDepths = new Map();
    const rows = entries.map(entry => {
      if (context.view.kind !== "completed") return taskRow(entry, context, entry.depth);
      const depth = (visibleDepths.get(entry.item.parentId) ?? -1) + 1;
      visibleDepths.set(entry.item.id, depth);
      return taskRow(entry, context, depth);
    });
    return `<ul class="task-rows">${rows.join("")}</ul>`;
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
      if (isInCompletedView(entry)) bump("completed");
      else {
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

  function setNotePreview(preview) {
    notesPreview.hidden = !preview;
    notesField.hidden = preview;
    if (preview) renderMarkdown(notesPreview, fields.notes.value, fields.notes.placeholder, { taskChecklist: true });
    else notesPreview.replaceChildren();
  }

  function editNotes() {
    setNotePreview(false);
    fields.notes.focus();
  }

  function renderEditorProperties() {
    const { date, time, endDate, endTime, repeat, tags, reminders } = readEditor();
    const dateLabel = $("#managed-task-date-label");
    const timing = { date, time, endDate, endTime };
    const overdue = !activeEditor.item?.completedAt && matchesTaskDate(timing, "overdue", todayKey());
    dateLabel.textContent = date ? scheduleLabel(timing) : "Set date";
    dateLabel.title = dateLabel.textContent;
    dateLabel.classList.toggle("task-overdue", overdue);
    $("#managed-task-repeats").hidden = !repeat;
    $("#managed-task-reminder-count").hidden = !reminders.length;
    $("#managed-task-reminder-label").textContent = reminders.length;
    $("#managed-task-reminder-count").setAttribute("aria-label", `${reminders.length} ${reminders.length === 1 ? "reminder" : "reminders"}`);

    const locationLabel = $("#managed-task-location-label");
    const list = fields.listId.selectedOptions[0]?.textContent || "Inbox";
    const section = fields.sectionId.value ? fields.sectionId.selectedOptions[0]?.textContent : "";
    locationLabel.textContent = section ? `${list} / ${section}` : list;
    locationLabel.title = locationLabel.textContent;
    const tagLabel = $("#managed-task-tags-label");
    const labels = tags.split(",").map(label => label.replace(/^\s*#+/, "").trim()).filter(Boolean);
    tagLabel.textContent = labels.length ? labels.map(label => "#" + label).join(" ") : "Tags";
    tagLabel.title = tagLabel.textContent;
  }

  function setEditorDate(action) {
    if (action === "clear") {
      for (const key of ["date", "time", "endDate", "endTime", "repeat"]) fields[key].value = "";
      fields.interval.value = 1;
      $("#managed-task-reminders").replaceChildren();
    } else {
      const current = readEditor();
      const date = shiftTaskDate(todayKey(), relativeDates[action]);
      if (current.date && current.endDate) {
        const shifted = shiftTaskSchedule(current, current.date, date);
        fields.endDate.value = shifted.endDate;
        fields.endTime.value = shifted.endTime;
      }
      fields.date.value = date;
    }
    editorChanged();
  }

  function renderLocation() {
    const { byId } = indexTasks(getState().tasks.items);
    const parent = byId.get(editingParent);
    const relationship = $("#managed-task-parent");
    relationship.hidden = !parent;
    relationship.innerHTML = parent ? `<span>Subtask of</span> ${taskButton("edit", safe(parent.title), { id: parent.id, css: "task-inline-link" })}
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

  function editorData(item) {
    return {
      ...Object.fromEntries(taskFieldNames.map(key => [key, String(item[key] ?? "")])),
      tags: item.tags.join(", "), repeat: item.repeat?.unit ?? "", interval: String(item.repeat?.interval ?? 1),
      listId: item.listId, sectionId: item.sectionId, parentId: item.parentId, reminders: item.reminders.map(String),
    };
  }

  function isEditorDirty(context) {
    return JSON.stringify(context.data) !== context.saved;
  }

  function captureEditor() {
    const context = activeEditor;
    if (!context) return;
    context.data = readEditor();
    context.subtaskTitle = subtaskInput.value;
    context.validation = [...form.elements].find(control => control.willValidate && !control.validity.valid)?.validationMessage;
  }

  function releaseEditor(context) {
    if (editorDrafts.get(context.key) !== context || context === activeEditor || context.saving || context.pending ||
        isEditorDirty(context) || context.subtaskTitle.trim()) return;
    editorDrafts.delete(context.key);
  }

  function parkEditor() {
    const context = activeEditor;
    if (!context) return;
    captureEditor();
    activeEditor = null;
    flushEditor(context);
    releaseEditor(context);
  }

  function closeEditor({ restoreFocus = true, discard = false } = {}) {
    const context = activeEditor;
    const hadFocus = editor.contains(document.activeElement);
    editor.hidden = true;
    if (context && discard) {
      clearTimeout(context.timer);
      editorDrafts.delete(context.key);
      activeEditor = null;
    } else parkEditor();
    selectTaskRow();
    if (!context || !restoreFocus || !hadFocus) return;
    const trigger = context.trigger;
    const row = context.item && $(`#task-results .task-title-button[data-id="${CSS.escape(context.id)}"]`);
    const focusTarget = trigger?.isConnected && !trigger.closest("dialog, #managed-task-panel")
      ? trigger : row || $("#task-view-heading");
    focusTarget.focus({ preventScroll: true });
  }

  function focusEditor() {
    const bounds = editor.getBoundingClientRect();
    if (bounds.top < 0 || bounds.top >= innerHeight) editor.scrollIntoView({ block: "start" });
    (activeEditor.item ? editorHeading : fields.title).focus({ preventScroll: true });
  }

  function renderSaveStatus() {
    if (!activeEditor) return;
    const { error, item, data, saving } = activeEditor;
    const dirty = isEditorDirty(activeEditor);
    const label = error ? "Changes not saved" : saving || dirty && data.title.trim() ? "Saving…"
      : item ? "All changes saved" : "Enter a title to create the task";
    if (saveStatus.textContent !== label) saveStatus.textContent = label;
    const reload = error?.status === 409 && Boolean(item);
    retrySave.hidden = !error || error.validation || Boolean(error.status && error.status < 500 && !reload);
    retrySave.textContent = reload ? "Reload latest" : "Retry";
  }

  function showFormError(target, error) {
    target.textContent = error?.message ?? "";
    target.hidden = !error;
  }

  function renderEditorActions(item) {
    $("#managed-task-tools").hidden = !item;
    $('[data-task-action="focus"]').disabled = Boolean(item?.completedAt);
    const complete = $('[data-task-action="editor-complete"]');
    const completed = Boolean(item?.completedAt);
    complete.hidden = !item;
    complete.innerHTML = completed ? icon("check") : "";
    complete.setAttribute("aria-label", completed ? "Reopen task" : "Complete task");
    complete.setAttribute("aria-pressed", String(completed));
    for (const key of Object.keys(priorities)) complete.classList.toggle(`priority-${key}`, fields.priority.value === key);
    renderEditorSubtasks(item);
  }

  function editorChanged() {
    const context = activeEditor;
    if (!context) return;
    fields.interval.disabled = !fields.repeat.value;
    if (!fields.interval.value && fields.interval.disabled) fields.interval.value = 1;
    const previous = JSON.stringify(context.data);
    captureEditor();
    renderEditorProperties();
    if (previous !== JSON.stringify(context.data)) {
      context.error = null;
      showFormError($("#managed-task-error"), null);
      clearTimeout(context.timer);
      if (isEditorDirty(context)) context.timer = setTimeout(() => flushEditor(context), taskSaveDelay);
    }
    renderSaveStatus();
  }

  function openEditor(item = null, defaults = taskDefaults(), trigger = null) {
    const state = getState();
    const workspace = state.tasks;
    const previous = activeEditor;
    const key = item?.id ?? `new:${JSON.stringify(defaults)}`;
    const switching = previous?.key !== key;
    if (!switching && trigger) {
      focusEditor();
      return;
    }
    if (switching) parkEditor();
    const context = editorDrafts.get(key) ?? {
      key, id: item?.id ?? newId(), item, data: editorData(item ?? defaults), subtaskTitle: "",
    };
    if (!context.saved || item && !context.saving && !isEditorDirty(context) && item.revision !== context.item?.revision) {
      context.item = item;
      context.data = editorData(item ?? defaults);
      context.saved = JSON.stringify(context.data);
      context.error = null;
    }
    activeEditor = context;
    editorDrafts.set(key, context);
    context.trigger = trigger ?? context.trigger ?? previous?.trigger;
    item = context.item;
    const value = context.data;
    editingParent = value.parentId;
    form.reset();
    showFormError($("#managed-task-error"), context.error);
    editorHeading.textContent = item ? "Task details" : editingParent ? "New subtask" : "New task";
    for (const key of taskFieldNames) fields[key].value = value[key];
    fields.listId.innerHTML = listOptions(workspace, value.listId);
    replaceSections(fields.listId.value, value.sectionId);
    fields.interval.disabled = !fields.repeat.value;
    $("#managed-task-reminders").replaceChildren();
    for (const minutes of value.reminders) reminderField(minutes);
    if (switching) {
      schedule.open = false;
      for (const popup of editorPopovers) popup.open = false;
      subtaskInput.value = context.subtaskTitle;
      subtaskAdd.disabled = !subtaskInput.value.trim();
    }
    setNotePreview(switching || !notesPreview.hidden);
    renderLocation();

    const sessions = item ? state.records.filter(record => record.taskId === item.id) : [];
    const history = $("#managed-task-history");
    history.hidden = !sessions.length;
    if (sessions.length) {
      const ms = sessions.reduce((total, record) => total + durationOf(record.segments), 0);
      history.textContent = `${sessions.length} focus ${sessions.length === 1 ? "session" : "sessions"} · ${durationText(ms)}`;
    } else history.textContent = "";
    renderEditorActions(item);
    captureEditor();
    renderEditorProperties();
    renderSaveStatus();
    editor.hidden = false;
    selectTaskRow();
    if (switching) {
      editorBody.scrollTop = 0;
      focusEditor();
    }
  }

  function renderEditorSubtasks(parent) {
    const subtasks = parent ? getState().tasks.items.filter(item => item.parentId === parent.id) : [];
    $("#managed-task-subtasks").hidden = !parent;
    $("#managed-subtasks-count").textContent = subtasks.length ? `${subtasks.filter(task => task.completedAt).length} / ${subtasks.length}` : "";
    const list = $("#managed-subtasks-list");
    list.hidden = !subtasks.length;
    replaceRegion(list, subtasks.map(task => `<li data-done="${Boolean(task.completedAt)}">
      ${taskButton("child-complete", task.completedAt ? icon("check") : "", {
        id: task.id, css: `task-check priority-${task.priority}`, label: `${task.completedAt ? "Reopen" : "Complete"} ${task.title}`,
      })}
      ${taskButton("edit", safe(task.title), { id: task.id, css: "task-inline-link" })}</li>`).join(""));
  }

  async function addEditorSubtask() {
    const context = activeEditor;
    const title = subtaskInput.value.trim();
    if (!context?.item || !title || context.pending) return;
    subtaskAdd.disabled = true;
    const draft = context.subtaskAttempt?.title === title
      ? context.subtaskAttempt : blankTask({ id: newId(), title, parentId: context.item.id });
    context.subtaskAttempt = draft;
    try {
      if (await updateFromEditor(context, { type: "save-task", item: draft, revision: null })) {
        context.subtaskAttempt = null;
        const parked = editorDrafts.get(context.key);
        if (parked?.id === context.id && parked.subtaskTitle.trim() === title) parked.subtaskTitle = "";
        if (activeEditor?.id === context.id && subtaskInput.value.trim() === title) {
          subtaskInput.value = "";
          context.subtaskTitle = "";
          if (activeEditor === context) subtaskInput.focus();
        }
      }
    } finally {
      subtaskAdd.disabled = !subtaskInput.value.trim();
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
    context.pending = update(action, { onError: error => {
      if (activeEditor === context) showFormError($("#managed-task-error"), error);
      else announce(error.message);
    } });
    try {
      const packet = await context.pending;
      if (packet && action.type === "complete-task" && action.id === context.id) {
        context.item = packet.state.tasks.items.find(item => item.id === context.id);
        if (activeEditor === context) {
          renderEditorActions(context.item);
          renderEditorProperties();
        }
      }
      return packet;
    } finally {
      context.pending = null;
      releaseEditor(context);
    }
  }

  async function toggleTask(item, context) {
    if (!item) return;
    const edits = editorDrafts.get(item.id);
    if (!await flushEditor(edits)) return;
    const current = taskById(item.id);
    if (!current) return;
    const action = { type: "complete-task", id: current.id, revision: current.revision, completed: !current.completedAt };
    const target = context ?? edits;
    return target ? updateFromEditor(target, action) : update(action);
  }

  function showAutosaveError(context, error) {
    context.error = error;
    if (activeEditor === context) showFormError($("#managed-task-error"), error);
    else announce(`Edits to “${context.item?.title ?? (context.data.title.trim() || "New task")}” are unsaved. ${error.message}`);
  }

  async function saveEditorChanges(context) {
    while (editorDrafts.get(context.key) === context && isEditorDirty(context)) {
      const value = context.data;
      if (!value.title.trim() || context.validation) {
        showAutosaveError(context, {
          message: !value.title.trim() ? "Enter a title to save this task." : context.validation,
          validation: true,
        });
        return false;
      }
      clearTimeout(context.timer);
      const item = {
        ...value, id: context.id, tags: value.tags.split(","), reminders: value.reminders.map(Number),
        repeat: value.repeat ? { unit: value.repeat, interval: Number(value.interval) } : null,
      };
      const packet = await update({ type: "save-task", item, revision: context.item?.revision ?? null }, {
        quiet: true,
        onError: error => {
          if (!isEditorDirty(context)) return;
          showAutosaveError(context, error.status === 409
            ? { status: 409, message: "This task changed elsewhere. Your edits are still here." } : error);
        },
      });
      if (editorDrafts.get(context.key) !== context) return false;
      if (!packet) {
        if (context.error?.status !== 409 && JSON.stringify(context.data) !== JSON.stringify(value)) continue;
        return false;
      }
      const saved = packet.state.tasks.items.find(item => item.id === context.id);
      if (!saved) return false;

      context.saved = JSON.stringify(value);
      context.error = null;
      if (!context.item) {
        editorDrafts.delete(context.key);
        context.key = saved.id;
        editorDrafts.set(context.key, context);
      }
      context.item = saved;
      if (activeEditor === context) {
        editorHeading.textContent = "Task details";
        showFormError($("#managed-task-error"), null);
        renderEditorActions(saved);
        selectTaskRow();
      }
    }
    return true;
  }

  function flushEditor(context) {
    if (!context) return Promise.resolve(true);
    clearTimeout(context.timer);
    if (context.saving) return context.saving;
    if (!isEditorDirty(context)) return Promise.resolve(true);
    if (context.pending) return context.pending.then(() => flushEditor(context));
    context.saving = saveEditorChanges(context).finally(() => {
      context.saving = null;
      releaseEditor(context);
      if (activeEditor === context) renderSaveStatus();
    });
    if (activeEditor === context) renderSaveStatus();
    return context.saving;
  }

  async function flushEdits() {
    captureEditor();
    const results = await Promise.all([...editorDrafts.values()].map(flushEditor));
    return results.every(Boolean);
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
      case "retry-autosave": {
        const context = activeEditor;
        if (context.error?.status !== 409) {
          flushEditor(context);
          break;
        }
        confirmAction("Reload the latest task?", "Unsaved edits in this pane will be discarded.", "Reload task", async () => {
          await refreshAccount();
          if (activeEditor !== context) return;
          const item = taskById(context.id);
          closeEditor({ restoreFocus: false, discard: true });
          if (item) openEditor(item, undefined, context.trigger);
        });
        break;
      }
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
      case "schedule-date":
        setEditorDate(value);
        break;
      case "add-child":
        await addEditorSubtask();
        break;
      case "detach": {
        const { byId } = indexTasks(workspace.items);
        let root = byId.get(editingParent);
        while (root?.parentId) root = byId.get(root.parentId);
        fields.listId.value = root?.listId ?? "";
        replaceSections(fields.listId.value, root?.sectionId);
        editingParent = "";
        renderLocation();
        editorChanged();
        break;
      }
      case "complete":
        await toggleTask(taskById(id));
        break;
      case "child-complete":
        await toggleTask(taskById(id), activeEditor);
        break;
      case "editor-complete": {
        const context = activeEditor;
        await toggleTask(context.item, context);
        break;
      }
      case "focus": {
        const context = activeEditor;
        if (!await flushEditor(context) || activeEditor !== context) break;
        if (await updateFromEditor(context, { type: "focus-task", id: context.id, revision: context.item.revision }) && activeEditor === context) {
          closeEditor({ restoreFocus: false });
          location.hash = "focus";
        }
        break;
      }
      case "remove-task": {
        const context = activeEditor;
        confirmAction("Delete this task?", "This also deletes its subtasks.", "Delete task", async () => {
          if (context.saving) await context.saving;
          const item = taskById(context.id);
          if (!item) return;
          clearTimeout(context.timer);
          if (await updateFromEditor(context, { type: "delete-task", id: context.id, revision: item.revision }) &&
              activeEditor === context) closeEditor({ discard: true });
        });
        break;
      }
      case "add-reminder":
        reminderField(0).focus();
        editorChanged();
        break;
      case "remove-reminder":
        button.closest(".task-reminder-row").remove();
        $("[data-task-action='add-reminder']").focus();
        editorChanged();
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
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    const disclosure = event.target.closest("details[open]");
    if (disclosure) {
      disclosure.open = false;
      disclosure.querySelector("summary").focus();
    } else closeEditor();
  });
  document.addEventListener("click", event => {
    for (const popup of editorPopovers) if (popup.open && !popup.contains(event.target)) popup.open = false;
  });
  for (const popup of editorPopovers) popup.addEventListener("toggle", () => {
    if (!popup.open) return;
    for (const other of editorPopovers) if (other !== popup) other.open = false;
  });
  subtaskInput.addEventListener("input", () => { subtaskAdd.disabled = !subtaskInput.value.trim(); });
  fields.title.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    captureEditor();
    flushEditor(activeEditor);
  });
  subtaskInput.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    addEditorSubtask();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    captureEditor();
    flushEditor(activeEditor);
  });
  notesPreview.addEventListener("click", event => {
    if (event.target.closest("a, input") || document.getSelection()?.isCollapsed === false) return;
    editNotes();
  });
  notesPreview.addEventListener("keydown", event => {
    if (event.target !== notesPreview || event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    editNotes();
  });
  fields.notes.addEventListener("blur", () => {
    if (notesPreview.hidden) setNotePreview(true);
  });
  fields.notes.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    setNotePreview(true);
    notesPreview.focus();
  });
  notesPreview.addEventListener("input", event => {
    const checkbox = event.target;
    if (!checkbox.matches("input[data-task-checklist-offset]")) return;
    const offset = Number(checkbox.dataset.taskChecklistOffset);
    const notes = fields.notes.value;
    fields.notes.value = notes.slice(0, offset) + (checkbox.checked ? "x" : " ") + notes.slice(offset + 1);
  });
  form.addEventListener("input", editorChanged);
  fields.listId.addEventListener("change", () => {
    replaceSections(fields.listId.value);
    editorChanged();
  });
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
  results.addEventListener("drop", async event => {
    const target = event.target.closest("[data-drop-section]");
    if (!target || !draggedTask) return;
    event.preventDefault();
    const { id, listId, sectionId } = draggedTask;
    const destination = target.dataset.dropSection;
    draggedTask = null;
    target.classList.remove("task-drop-target");
    if (sectionId === destination || !await flushEditor(editorDrafts.get(id))) return;
    const current = taskById(id);
    if (current) update({ type: "move-task", id, listId, revision: current.revision, sectionId: destination });
  });
  results.addEventListener("dragend", () => {
    draggedTask = null;
    results.querySelector(".task-drop-target")?.classList.remove("task-drop-target");
  });
  setInterval(checkReminders, 15_000);
  document.addEventListener("visibilitychange", () => {
    checkReminders();
    if (document.hidden) flushEdits();
  });
  addEventListener("online", flushEdits);
  addEventListener("beforeunload", event => {
    captureEditor();
    if (![...editorDrafts.values()].some(context => context.saving || isEditorDirty(context))) return;
    event.preventDefault();
    event.returnValue = "";
  });

  return {
    render,
    flushEdits,
    onAccountUpdate() {
      const current = activeEditor?.item && taskById(activeEditor.item.id);
      if (activeEditor?.item && !current && !activeEditor.pending) {
        if (!isEditorDirty(activeEditor)) closeEditor({ discard: true });
        else {
          clearTimeout(activeEditor.timer);
          showAutosaveError(activeEditor, { status: 409, message: "This task was deleted elsewhere. Your edits are still here." });
          renderSaveStatus();
        }
      } else if (current && current.revision !== activeEditor.item.revision && !activeEditor.pending && !activeEditor.saving && !isEditorDirty(activeEditor)) {
        openEditor(current);
      } else if (current) renderEditorSubtasks(current);
      if (reminderDialog.open) renderReminders();
      queueMicrotask(checkReminders);
    },
    reset() {
      if (active || reminderDialog.open) {
        for (const element of [navigation, results, $("#task-view-actions"), $("#task-tag-suggestions"),
          $("#managed-subtasks-list"), $("#managed-task-parent"), $("#managed-task-history"), $("#managed-task-markdown"),
          $("#managed-task-reminders"), $("#task-reminder-list")]) element.replaceChildren();
        for (const input of [search, quickForm.elements.title, fields.title, fields.tags, fields.notes, subtaskInput, collectionFields.name, collectionFields.tag, collectionFields.query]) input.value = "";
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
      closeEditor({ restoreFocus: false, discard: true });
      for (const draft of editorDrafts.values()) clearTimeout(draft.timer);
      editorDrafts.clear();
      activeCollection = null;
      quickAttempt = null;
      draggedTask = null;
      editingParent = "";
      delivered.clear();
    },
  };
}
