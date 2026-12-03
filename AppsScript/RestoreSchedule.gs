function restoreTimetableRowKey_(headers, row) {
  return JSON.stringify([row[headers.indexOf('Class ID')], Number(row[headers.indexOf('Weekday')])]);
}

function restoreFreshTimetable_(book) {
  const data = Sheets.Spreadsheets.Values.get(book.getId(), "'" + DASHBOARD.timetable + "'", {valueRenderOption: 'FORMATTED_VALUE'}).values || [];
  const headers = data[0] || [];
  const columns = DASHBOARD.timetableHeaders.map(function(header) { return headers.indexOf(header); });
  return data.slice(1).map(function(row) { return columns.map(function(index) { return row[index] ?? ''; }); });
}

function restoreClass_(headers, display) {
  const row = DASHBOARD.timetableHeaders.map(function(name) { return display[headers.indexOf(name)] || ''; });
  if (!row[0]) return null;
  return {id: row[0], name: row[1], active: String(row[7]).toLowerCase() !== 'false',
    meetings: classMeetingsFromRow_(row),
    signature: JSON.stringify([row[0], row[1], row[2], classMeetingsFromRow_(row)])};
}

function restoreScheduleRows_(table) {
  return table.rows.flatMap(function(row) {
    const entry = restoreClass_(table.headers, row.display);
    return entry ? [Object.assign(entry, row)] : [];
  });
}

function restoreActiveGroups_(schedule) {
  return new Map(schedule.filter(function(row) { return row.active; }).map(function(row) { return [row.id, row.name]; }));
}

function restoreScheduleLabel_(entry) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return entry.name + ' · ' + entry.meetings.map(function(meeting) {
    return days[meeting.weekday - 1] + ' ' + meeting.start + '–' + meeting.end;
  }).join(', ');
}

function restoreScheduleOverlap_(entry, candidate) {
  return entry.meetings.some(function(a) {
    return candidate.meetings.some(function(b) {
      return Number(a.weekday) === Number(b.weekday) && (a.start < b.end && b.start < a.end ||
        a.shift && a.shift === b.shift && Number(a.periodNumber) > 0 && Number(a.periodNumber) === Number(b.periodNumber));
    });
  });
}

function restoreSingleSlot_(table, row, meeting) {
  const index = table.headers.indexOf('Additional meetings JSON');
  const values = {'Weekday': meeting.weekday, 'Start time': meeting.start, 'End time': meeting.end, 'Room': meeting.room,
    'Additional meetings JSON': '[]', 'Shift': meeting.shift, 'Period': meeting.periodNumber, 'Time range': meeting.timeRange,
    'Type': meeting.type, 'Grade': meeting.grade, 'Hours': meeting.hours};
  if (index < 0 && row.meetings.length > 1) throw new Error('The archived timetable has no additional-meetings column.');
  const cells = row.cells.slice(), display = row.display.slice(), formulas = row.formulas.slice();
  Object.entries(values).forEach(function(entry) {
    const column = table.headers.indexOf(entry[0]);
    if (column < 0) return;
    cells[column] = restoreCell_(entry[1]);
    display[column] = String(entry[1] ?? '');
    formulas[column] = '';
  });
  return Object.assign({}, row, restoreClass_(table.headers, display), {cells: cells, display: display, formulas: formulas});
}

function restoreSchedulePlan_(state, archived, options) {
  const name = DASHBOARD.timetable;
  const table = state.tables[name];
  const current = restoreScheduleRows_(table);
  const captured = restoreScheduleRows_(archived).filter(function(row) { return row.active; });
  const selected = new Set(options.slots);
  const target = options.mode === 'rollback' ? captured : captured.flatMap(function(row) {
    const meetings = row.meetings.filter(function(_, index) { return selected.has(row.row + ':' + index); });
    if (selected.has(String(row.row)) || meetings.length === row.meetings.length) return [row];
    return meetings.map(function(meeting) { return restoreSingleSlot_(archived, row, meeting); });
  });
  if (options.mode === 'slots' && !target.length) state.conflict('schedule', 'Choose at least one archived timetable slot.');
  const targetSignatures = new Set(target.map(function(row) { return row.signature; }));
  const working = [];
  current.filter(function(row) { return row.active; }).forEach(function(row) {
    if (options.mode === 'rollback' && !targetSignatures.has(row.signature)) {
      state.patch(name, row.row, {'Active': false, 'Updated at': state.timestamp});
      state.notice('Deactivate', name, restoreScheduleLabel_(row));
    } else working.push(row);
  });
  target.forEach(function(row) {
    const label = restoreScheduleLabel_(row);
    if (working.some(function(currentRow) { return currentRow.signature === row.signature; })) {
      state.notice('Skip existing', name, label);
      return;
    }
    const overlapping = working.find(function(candidate) { return restoreScheduleOverlap_(row, candidate); });
    if (overlapping) {
      state.conflict('slot:' + row.row, label + ' overlaps ' + restoreScheduleLabel_(overlapping) + '.');
      return;
    }
    const inactive = current.find(function(candidate) { return !candidate.active && candidate.signature === row.signature; });
    if (inactive) {
      state.patch(name, inactive.row, {'Active': true, 'Updated at': state.timestamp});
    } else {
      const cells = restorePlaceCells_(archived, table, row, state.nextRow(name));
      cells[table.headers.indexOf('Updated at')] = restoreCell_(state.timestamp);
      state.append(name, cells);
    }
    working.push(row);
    state.notice(inactive ? 'Reactivate' : 'Add', name, label);
  });
  if (options.mode === 'rollback') {
    const active = restoreActiveGroups_(working);
    const retired = new Set(current.filter(function(row) { return row.active && !active.has(row.id); }).map(function(row) { return row.id; }));
    state.tables[DASHBOARD.enrollments].rows.filter(function(row) {
      return retired.has(row.display[0]) && restoreEnrollmentActive_(row.display, state.date);
    }).forEach(function(row) {
      state.notice('Membership kept in inactive class', DASHBOARD.enrollments, row.display[1] + ' · ' + row.display[0]);
    });
  }
  return working;
}

