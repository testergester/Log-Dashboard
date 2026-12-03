function restoreMeetingKey_(row) {
  return JSON.stringify([row[0], row[1]]);
}

function restoreHistoricalPlan_(state, archived, options, active, reopened) {
  const names = [DASHBOARD.logs, DASHBOARD.checklists, DASHBOARD.studentRecords];
  const matches = new Map(options.mapped);
  const excluded = new Set(options.excluded);
  const selectedMpr = options.mpr === null ? null : new Set(options.mpr);
  const lookups = {};
  const bundles = new Map();
  const indexed = new Set();
  const eligible = function(id) {
    return options.mode !== 'current' || active.has(id) || active.has(matches.get(id));
  };
  matches.forEach(function(to, from) {
    if (!active.has(to)) state.conflict('class:' + from, 'The mapped class for ' + from + ' must be active.');
  });
  function keyFor(name, row) {
    if (name === MPR_SHEET) return row[0];
    if (name === DASHBOARD.studentRecords) return JSON.stringify(row.slice(0, 4));
    return restoreMeetingKey_(row);
  }
  function addRecord(name, row, bundle, label) {
    const table = state.tables[name];
    if (!lookups[name]) {
      lookups[name] = new Map();
      table.rows.forEach(function(item) {
        const key = keyFor(name, item.display);
        if (!lookups[name].has(key)) lookups[name].set(key, []);
        lookups[name].get(key).push(item);
      });
    }
    const key = keyFor(name, row.display);
    const live = lookups[name].get(key) || [];
    const cells = restorePlaceCells_(archived[name], table, row, live[0]?.row || state.nextRow(name));
    const unique = name + '|' + key;
    if (indexed.has(unique) || live.length > 1 ||
        (live.length && restoreRowHash_(live[0].cells) !== restoreRowHash_(cells))) {
      state.conflict(bundle, label + ' has a conflicting or duplicate record in ' + name + '.', true);
      return;
    }
    indexed.add(unique);
    if (live.length) state.notice('Skip existing', name, label);
    else {
      state.append(name, cells);
      state.notice('Restore', name, label);
    }
  }
  names.forEach(function(name) {
    (archived[name]?.rows || []).forEach(function(row) {
      const key = restoreMeetingKey_(row.display);
      if (!bundles.has(key)) bundles.set(key, []);
      bundles.get(key).push([name, row]);
    });
  });
  bundles.forEach(function(items, key) {
    const [id, date] = JSON.parse(key);
    const bundle = 'meeting:' + key, label = id + ' · ' + date;
    if (reopened?.meetings.has(key)) {
      state.notice('Already restored', DASHBOARD.logs, label);
      return;
    }
    if (!eligible(id) || excluded.has(bundle)) {
      state.notice('Keep archived', DASHBOARD.logs, label);
      return;
    }
    const previous = state.conflicts.length;
    const attendance = state.tables[DASHBOARD.checklists].rows.filter(function(row) { return restoreMeetingKey_(row.display) === key; });
    const linked = items.find(function(item) { return item[0] === DASHBOARD.checklists; });
    const marks = items.filter(function(item) { return item[0] === DASHBOARD.studentRecords; });
    if (marks.length && !linked && (attendance.length !== 1 ||
        !marks.some(function(item) { return item[1].display[2] === attendance[0].display[2]; }))) {
      state.conflict(bundle, label + ' has attendance marks with no matching checklist revision.', true);
      return;
    }
    items.forEach(function(item) { addRecord(item[0], item[1], bundle, label); });
    if (previous === state.conflicts.length) state.meetings.push(key);
  });
  (archived[MPR_SHEET]?.rows || []).forEach(function(row) {
    const key = row.display[0];
    const bundle = 'mpr:' + key;
    if (reopened?.mpr.has(key)) return;
    if (excluded.has(bundle) || (selectedMpr && !selectedMpr.has(key))) return;
    const parts = key.split('|');
    if (parts[0] === 'lesson' && (!eligible(parts[1]) || excluded.has('meeting:' + JSON.stringify(parts.slice(1, 3))))) return;
    if (options.mode === 'current' && ['month', 'answer'].includes(parts[0]) && !selectedMpr) return;
    const previous = state.conflicts.length;
    addRecord(MPR_SHEET, row, bundle, key);
    if (previous === state.conflicts.length) state.mpr.push(key);
  });
}

