"use strict";

globalThis.DashboardArchive = (() => {
  const page = document.querySelector("#archive-page");
  const content = document.querySelector("#archive-content");
  const message = document.querySelector("#archive-message");
  const categories = ["Students", "Timetable", "Logs", "MPR"];
  const studentSelections = new Map();
  let catalog = [], busy = false, generation = 0, preview = null;
  let target = null, previousTitle = document.title;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    return node;
  }

  function button(label, handler, primary = false) {
    const node = element("button", label);
    node.type = "button";
    node.className = "button " + (primary ? "button-primary" : "button-quiet");
    node.addEventListener("click", handler);
    return node;
  }

  function field(label, type, value = "") {
    const wrapper = element("label", label);
    const input = element("input");
    input.type = type;
    if (type === "search") input.maxLength = 150;
    input.value = value;
    wrapper.append(input);
    return [wrapper, input];
  }

  function status(text = "", error = false) {
    message.textContent = text;
    message.classList.toggle("dialog-error", error);
  }

  function actions(...nodes) {
    const row = element("div");
    row.className = "archive-actions";
    row.append(...nodes);
    return row;
  }

  function mode(name) {
    for (const key of ["browse", "new"]) {
      $("#archive-" + key).setAttribute("aria-pressed", String(key === name));
    }
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    const current = ++generation;
    page.setAttribute("aria-busy", "true");
    const controls = [...page.querySelectorAll("button, input, select")].filter((node) => !node.disabled);
    controls.forEach((node) => { node.disabled = true; });
    try {
      status("Working…");
      await work(() => current === generation && !page.hidden);
    } catch (error) {
      if (current !== generation) return;
      if (isSessionError(error)) handleError(error);
      else status(error.message === "Unknown action."
        ? "The Apps Script deployment needs the archive update." : error.message, true);
    } finally {
      if (current === generation) {
        page.removeAttribute("aria-busy");
        busy = false;
      }
      controls.forEach((node) => { node.disabled = false; });
    }
  }

  const call = (action, fields) => request(action, {...fields, token: state.token});

  function summary(meta) {
    return [meta.options.from + " to " + meta.options.to, "Captured " + meta.created + " (Tashkent)"].join(" · ");
  }

  function drawCatalog() {
    mode("browse");
    content.replaceChildren(element("h3", "Saved archives"));
    if (!catalog.length) content.append(element("p", "No date-range archives yet."));
    catalog.forEach((meta) => {
      const card = element("section");
      card.className = "archive-card";
      card.append(element("h4", meta.options.name), element("p", summary(meta)));
      if (meta.status === "Complete") {
        card.append(element("p", meta.options.remove.length
          ? "Removal selected for " + meta.options.remove.join(", ") : "Snapshot only"));
        card.append(button("Browse archive", () => browse(meta.id, "Logs")));
        if (meta.restorable) card.append(button("Restore records", () => openRestore(meta.id)));
      } else {
        card.append(element("p", "Copy pending verification."));
        card.append(button("Resume archive", () => commit(meta)));
      }
      content.append(card);
    });
  }

  function list() {
    return run(async (current) => {
      const rows = await call("archiveBrowse");
      if (!current()) return;
      catalog = rows;
      status();
      drawCatalog();
    });
  }

  function addTextFields(card, labels, values, noteColumns = []) {
    const list = element("dl");
    for (let index = 0; index < values.length; index++) {
      if (!values[index]) continue;
      const value = element("dd");
      if (noteColumns.includes(index)) showLessonNotes(value, values[index]);
      else value.textContent = values[index];
      list.append(element("dt", labels[index] || "Column " + (index + 1)), value);
    }
    if (list.childElementCount) card.append(list);
  }

  function findStudent(id, names) {
    return names[id] ? names[id] + " (" + id + ")" : id;
  }

  function record(row, headers, names) {
    const [source, , action, date, ...cells] = row;
    const item = element("details");
    item.className = "archive-card";
    let heading = [date, source, cells[0]].filter(Boolean).join(" · ");
    if (source === "Students" || source === "ArchivedStudents" || source === "Timetable" || source === "LessonLogs") {
      heading = [date, cells[source === "LessonLogs" ? 2 : 1], cells[0]].filter(Boolean).join(" · ");
    }
    if (source === "Monthly report") heading = [date, cells[0] === "Answer" ? cells[2] : cells[0]].join(" · ");
    item.append(element("summary", heading));
    if (action === "Headers") {
      addTextFields(item, [], cells);
      return item;
    }
    if (source === "AttendanceChecklists" && cells[4]) {
      const checklist = JSON.parse(cells[4]);
      const info = checklist.classInfo || {};
      item.append(element("p", [info.name, info.start && info.start + "–" + info.end, info.room].filter(Boolean).join(" · ")));
      const marks = element("ul");
      for (const mark of checklist.records) {
        marks.append(element("li", [mark.studentName || findStudent(mark.studentId, names), attendanceLabel(mark.attendance),
          mark.participation ? "Participation " + mark.participation : "", mark.note].filter(Boolean).join(" · ")));
      }
      item.append(marks);
      return item;
    }
    if (source === "MprRecords") {
      const payload = JSON.parse(cells[2]);
      addTextFields(item, Object.keys(payload), Object.values(payload).map((value) =>
        typeof value === "object" ? JSON.stringify(value, null, 2) : String(value ?? "")));
      return item;
    }
    if (source === "Monthly report") {
      if (cells[0] === "Summary") {
        const report = JSON.parse(cells[1]);
        addTextFields(item, ["Normal timetable", "Make-up", "Total taught", "Monthly setup"],
          [report.totals.normal + " h", report.totals.makeup + " h", report.totals.combined + " h",
            report.confirmed ? "Confirmed" : "Provisional"]);
      } else if (cells[0] === "Answer") {
        addTextFields(item, ["Section", "Question", "Saved answer", "Review status", "Sources"],
          [cells[1], cells[2], cells[3], cells[4], JSON.parse(cells[5]).join("\n")]);
      } else {
        item.append(element("p", cells[1]));
      }
      return item;
    }
    if (source === "StudentMeetingRecords") cells[3] = findStudent(cells[3], names);
    if (source === "ClassStudents") cells[1] = findStudent(cells[1], names);
    if (source === "LessonLogs") {
      const labels = headers[source] || [];
      addTextFields(item, labels, cells, [7, labels.indexOf("Notes for next class")]);
      return item;
    }
    if (source === "Timetable" && cells[9]) {
      cells[9] = JSON.parse(cells[9]).map((period) =>
        [WEEKDAYS[Number(period.weekday) - 1], period.start + "–" + period.end, period.room].filter(Boolean).join(" · ")).join("\n");
    }
    addTextFields(item, headers[source] || [], cells);
    return item;
  }

  function drawStudentGroups(host, meta, result, query) {
    const groups = result.studentGroups || [];
    const selected = studentSelections.get(meta.id) || new Set();
    studentSelections.set(meta.id, selected);
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const toolbar = actions();
    const count = element("p");
    count.setAttribute("role", "status");
    const next = button("Restore selected students", () => openCategoryRestore(meta.id, "Students", host, [...selected]), true);
    const updateTotal = () => {
      count.textContent = selected.size + (selected.size === 1 ? " student selected" : " students selected");
      next.disabled = !selected.size;
    };
    toolbar.append(count);
    if (meta.restorable) toolbar.append(next);
    host.append(element("h4", "Archived classes"), toolbar);
    if (!meta.restorable) host.append(element("p", "This archive can be browsed. Restore requires a verified archive copy."));
    let visible = 0;
    for (const group of groups) {
      const matches = (student) => words.every((word) => [group.name, group.id, student.name, student.id].join(" ").toLocaleLowerCase().includes(word));
      if (!group.students.some(matches)) continue;
      visible++;
      const title = group.name === group.id || !group.id ? group.name : group.name + " · " + group.id;
      const panel = element("section");
      panel.className = "archive-student-group";
      const [classLabel, all] = checkbox("Select all students in " + title, false);
      const heading = element("h5", title);
      const header = element("div");
      header.className = "archive-student-group-heading";
      header.append(heading, classLabel);
      const details = element("details");
      const summary = element("summary");
      details.open = Boolean(query);
      details.append(summary);
      const checkboxes = [];
      const update = () => {
        const total = group.students.filter(student => selected.has(student.id)).length;
        all.checked = total === group.students.length;
        all.indeterminate = total > 0 && total < group.students.length;
        summary.textContent = "Students · " + total + " of " + group.students.length + " selected";
        updateTotal();
      };
      for (const student of group.students.filter(matches)) {
        const [label, input] = checkbox(student.name + " · " + student.id, selected.has(student.id));
        const row = element("div");
        row.className = "archive-student-choice";
        row.append(label);
        if (student.row) {
          const profile = element("details");
          profile.append(element("summary", "Record details"));
          addTextFields(profile, result.headers.Students || [], student.row.slice(4));
          row.append(profile);
        }
        checkboxes.push([student.id, input]);
        input.addEventListener("change", () => {
          if (input.checked) selected.add(student.id);
          else selected.delete(student.id);
          update();
        });
        details.append(row);
      }
      all.addEventListener("change", () => {
        const checked = all.checked;
        group.students.forEach(student => {
          if (checked) selected.add(student.id);
          else selected.delete(student.id);
        });
        checkboxes.forEach(([id, input]) => { input.checked = selected.has(id); });
        if (checked) details.open = true;
        update();
      });
      panel.append(header, details);
      host.append(panel);
      update();
    }
    if (!visible) host.append(element("p", query ? "No students match this search." : "No class rosters in this archive."));
    updateTotal();
  }

  function openCategoryRestore(id, category, results, selection) {
    results.hidden = true;
    const back = results.previousElementSibling;
    if (back) back.hidden = false;
    return DashboardRestore.openArchive(id, {category, selection});
  }

  function browse(id, category, offset = 0, query = "") {
    showCatalog();
    return run(async (current) => {
      const result = await call("archiveBrowse", {id, category, offset, query});
      if (!current()) return;
      mode("browse");
      status();
      const meta = catalog.find((entry) => entry.id === id);
      const [searchLabel, search] = field("Search by date, group or record text", "search", query);
      const searchForm = element("form");
      const submit = element("button", "Search");
      submit.type = "submit";
      submit.className = "button button-quiet";
      searchForm.className = "archive-actions";
      searchForm.append(searchLabel, submit);
      searchForm.addEventListener("submit", (event) => {
        event.preventDefault();
        browse(id, category, 0, search.value.trim());
      });
      content.replaceChildren(button("All archives", list), element("h3", meta.options.name), element("p", summary(meta)));
      content.append(actions(...categories.map((name) => {
        const tab = button(name, () => browse(id, name));
        tab.setAttribute("aria-pressed", String(name === category));
        return tab;
      })), searchForm);
      const results = element("section");
      const categoryName = category === "MPR" ? category : category.toLowerCase();
      const returnButton = button("Back to " + category, () => {
        DashboardRestore.closeArchive();
        results.hidden = false;
        returnButton.hidden = true;
      });
      returnButton.hidden = true;
      content.append(returnButton, results);
      const grouped = category === "Students" && Array.isArray(result.studentGroups);
      if (grouped) drawStudentGroups(results, meta, result, query);
      else {
        const tools = [];
        if (meta.restorable) tools.push(button("Select " + categoryName + " to restore", () => openCategoryRestore(id, category, results), true));
        if (category === "Logs" && (state.archivedLessonNotes !== null || state.archivedLessonNotesError)) {
          tools.push(button("Assign lesson notes", () => openNoteAssignments(meta, () => browse(id, category, offset, query))));
        }
        if (tools.length) results.append(actions(...tools));
        if (category === "Logs" && state.archivedLessonNotesError) {
          const error = element("p", state.archivedLessonNotesError);
          error.className = "dialog-error";
          results.append(error);
        }
      }
      const records = grouped ? element("details") : results;
      if (grouped) {
        records.append(element("summary", "All saved student records"));
        records.open = offset > 0;
        results.append(records);
      }
      if (result.total) {
        records.append(element("p", (offset + 1) + "–" + (offset + result.rows.length) + " of " + result.total + " records"));
        result.rows.forEach((row) => records.append(record(row, result.headers, result.names || {})));
      } else {
        records.append(element("p", query ? "No matching records." : "No records in this category."));
      }
      const buttons = [];
      if (offset) buttons.push(button("Previous page", () => browse(id, category, Math.max(0, offset - 30), query)));
      if (offset + 30 < result.total) buttons.push(button("Next page", () => browse(id, category, offset + 30, query)));
      if (buttons.length) records.append(actions(...buttons));
    });
  }

  function checkbox(label, checked) {
    const [wrapper, input] = field(label, "checkbox");
    input.checked = checked;
    wrapper.className = "archive-checkbox";
    return [wrapper, input];
  }

  function openNoteAssignments(meta, back) {
    return run(async (current) => {
      const data = await call("archiveNoteChoices", {archiveId: meta.id});
      if (!current()) return;
      status();
      drawNoteAssignments(meta, back, data);
    });
  }

  function drawNoteAssignments(meta, back, data, range = meta.options) {
    const [fromLabel, from] = field("From", "date", range.from);
    const [toLabel, to] = field("To", "date", range.to);
    for (const input of [from, to]) {
      input.required = true;
      input.min = meta.options.from;
      input.max = meta.options.to;
    }
    const form = element("form");
    const confirmation = element("section");
    confirmation.setAttribute("aria-labelledby", "archive-note-preview-title");
    const previewButton = element("button", "Preview assignment");
    previewButton.type = "submit";
    previewButton.className = "button button-primary";
    const empty = element("p");
    const validRange = () => from.validity.valid && to.validity.valid && from.value <= to.value;
    const contains = note => note.date >= from.value && note.date <= to.value;
    const noteTitle = note => [note.date, note.lessonTitle].filter(Boolean).join(" · ");
    const groupLabel = ({id, name}) => [name, id !== name ? id : ""].filter(Boolean).join(" · ");
    const groups = [];
    form.append(actions(fromLabel, toLabel), empty);

    function update() {
      confirmation.replaceChildren();
      status();
      let visible = false, selected = false, hasDestination = true;
      const valid = validRange();
      for (const group of groups) {
        const included = group.choices.filter(({note}) => contains(note));
        group.panel.hidden = !valid || !included.length;
        visible ||= Boolean(included.length);
        group.choices.forEach(({note, row, input}) => {
          row.hidden = !contains(note);
          if (valid && row.hidden) input.checked = false;
        });
        const count = included.filter(({input}) => input.checked).length;
        group.all.checked = count > 0 && count === included.length;
        group.all.indeterminate = count > 0 && count < included.length;
        if (count) {
          selected = true;
          hasDestination &&= Boolean(group.destination.value);
        }
      }
      empty.hidden = valid && visible;
      empty.textContent = valid ? "No archived lessons with notes in this date range." : "Choose an ordered date range within this archive.";
      previewButton.disabled = !valid || !selected || !hasDestination;
    }

    function makePreview(changes) {
      if (!form.reportValidity()) return;
      confirmation.replaceChildren();
      return run(async (current) => {
        const {entries, ...plan} = await call("archiveNotePreview", {archiveId: meta.id, from: from.value, to: to.value, changes});
        if (!current()) return;
        const heading = element("h4", "Preview note assignment");
        heading.id = "archive-note-preview-title";
        heading.tabIndex = -1;
        const list = element("ul");
        for (const entry of entries) {
          const {classId, className, destination, previous, status} = entry;
          const source = groupLabel({id: classId, name: className});
          const route = status === "remove" ? source + " · Remove link to " + groupLabel(previous)
            : !destination ? source + " · Link already removed"
              : source + " → " + groupLabel(destination);
          const row = element("li");
          row.append(element("strong", route), element("div", noteTitle(entry)));
          if (status === "unchanged" && destination) row.append(element("div", "Already assigned"));
          if (status === "move") row.append(element("div", "Move from " + groupLabel(previous) + " to " + groupLabel(destination)));
          list.append(row);
        }
        const apply = button("Apply assignment", () => run(async (stillOpen) => {
          try {
            await call("archiveNoteCommit", plan);
          } catch (error) {
            if (/after the preview|no longer available|active destination/.test(error.message)) confirmation.replaceChildren();
            throw error;
          }
          if (!stillOpen()) return;
          try {
            await loadData(stillOpen);
            if (!stillOpen()) return;
            const saved = await call("archiveNoteChoices", {archiveId: meta.id});
            if (!stillOpen()) return;
            drawNoteAssignments(meta, back, saved, plan);
            status("Lesson note assignments saved.");
          } catch (error) {
            if (isSessionError(error)) throw error;
            if (!stillOpen()) return;
            confirmation.replaceChildren();
            status("Lesson note assignments saved. Reload to see the updated links.", true);
          }
        }), true);
        if (changes.every(([, destination]) => !destination)) apply.textContent = "Apply removal";
        confirmation.replaceChildren(heading, list, apply);
        heading.focus();
        status();
      });
    }

    for (const group of data.groups) {
      const panel = element("fieldset");
      const title = groupLabel(group);
      const [allLabel, all] = checkbox("Select all notes in " + title, false);
      const destinationLabel = element("label", "Assign " + title + " to");
      const destination = element("select");
      destination.setAttribute("aria-label", destinationLabel.textContent);
      for (const group of [{id: "", name: "Choose a group"}, ...data.destinations]) {
        const option = element("option", groupLabel(group));
        option.value = group.id;
        destination.append(option);
      }
      destination.value = group.suggestedDestinationId;
      destinationLabel.append(destination);
      panel.append(element("legend", title), actions(allLabel, destinationLabel));
      const choices = group.notes.map(note => {
        const row = element("div");
        row.className = "archive-note-choice";
        const [label, input] = checkbox(noteTitle(note), false);
        const details = element("details");
        details.append(element("summary", "Read note"));
        appendArchivedNoteFields(details, note);
        row.append(label, details);
        if (note.destination) {
          row.append(actions(element("span", "Assigned to " + groupLabel(note.destination)),
            button("Remove link", () => makePreview([[note.id, ""]]))));
        }
        panel.append(row);
        return {note, row, input};
      });
      all.addEventListener("change", () => {
        const checked = all.checked;
        choices.forEach(({note, input}) => { input.checked = checked && contains(note); });
      });
      groups.push({panel, all, destination, choices});
      form.append(panel);
    }
    form.append(previewButton);
    from.addEventListener("input", update);
    to.addEventListener("input", update);
    form.addEventListener("change", update);
    form.addEventListener("submit", event => {
      event.preventDefault();
      makePreview(groups.flatMap(group => group.choices.filter(({input}) => input.checked)
        .map(({note}) => [note.id, group.destination.value])));
    });
    const heading = element("h3", "Assign lesson notes");
    heading.tabIndex = -1;
    content.replaceChildren(button("Back to Logs", back), heading, element("p", meta.options.name), form, confirmation);
    heading.focus();
    update();
  }

  function drawForm(previous = null) {
    preview = previous;
    mode("new");
    const data = previous?.options || {};
    const form = element("form");
    const [fromLabel, from] = field("From", "date", data.from);
    const [toLabel, to] = field("To", "date", data.to);
    const [nameLabel, name] = field("Archive name (optional)", "text", previous?.enteredName || "");
    from.required = to.required = true;
    name.maxLength = 100;
    const choices = element("fieldset");
    const categoryRow = element("div");
    categoryRow.className = "archive-removal-options";
    choices.append(element("legend", "Remove from active use after archiving"), categoryRow);
    const options = Object.fromEntries(categories.map((category) => {
      const [label, input] = checkbox(category, data.remove?.includes(category));
      categoryRow.append(label);
      return [category, input];
    }));
    const selections = {};
    for (const [category, key] of [["Students", "students"], ["Timetable", "groups"]]) {
      if (!previous?.[key].length) continue;
      const list = element("details");
      list.append(element("summary", "Choose " + category.toLowerCase() + " to remove"));
      const selected = data[key];
      selections[key] = previous[key].map((item) => {
        const label = [item.name, item.group, item.id].filter(Boolean).join(" · ");
        const [wrapper, input] = checkbox(label, selected === null || selected.includes(item.id));
        list.append(wrapper);
        return {id: item.id, input};
      });
      list.hidden = !options[category].checked;
      options[category].addEventListener("change", () => { list.hidden = !options[category].checked; });
      choices.append(list);
    }

    let partial = [];
    if (previous?.partialMonths.length && data.remove.includes("MPR")) {
      const box = element("fieldset");
      box.append(element("legend", "Partially covered monthly reports"));
      box.append(element("p", "Checked months also remove their whole-month setup and reviewed answers. Dated activities follow the selected dates."));
      partial = previous.partialMonths.map((month) => {
        const [wrapper, input] = checkbox("Remove monthly records for " + month, data.partialMonths.includes(month));
        box.append(wrapper);
        return {id: month, input};
      });
      choices.append(box);
    }

    function ids(items) { return items ? items.filter(({input}) => input.checked).map(({id}) => id) : null; }
    const refresh = element("button", "Preview archive");
    refresh.type = "submit";
    refresh.className = "button button-primary";
    const action = previous && button("Archive", () => commit(previous), true);
    if (action) action.disabled = Boolean(previous.problems.length);
    form.append(element("p", "Every archive saves all four categories in the current Google Sheet. Both dates are included. Student and timetable snapshots show the state at capture time."),
      actions(fromLabel, toLabel, nameLabel), choices, actions(refresh, ...(action ? [action] : [])));
    form.addEventListener("input", () => {
      if (!action) return;
      action.disabled = true;
      status("Selections changed. Preview the archive again.");
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = {from: from.value, to: to.value, name: name.value,
        remove: categories.filter((category) => options[category].checked),
        students: ids(selections.students), groups: ids(selections.groups), partialMonths: ids(partial)};
      run(async (current) => {
        const result = await call("archivePreview", {options: input});
        if (!current()) return;
        status("Review the saved and removed records before archiving.");
        drawForm({...result, enteredName: input.name});
      });
    });
    content.replaceChildren(element("h3", "Create archive"), form);
    if (previous) drawPreview(previous);
  }

  function drawPreview(data) {
    const table = element("table");
    table.className = "archive-preview";
    const head = table.createTHead().insertRow();
    ["Google Sheet tab", "Saved in archive", "Removed from active use"].forEach((text) => {
      const th = element("th", text);
      th.scope = "col";
      head.append(th);
    });
    const body = table.createTBody();
    Object.entries(data.counts).forEach(([name, count]) => {
      const row = body.insertRow();
      row.insertCell().textContent = name;
      row.insertCell().textContent = count.saved;
      row.insertCell().textContent = count.removed + (count.deactivated ? " removed · " + count.deactivated + " made inactive" : "");
    });
    content.append(element("h3", "Preview"), table, element("p", data.attendanceMarks + " individual attendance marks."));
    if (data.retainedMprLessons) content.append(element("p",
      data.retainedMprLessons + " active MPR lesson entries will continue to use their saved archive evidence."));
    if (data.retainedGroupReferences) content.append(element("p",
      data.retainedGroupReferences + " retained lesson, checklist or attendance rows still reference selected groups."));
    if (data.studentsNeedingGroup.length) {
      const detail = element("details");
      detail.append(element("summary", data.studentsNeedingGroup.length + " students will need an active group"));
      const list = element("ul");
      data.studentsNeedingGroup.forEach((name) => list.append(element("li", name)));
      detail.append(list);
      content.append(detail);
    }
    if (data.unresolvedNames) content.append(element("p", data.unresolvedNames + " student IDs have no roster identity. Saved attendance names and IDs are retained."));
    if (data.problems.length) {
      const list = element("ul");
      list.className = "dialog-error";
      data.problems.forEach((problem) => list.append(element("li", problem)));
      content.append(list);
    }
  }

  function commit(meta) {
    return run(async (current) => {
      const saved = await call("archiveCommit", {id: meta.id, options: meta.options, digest: meta.digest});
      if (!current()) return;
      catalog = [saved, ...catalog.filter((entry) => entry.id !== saved.id)];
      const rows = Object.values(saved.counts);
      const total = (key) => rows.reduce((sum, row) => sum + row[key], 0);
      drawCatalog();
      status("Archive complete. " + total("saved") + " source rows saved, " + total("removed") + " removed" +
        (total("deactivated") ? ", " + total("deactivated") + " timetable rows made inactive" : "") +
        ". Google Sheet tab: " + saved.sheet + (saved.warning ? ". " + saved.warning : ""));
      try { await loadData(); }
      catch (error) {
        if (isSessionError(error)) handleError(error);
        else status("Archive complete in " + saved.sheet + ". Reload the dashboard to update your active view.", true);
      }
    });
  }

  function showCatalog() {
    globalThis.DashboardRestore?.closeArchive();
    content.hidden = message.hidden = false;
  }

  function openRestore(id) {
    content.hidden = message.hidden = true;
    return DashboardRestore.openArchive(id);
  }

  async function showTarget(id, query) {
    showCatalog();
    await list();
    if (id && target?.id === id && !page.hidden && catalog.some((entry) => entry.id === id)) await browse(id, "Logs", 0, query);
  }

  function syncRoute() {
    const active = location.hash === "#archive" && Boolean(state.token);
    if (active === !page.hidden) return;
    page.hidden = !active;
    $("#dashboard-main").hidden = $("#dashboard-topbar").hidden = active;
    if (active) {
      previousTitle = document.title;
      document.title = "Archive · Teaching Dashboard";
      $("#archive-title").focus();
      window.scrollTo(0, 0);
      return showTarget(target?.id, target?.query);
    }
    document.title = previousTitle;
    generation++;
    busy = false;
    page.removeAttribute("aria-busy");
    showCatalog();
    if (state.token) $("#archive-open").focus();
  }

  function open(id, query = "") {
    if (!state.token) return;
    target = {id, query};
    if (location.hash !== "#archive") history.pushState({fromDashboard: true}, "", "#archive");
    if (!page.hidden) return showTarget(id, query);
    return syncRoute();
  }

  function back(event) {
    event.preventDefault();
    if (history.state?.fromDashboard) history.back();
    else {
      history.replaceState(null, "", location.pathname + location.search);
      syncRoute();
    }
  }

  function reset() {
    generation++;
    busy = false;
    target = preview = null;
    catalog = [];
    studentSelections.clear();
    content.replaceChildren();
    page.removeAttribute("aria-busy");
    showCatalog();
  }

  $("#archive-open").addEventListener("click", () => open());
  $("#archive-close").addEventListener("click", back);
  $("#archive-new").addEventListener("click", () => { showCatalog(); status(); drawForm(preview); });
  $("#archive-browse").addEventListener("click", () => { showCatalog(); list(); });
  window.addEventListener("hashchange", syncRoute);
  window.addEventListener("popstate", syncRoute);
  syncRoute();
  return {open, reset, syncRoute};
})();