function restoreImportPlan_(state, payload) {
  const name = DASHBOARD.timetable;
  const table = state.tables[name];
  const before = restoreScheduleRows_(table);
  const affected = new Map();
  payload.changes.forEach(function(change) {
    const available = table.rows.filter(function(row) { return restoreTimetableRowKey_(table.headers, row.display) === change.key; });
    const matches = available.filter(function(row) {
      return change.columns.every(function(cell) {
        const index = table.headers.indexOf(cell.name);
        return index >= 0 && table.headers.lastIndexOf(cell.name) === index &&
          restoreRowHash_([row.cells[index]]) === restoreRowHash_([cell.after]);
      });
    });
    const [id, day] = JSON.parse(change.key);
    if (matches.length !== 1 || affected.has(matches[0].row)) {
      state.conflict('import:' + change.row, 'Timetable entry for ' + id + ' (weekday ' + day + ') was edited, moved to another class or duplicated.');
      return;
    }
    const row = matches[0];
    const display = row.display.slice();
    const cells = row.cells.slice();
    if (change.added) {
      state.patch(name, row.row, {'Active': false, 'Updated at': state.timestamp});
      display[table.headers.indexOf('Active')] = 'FALSE';
      state.notice('Deactivate', name, restoreScheduleLabel_(restoreClass_(table.headers, row.display)));
    } else {
      const request = change.columns.map(function(cell) {
        const index = table.headers.indexOf(cell.name);
        const original = cell.beforeFormula ? Object.assign({}, cell.before, {
          userEnteredValue: {formulaValue: restoreFormulaAt_(cell.beforeFormula, row.row, index + 1)},
        }) : cell.before;
        cells[index] = original;
        display[index] = cell.beforeDisplay;
        return [index, original];
      });
      state.write(name, row.row, request);
      state.notice('Restore', name, restoreScheduleLabel_(restoreClass_(table.headers, display)));
    }
    affected.set(row.row, restoreClass_(table.headers, display));
  });
  const after = before.map(function(row) { return Object.assign({}, row, affected.get(row.row)); });
  const active = after.filter(function(row) { return row.active; });
  for (let index = 0; index < active.length; index++) {
    const entry = active[index];
    active.slice(index + 1).forEach(function(other) {
      if ((affected.has(entry.row) || affected.has(other.row)) && restoreScheduleOverlap_(entry, other)) {
        const oldEntry = before.find(function(row) { return row.row === entry.row; });
        const oldOther = before.find(function(row) { return row.row === other.row; });
        if (oldEntry.active && oldOther.active && restoreScheduleOverlap_(oldEntry, oldOther) &&
            oldEntry.signature === entry.signature && oldOther.signature === other.signature) return;
        state.conflict('overlap:' + entry.row + ':' + other.row,
          restoreScheduleLabel_(entry) + ' would overlap ' + restoreScheduleLabel_(other) + '.');
      }
    });
  }
  const activeIds = restoreActiveGroups_(after);
  const retiring = new Set(before.filter(function(row) { return row.active && !activeIds.has(row.id); }).map(function(row) { return row.id; }));
  const students = state.tables[DASHBOARD.students].rows;
  const roster = state.tables[DASHBOARD.enrollments].rows;
  const logs = state.tables[DASHBOARD.logs].rows;
  const attendance = state.tables[DASHBOARD.checklists].rows;
  retiring.forEach(function(id) {
    if (students.some(function(row) { return row.display[3] === id; }) || roster.some(function(row) {
      return row.display[0] === id && restoreEnrollmentActive_(row.display, state.date);
    })) state.conflict('group:' + id, 'Class ' + id + ' still has students assigned. Resolve their assignments before undoing this import.');
    if (logs.concat(attendance).some(function(row) { return row.display[0] === id; })) {
      state.notice('Keep historical records', DASHBOARD.logs, id);
    }
  });
}
