"use strict";

globalThis.DashboardRestore = (() => {
  const dialog = document.querySelector("#restore-dialog");
  const content = document.querySelector("#restore-content");
  const message = document.querySelector("#restore-message");
  const title = document.querySelector("#restore-title");
  const close = document.querySelector("#restore-close");
  let busy = false;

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
    message.textContent = text;
    message.classList.toggle("dialog-error", error);
  }

  const call = (action, fields = {}) => request(action, {...fields, token: state.token});

  async function run(work) {
    if (busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    status("Working…");
    const enabled = [...dialog.querySelectorAll("button, input, select")].filter((item) => !item.disabled);
    enabled.forEach((item) => { item.disabled = true; });
    try { await work(); }
    catch (error) {
      if (isSessionError(error)) handleError(error);
      else status(error.message === "Unknown action."
        ? "Restore needs the updated Apps Script deployment." : error.message, true);
    } finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
      enabled.forEach((item) => { item.disabled = false; });
    }
  }

  close.onclick = () => { if (!busy) dialog.close(); };
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });

  function open(heading) {
    title.textContent = heading;
    content.replaceChildren();
    status();
    if (!dialog.open) dialog.showModal();
  }

  function showResult(receipt) {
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
      host.append(button("Confirm restore", () => run(async () => {
        const {id, source, kind, options, timestamp, digest} = preview;
        const receipt = await call("restoreCommit", {id, source, kind, options, timestamp, digest});
        showResult(receipt);
        try { await loadData(); }
        catch (error) {
          if (isSessionError(error)) handleError(error);
          else status([receipt.warning, "The Sheet restore is complete. Reload the dashboard to update this view."].filter(Boolean).join(" "), true);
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

  function archiveForm(source, data) {
    const mode = select(modes, "history");
    const settings = node("div");
    const preview = node("section");
    const excluded = new Set();
    const destinationOptions = data.current.map(({id, name}) => [id, name === id ? name : name + " · " + id]);
    const active = new Set(data.current.map(({id}) => id));
    const archive = node("p", data.name + " · " + data.from + " to " + data.to);
    const captured = node("p", "Timetable and roster captured " + data.created + " (Tashkent).");
    const form = node("div");
    form.className = "restore-options";
    form.append(label("Restore option", mode), settings);
    content.append(archive, captured, form, preview);

    let read;
    function configure() {
      settings.replaceChildren();
      preview.replaceChildren();
      excluded.clear();
      const selectedMode = mode.value;
      const history = check("Also restore historical records from this archive");
      const options = {mapped: [], students: [], slots: [], rosters: []};
      let mprChoices = [];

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
        const choices = group("Students to restore");
        data.students.forEach(({id, name, group: old}) => {
          const input = select([["", "Leave archived"], ...destinationOptions]);
          choices.append(label(name + " · Former class " + old, input));
          options.students.push([id, input]);
        });
        if (!options.students.length) choices.append(node("p", "This archive removed no students."));
        settings.append(choices);
      }

      if (selectedMode === "slots") {
        const choices = group("Archived timetable slots");
        data.slots.forEach(({id, label: text}) => {
          const entry = check(text);
          choices.append(entry.wrapper);
          options.slots.push([id, entry.control]);
        });
        if (!options.slots.length) choices.append(node("p", "This archive has no active timetable slots."));
        settings.append(choices, history.wrapper);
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
        settings.append(policy, history.wrapper);
      }

      const mpr = group("Monthly Performance Report records");
      if (data.mpr.length) {
        const details = node("details");
        details.append(node("summary", "Choose MPR records"));
        mprChoices = data.mpr.map((key) => {
          const item = check(key, selectedMode !== "current" || !/^(month|answer)\|/.test(key));
          details.append(item.wrapper);
          return [key, item.control];
        });
        mpr.append(details);
        mpr.hidden = ["slots", "rollback"].includes(selectedMode);
        history.control.onchange = () => { mpr.hidden = !history.control.checked; };
        settings.append(mpr);
      }

      read = () => ({
        mode: selectedMode, history: history.control.checked,
        mapped: options.mapped.filter(([, input]) => input.value).map(([id, input]) => [id, input.value]),
        students: options.students.filter(([, input]) => input.value).map(([id, input]) => [id, input.value]),
        slots: options.slots.filter(([, input]) => input.checked).map(([id]) => id),
        rosters: options.rosters.filter(([, input]) => input.value).map(([id, input]) => [id, input.value]),
        excluded: [...excluded], mpr: mprChoices.filter(([, input]) => input.checked).map(([id]) => id),
      });
    }

    const loadPreview = () => run(async () => {
      const result = await call("restorePreview", {kind: "Archive", source, options: read()});
      status();
      drawPreview(preview, result, (key) => { excluded.add(key); loadPreview(); });
    });
    form.addEventListener("change", () => { preview.replaceChildren(); status(); });
    mode.addEventListener("change", configure);
    configure();
    content.insertBefore(button("Preview restore", loadPreview, true), preview);
  }

  function openArchive(source) {
    open("Restore records");
    return run(async () => {
      const data = await call("restoreArchiveChoices", {source});
      archiveForm(source, data);
      status();
    });
  }

  function openImports() {
    open("Timetable import history");
    return run(async () => {
      const imports = await call("restoreImportHistory");
      const preview = node("section");
      if (!imports.length) content.append(node("p", "There are no timetable imports with restore history yet."));
      imports.forEach(({id, created, count, undone}) => {
        const row = node("article");
        row.className = "archive-card";
        row.append(node("h3", created + " (Tashkent)"), node("p", count + " timetable slots"));
        if (undone) row.append(node("p", "Undone"));
        else row.append(button("Undo import", () => run(async () => {
          const result = await call("restorePreview", {kind: "Import", source: id});
          status();
          drawPreview(preview, result);
        })));
        content.append(row);
      });
      content.append(preview);
      status();
    });
  }

  return {openArchive, openImports};
})();