function restoreEnrollmentActive_(row, date) {
  return String(row[4]).toLowerCase() !== 'false' && (!row[2] || row[2] <= date) && (!row[3] || row[3] > date);
}

function restoreRosterPlan_(state, archived, options, groups) {
  const studentName = DASHBOARD.students, enrollmentName = DASHBOARD.enrollments;
  const roster = state.tables[enrollmentName].rows;
  const accounts = state.tables[studentName];
  const originals = archived[studentName];
  const archivedStudents = new Map(originals.rows.map(function(row) { return [row.display[0], row]; }));
  const requested = new Map();
  const activeMemberships = roster.filter(function(row) { return restoreEnrollmentActive_(row.display, state.date); });

  if (options.mode === 'students') {
    options.students.forEach(function(item) {
      const row = archivedStudents.get(item[0]);
      if (row?.action !== 'Remove') state.conflict('student:' + item[0], 'This student was outside the archive’s roster removal.');
      else requested.set(item[0], item[1] || row.display[3]);
    });
  } else {
    options.rosters.forEach(function(item) {
      const [group, policy] = item;
      if (!groups.has(group) || !['keep', 'replace'].includes(policy)) {
        state.conflict('roster:' + group, 'Choose an active archived class and a roster policy for ' + group + '.');
        return;
      }
      const oldMembers = new Set(archived[enrollmentName].rows.filter(function(row) {
        return row.display[0] === group && restoreEnrollmentActive_(row.display, state.archiveDate) &&
          archivedStudents.get(row.display[1])?.display[3] === group;
      }).map(function(row) { return row.display[1]; }));
      oldMembers.forEach(function(id) { requested.set(id, group); });
      if (policy === 'replace') {
        activeMemberships.filter(function(row) { return row.display[0] === group && !oldMembers.has(row.display[1]); }).forEach(function(row) {
          state.patch(enrollmentName, row.row, {'Left on': state.date, 'Active': false, 'Updated at': state.timestamp});
          state.notice('End membership', enrollmentName, row.display[1] + ' · ' + group);
        });
      }
    });
  }

  requested.forEach(function(group, id) {
    const original = archivedStudents.get(id);
    const label = original?.display[1] || id;
    const memberships = activeMemberships.filter(function(row) { return row.display[1] === id; });
    const existing = accounts.rows.filter(function(row) { return row.display[0] === id; });
    if (!original || !groups.has(group)) {
      state.conflict('student:' + id, 'Choose an active class for ' + label + '.');
      return;
    }
    if (existing.length > 1 || memberships.length > 1) {
      state.conflict('student:' + id, label + ' has duplicate current student or membership rows.');
      return;
    }
    if (existing[0] && (existing[0].display[3] !== group || memberships.some(function(row) { return row.display[0] !== group; }))) {
      if (options.mode === 'rollback') state.conflict('student:' + id, label + ' currently belongs to ' + existing[0].display[3] +
        '. Review the assignment or deselect this class roster.');
      else state.notice('Keep current assignment', studentName, label + ' · ' + existing[0].display[3]);
      return;
    }
    if (!existing[0]) {
      if (memberships.length || state.tables[DASHBOARD.archivedStudents]?.rows.some(function(row) {
        return row.display[0] === id || JSON.parse(row.display[3] || '[]').includes(id);
      })) {
        state.conflict('student:' + id, label + ' has a separate student archive or an existing membership. Review it before restoring.');
        return;
      }
      const row = restorePlaceCells_(originals, accounts, original, state.nextRow(studentName));
      row[accounts.headers.indexOf('Official Group ID')] = restoreCell_(group);
      row[accounts.headers.indexOf('Updated at')] = restoreCell_(state.timestamp);
      state.append(studentName, row);
      state.notice('Restore student', studentName, label + ' · ' + groups.get(group));
    }
    if (memberships.length) {
      state.notice('Skip existing', enrollmentName, label + ' · ' + groups.get(group));
      return;
    }
    const byHeader = {'Class ID': group, 'Student ID': id, 'Joined on': state.date, 'Left on': '', 'Active': true, 'Updated at': state.timestamp};
    const cells = state.tables[enrollmentName].headers.map(function(name) { return restoreCell_(byHeader[name]); });
    state.append(enrollmentName, cells);
    state.notice('Start membership', enrollmentName, label + ' · ' + groups.get(group));
  });
}
