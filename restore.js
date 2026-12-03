"use strict";

globalThis.DashboardRestore = (() => {
  const dialog = document.querySelector("#restore-dialog");
  const inline = document.querySelector("#archive-restore");
  const close = document.querySelector("#restore-close");
  const modal = {host: dialog, content: $("#restore-content"), message: $("#restore-message"), title: $("#restore-title")};
  const page = {host: inline, content: $("#archive-restore-content"), message: $("#archive-restore-message"), title: $("#archive-restore-title")};
  let surface = modal, generation = 0;

  function node(tag, text) {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    return item;
  }

  function button(label, handler, primary = false) {
    const item = node("button", label);
    item.type = "button";
    item.className = "button " + (primary ? "button-primary" : "button-quiet");
    item.addEventListener("click", handler);
    return item;
  }

  function label(text, control) {
    const item = node("label", text);
    if (control.tagName === "SELECT") control.setAttribute("aria-label", text);
    item.append(control);
    return item;
  }

  function select(options, value = "") {
    const item = node("select");
    options.forEach(([id, text]) => { item.append(new Option(text, id)); });
    item.value = value;
    return item;
  }

  function check(text, value = false) {
    const control = node("input");
    control.type = "checkbox";
    control.checked = value;
    const wrapper = label(text, control);
    wrapper.className = "restore-check";
    wrapper.prepend(control);
    return {wrapper, control};
  }

  function group(text) {
    const item = node("fieldset");
    item.append(node("legend", text));
    return item;
  }

  function status(text = "", error = false) {
    const {message} = surface;
    message.textContent = text;
    message.classList.toggle("dialog-error", error);
  }

  const call = (action, fields = {}) => request(action, {...fields, token: state.token});

  async function run(work) {
    const ui = surface;
    if (ui.busy) return;
    ui.busy = true;
    const request = generation;
    const current = () => surface === ui && generation === request;
    ui.host.setAttribute("aria-busy", "true");
    status("Working…");
    const enabled = [...ui.host.querySelectorAll("button, input, select")].filter((item) => !item.disabled);
    enabled.forEach((item) => { item.disabled = true; });
    try { await work(current); }
    catch (error) {
      if (!current()) return;
      if (isSessionError(error)) handleError(error);
      else status(error.message === "Unknown action."
        ? "Restore needs the updated Apps Script deployment." : error.message, true);
    } finally {
      ui.busy = false;
      ui.host.removeAttribute("aria-busy");
      enabled.forEach((item) => { item.disabled = false; });
    }
  }

  close.onclick = () => { if (!modal.busy) dialog.close(); };
  dialog.addEventListener("cancel", (event) => { if (modal.busy) event.preventDefault(); });

  function open(ui, heading) {
    surface = ui;
    generation++;
    const {title, content} = ui;
    title.textContent = heading;
    content.replaceChildren();
    status();
    if (ui === page) {
      inline.hidden = false;
      title.focus();
    } else if (!dialog.open) dialog.showModal();
  }

  function showResult(receipt) {
    const {content} = surface;
    content.replaceChildren(node("h3", "Restore complete"),
      node("p", receipt.changed + " Google Sheets rows updated."));
    status(receipt.warning || "");
    if (receipt.warning && receipt.weekly) {
      content.append(node("p", "You can reload the WeeklyView after checking the Sheet."));
    }
  }

  function drawPreview(host, preview, onExclude) {
    host.replaceChildren(node("h3", "Restore preview"));
    if (preview.conflicts.length) {
      const issues = node("ul");
      issues.className = "restore-conflicts";
      preview.conflicts.forEach((conflict) => {
        const item = node("li", conflict.message + " ");
        if (onExclude && conflict.skippable) {
          item.append(button("Leave archived", () => onExclude(conflict.key)));
        }
        issues.append(item);
      });
      host.append(issues);
    }
    const tabs = new Map();
    preview.changes.forEach((change) => {
      if (!tabs.has(change.tab)) tabs.set(change.tab, []);
      tabs.get(change.tab).push(change);
    });
    tabs.forEach((changes, tab) => {
      const summary = {};
      changes.forEach(({action}) => { summary[action] = (summary[action] || 0) + 1; });
      const details = node("details");
      details.append(node("summary", tab + " · " + Object.entries(summary).map(([action, count]) =>
        count + " " + action.toLowerCase()).join(" · ")));
      const list = node("ul");
      changes.forEach(({action, record}) => { list.append(node("li", action + " · " + record)); });
      details.append(list);
      host.append(details);
    });
    if (!preview.canCommit && !preview.conflicts.length) host.append(node("p", "These selections have no records to restore."));
    if (preview.canCommit) {
      host.append(button("Confirm restore", () => run(async (current) => {
        const {id, source, kind, options, timestamp, digest} = preview;
        const receipt = await call("restoreCommit", {id, source, kind, options, timestamp, digest});
        if (current()) showResult(receipt);
        try { await loadData(); }
        catch (error) {
          if (isSessionError(error)) handleError(error);
          else if (current()) status([receipt.warning, "The Sheet restore is complete. Reload the dashboard to update this view."].filter(Boolean).join(" "), true);
        }
      }), true));
    }
  }

  const modes = [
    ["history", "Restore all historical records"],
    ["current", "Restore records for current classes only"],
    ["students", "Restore records and selected students"],
    ["slots", "Bring back selected old classes or timetable slots"],
    ["rollback", "Roll back the timetable and selected class rosters"],
  ];

  function rosterChoices(data, destinations, initialIds = []) {
    const container = group("Archived classes and students");
    const names = new Map(data.groups.map(({id, name}) => [id, name]));
    const classes = new Map();
    data.students.forEach(student => {
      if (!classes.has(student.group)) classes.set(student.group, []);
      classes.get(student.group).push(student);
    });
    const labels = new Map();
    classes.forEach((_, id) => {
      const name = names.get(id) || id || "No class";
      labels.set(name, (labels.get(name) || 0) + 1);
    });
    const selections = [];
    const initial = new Set(initialIds);
    for (const [id, students] of classes) {
      const labelName = names.get(id) || id || "No class";
      const name = labels.get(labelName) > 1 ? labelName + " · " + id : labelName;
      const block = group(name);
      block.className = "restore-class";
      const toolbar = node("div");
      toolbar.className = "restore-class-controls";
      const all = check("Select all students in " + name);
      const classTarget = select([["", "Choose an active class"], ...destinations], id);
      const count = node("span", "0 selected");
      count.className = "field-hint";
      count.setAttribute("aria-live", "polite");
      toolbar.append(all.wrapper, label("Restore " + name + " to", classTarget), count);
      const list = node("div");
      list.className = "restore-class-list";
      const entries = students.map((student) => {
        const selected = check(student.name + " · " + student.id, initial.has(student.id));
        const target = select([["", "Use class destination"], ...destinations]);
        const row = node("div");
        row.className = "restore-student-row";
        row.append(selected.wrapper, label("Destination for " + student.name, target));
        list.append(row);
        return {id: student.id, selected: selected.control, target};
      });
      function updateSelection() {
        const total = entries.filter(entry => entry.selected.checked).length;
        all.control.checked = total === entries.length;
        all.control.indeterminate = total > 0 && total < entries.length;
        count.textContent = total + " of " + entries.length + " selected";
      }
      all.control.addEventListener("change", () => {
        entries.forEach(entry => { entry.selected.checked = all.control.checked; });
        updateSelection();
      });
      list.addEventListener("change", updateSelection);
      updateSelection();
      block.append(toolbar, list);
      container.append(block);
      selections.push(() => entries.filter(entry => entry.selected.checked)
        .map(entry => [entry.id, entry.target.value || classTarget.value]));
    }
    if (!selections.length) container.append(node("p", "This archive has no students."));
    return {container, read: () => selections.flatMap(selection => selection())};
  }

  function archiveForm(source, data, scope) {
    const {content} = page;
    const category = scope?.category;
    const mode = select(modes, {Students: "students", Timetable: "slots"}[category] || "history");
    const settings = node("div");
    const preview = node("section");
    const excluded = new Set();
    const destinationOptions = data.current.map(({id, name}) => [id, name === id ? name : name + " · " + id]);
    const active = new Set(data.current.map(({id}) => id));
    const archive = node("p", data.name + " · " + data.from + " to " + data.to);
    const captured = node("p", "Timetable and roster captured " + data.created + " (Tashkent).");
    const form = node("div");
    form.className = "restore-options";
    if (!category) form.append(label("Restore option", mode));
    form.append(settings);
    content.append(archive, captured, form, preview);

    let read;
    function configure() {
      settings.replaceChildren();
      preview.replaceChildren();
      excluded.clear();
      const selectedMode = mode.value;
      const history = check("Also restore historical records from this archive", selectedMode === "students" && !category);
      const extraHistory = ["students", "slots", "rollback"].includes(selectedMode);
      const options = {mapped: [], slots: [], rosters: []};
      const dates = group("Historical records date range");
      dates.className = "restore-date-range";
      const from = node("input"), to = node("input");
      for (const input of [from, to]) {
        input.type = "date";
        input.min = data.from;
        input.max = data.to;
        input.required = true;
      }
      from.value = data.from;
      to.value = data.to;
      const range = node("div");
      range.className = "restore-date-fields";
      range.append(label("Restore from", from), label("Restore to", to));
      dates.append(range, node("p", "Both dates are included. Timetable and roster selections use the archive’s capture date."));
      let readStudents = () => [];
      let mprChoices = [];
      const lessons = group("Lessons and attendance to restore");
      const meetings = category === "Logs" ? (data.meetings || []).map(({id, date, className}) => {
        const option = check(date + " · " + className);
        lessons.append(option.wrapper);
        return {id, date, control: option.control, label: option.wrapper};
      }) : [];
      const lessonStatus = node("p", "This date range has no archived lessons eligible for restore.");
      lessons.append(lessonStatus);

      if (selectedMode === "current") {
        const choices = group("Match archived classes to the current timetable");
        data.groups.filter(({id}) => !active.has(id)).forEach(({id, name}) => {
          const input = select([["", "Leave archived"], ...destinationOptions]);
          choices.append(label(name + (id === name ? "" : " · " + id), input));
          options.mapped.push([id, input]);
        });
        if (options.mapped.length) settings.append(choices);
      }

      if (selectedMode === "students") {
        const initial = new Set(scope?.selection || []);
        const selectedGroups = new Set(data.students.filter(student => initial.has(student.id)).map(student => student.group));
        const subset = initial.size ? {...data, students: data.students.filter(student => selectedGroups.has(student.group))} : data;
        const choices = rosterChoices(subset, destinationOptions, initial);
        settings.append(choices.container);
        readStudents = choices.read;
      }

      if (selectedMode === "slots") {
        const choices = group("Archived timetable slots");
        data.slots.forEach(({id, label: text}) => {
          const entry = check(text);
          choices.append(entry.wrapper);
          options.slots.push([id, entry.control]);
        });
        if (!options.slots.length) choices.append(node("p", "This archive has no active timetable slots."));
        settings.append(choices);
      }

      if (selectedMode === "rollback") {
        const policy = group("Class rosters to restore");
        policy.append(node("p", "The timetable will switch to the captured schedule. Choose a policy for any roster you want to restore."));
        data.scheduled.forEach(({id, name}) => {
          const input = select([
            ["", "Leave this roster as it is"],
            ["keep", "Restore archived enrollments and keep newer memberships"],
            ["replace", "Replace with archived roster"],
          ]);
          policy.append(label(name + (name === id ? "" : " · " + id), input));
          options.rosters.push([id, input]);
        });
        settings.append(policy);
      }

      if (extraHistory && !category) settings.append(history.wrapper);
      settings.append(dates);
      if (category === "Logs") settings.append(lessons);
      const mpr = group("Monthly Performance Report records");
      if (category !== "Logs" && (data.mpr.length || category === "MPR")) {
        const details = node("details");
        details.append(node("summary", "Choose MPR records"));
        details.open = category === "MPR";
        details.append(node("p", "A narrower date range includes monthly MPR records only when it covers the entire month."));
        mprChoices = data.mpr.map((key) => {
          const item = check(key, !category && (selectedMode !== "current" || !/^(month|answer)\|/.test(key)));
          details.append(item.wrapper);
          return [key, item.control];
        });
        mpr.append(details);
        if (!data.mpr.length) mpr.append(node("p", "This archive has no MPR records eligible for restore."));
        settings.append(mpr);
      }

      function syncHistory() {
        dates.hidden = mpr.hidden = extraHistory && !history.control.checked;
      }
      function syncMeetings() {
        let visible = false;
        meetings.forEach(item => {
          item.label.hidden = item.date < from.value || item.date > to.value;
          if (!item.label.hidden) visible = true;
        });
        lessonStatus.hidden = visible;
      }
      history.control.addEventListener("change", syncHistory);
      from.addEventListener("change", syncMeetings);
      to.addEventListener("change", syncMeetings);
      syncHistory();
      syncMeetings();

      read = () => {
        if (!dates.hidden && (!from.value || !to.value || !from.checkValidity() || !to.checkValidity() || from.value > to.value)) {
          throw new Error("Choose an ordered date range within this archive.");
        }
        return {
          mode: selectedMode, history: !dates.hidden, from: dates.hidden ? "" : from.value, to: dates.hidden ? "" : to.value,
          mapped: options.mapped.filter(([, input]) => input.value).map(([id, input]) => [id, input.value]),
          students: readStudents(),
          slots: options.slots.filter(([, input]) => input.checked).map(([id]) => id),
          rosters: options.rosters.filter(([, input]) => input.value).map(([id, input]) => [id, input.value]),
          meetings: category === "MPR" ? [] : category === "Logs" ? meetings.filter(item => !item.label.hidden && item.control.checked).map(item => item.id) : null,
          excluded: [...excluded], mpr: mprChoices.filter(([, input]) => input.checked).map(([id]) => id),
        };
      };
    }

    const loadPreview = () => run(async (current) => {
      const result = await call("restorePreview", {kind: "Archive", source, options: read()});
      if (!current()) return;
      status();
      drawPreview(preview, result, (key) => { excluded.add(key); loadPreview(); });
    });
    form.addEventListener("change", () => { preview.replaceChildren(); status(); });
    mode.addEventListener("change", configure);
    configure();
    content.insertBefore(button("Preview restore", loadPreview, true), preview);
  }

  function openArchive(source, scope) {
    open(page, {Students: "Restore selected students", Timetable: "Restore timetable slots", Logs: "Restore logs and attendance", MPR: "Restore MPR records"}[scope?.category] || "Restore records");
    return run(async (current) => {
      const data = await call("restoreArchiveChoices", {source});
      if (!current()) return;
      archiveForm(source, data, scope);
      status();
    });
  }

  function closeArchive() {
    if (inline.hidden) return;
    inline.hidden = true;
    generation++;
    page.content.replaceChildren();
  }

  function openImports() {
    open(modal, "Timetable import history");
    return run(async (current) => {
      const imports = await call("restoreImportHistory");
      if (!current()) return;
      const {content} = modal;
      const preview = node("section");
      if (!imports.length) content.append(node("p", "There are no timetable imports with restore history yet."));
      imports.forEach(({id, created, count, undone}) => {
        const row = node("article");
        row.className = "archive-card";
        row.append(node("h3", created + " (Tashkent)"), node("p", count + " timetable slots"));
        if (undone) row.append(node("p", "Undone"));
        else row.append(button("Undo import", () => run(async (isCurrent) => {
          const result = await call("restorePreview", {kind: "Import", source: id});
          if (!isCurrent()) return;
          status();
          drawPreview(preview, result);
        })));
        content.append(row);
      });
      content.append(preview);
      status();
    });
  }

  return {openArchive, closeArchive, openImports};
})();
