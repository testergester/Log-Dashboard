function restoreMeetingKey_(row) {
  return JSON.stringify([row[0], row[1]]);
}

function restoreHistoricalPlan_(state, archived, options, active, reopened) {
  const names = [DASHBOARD.logs, DASHBOARD.checklists, DASHBOARD.studentRecords];
  const matches = new Map(options.mapped);
  const excluded = new Set(options.excluded);
  const selectedMpr = options.mpr === null ? null : new Set(options.mpr);
  const selectedMeetings = options.meetings === null ? null : new Set(options.meetings);
  const lookups = {};
  const bundles = new Map();
  const indexed = new Set();
  const within = function(date) { return date >= state.range.from && date <= state.range.to; };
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
    if (!within(date) || selectedMeetings && !selectedMeetings.has(key)) return;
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
    if (['lesson', 'activity'].includes(parts[0])) {
      const date = parts[0] === 'lesson' ? parts[2] : JSON.parse(row.display[2]).date;
      if (!within(date)) return;
    }
    if (state.range.narrowed && ['month', 'answer'].includes(parts[0]) &&
        (!within(parts[1] + '-01') || !within(archiveMonthEnd_(parts[1])))) return;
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

  const links = studentIdLinksFromRows_(state.tables[DASHBOARD.studentIdLinks].rows.map(function(row) { return row.display; }));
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

  requested.forEach(function(group, id) {
    const original = archivedStudents.get(id);
    const label = original?.display[1] || id;
    if (currentStudentId_(links, id) !== id) {
      state.conflict('student:' + id, label + ' was transferred after this archive. Choose their current destination in the student restore option.');
      return;
    }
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
      state.conflict('student:' + id, label + ' currently belongs to ' + existing[0].display[3] +
        '. Review the assignment or deselect this class roster.');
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

function transferredStudentId_(id, classId, className) {
  const standard = /^ST-/i.test(id);
  const last = id.lastIndexOf('-');
  const suffix = last < 0 ? id : id.slice(last + 1);
  const opaque = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?:-\d+)?$/i.test(classId);
  const prefixSource = opaque ? className : classId;
  const prefix = String(prefixSource || '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '');
  if (!prefix || !/^[a-z0-9_.]+$/i.test(suffix)) return '';
  if (standard) return id.slice(0, 3) + prefix.toUpperCase() + '-' + suffix;
  const oldPrefix = last < 0 ? id : id.slice(0, last);
  const replacement = oldPrefix === oldPrefix.toLowerCase() ? prefix.toLowerCase() : prefix;
  return replacement + '-' + suffix;
}

function restoreStudentTransfers_(state, archived, selections, groups, archivedIdentities) {
  if (!selections.length) return;
  const students = DASHBOARD.students, memberships = DASHBOARD.enrollments, linkName = DASHBOARD.studentIdLinks;
  const current = state.tables[students];
  const roster = state.tables[memberships].rows;
  const linkTable = state.tables[linkName];
  if (JSON.stringify(linkTable.headers) !== JSON.stringify(DASHBOARD.studentIdLinkHeaders)) {
    throw new Error('Review the headers in Student ID Links before restoring students.');
  }
  const links = studentIdLinksFromRows_(linkTable.rows.map(function(row) { return row.display; }));
  const original = archived[students];
  const archivedById = rowsByStudentId_(original.rows);
  const activeById = rowsByStudentId_(current.rows);
  const blocked = new Set();
  (state.tables[DASHBOARD.archivedStudents]?.rows || []).forEach(function(row) {
    if (row.display[0]) blocked.add(row.display[0]);
    JSON.parse(row.display[3] || '[]').forEach(function(id) { blocked.add(id); });
  });
  const used = new Set(Array.from(links.keys()).concat(Array.from(links.values()), roster.map(function(row) { return row.display[1]; }),
    original.rows.map(function(row) { return row.display[0]; }), current.rows.map(function(row) { return row.display[0]; }),
    archivedIdentities.map(function(student) { return student.id; }), Array.from(blocked)));
  (state.tables[DASHBOARD.studentRecords]?.rows || []).forEach(function(row) { used.add(row.display[3]); });
  state.tables[DASHBOARD.checklists].rows.forEach(function(row) {
    if (!row.display[4]) return;
    parseChecklistJson_(row.display[4], row.display[0], row.display[1], row.display[2]).records.forEach(function(record) {
      used.add(record.studentId);
    });
  });

  const claimed = new Set(), processed = new Set();
  selections.forEach(function(selection) {
    const [oldId, destination] = selection;
    const captured = archivedById.get(oldId) || [];
    const name = captured[0]?.display[1] || oldId;
    const key = 'student:' + oldId;
    if (captured.length !== 1 || !groups.has(destination)) {
      state.conflict(key, captured.length !== 1 ? 'Review the archived ID for ' + name + '.' : 'Choose an active class for ' + name + '.');
      return;
    }
    const canonical = currentStudentId_(links, oldId);
    const activeRows = activeById.get(canonical) || [];
    const active = activeRows[0];
    const former = active?.display[3] || captured[0].display[3];
    const target = destination === former ? canonical : transferredStudentId_(oldId, destination, groups.get(destination));
    const currentMemberships = roster.filter(function(row) {
      return currentStudentId_(links, row.display[1]) === canonical && restoreEnrollmentActive_(row.display, state.date);
    });
    if (!target || processed.has(canonical) || activeRows.length > 1 || currentMemberships.length > 1) {
      state.conflict(key, name + ' has an unsupported student ID or duplicate student and membership selections.');
      return;
    }
    processed.add(canonical);
    if (blocked.has(canonical) || blocked.has(target) ||
        target !== canonical && used.has(target) && currentStudentId_(links, target) !== canonical || claimed.has(target)) {
      state.conflict(key, name + ' cannot use ' + target + ' because the ID is already assigned or separately archived.');
      return;
    }
    if (!active && currentMemberships.length) {
      state.conflict(key, name + ' has an active membership without a student record. Review the roster first.');
      return;
    }
    claimed.add(target);
    if (!active) {
      const cells = restorePlaceCells_(original, current, captured[0], state.nextRow(students));
      cells[current.headers.indexOf('Student ID')] = restoreCell_(target);
      cells[current.headers.indexOf('Official Group ID')] = restoreCell_(destination);
      cells[current.headers.indexOf('Updated at')] = restoreCell_(state.timestamp);
      state.append(students, cells);
      state.notice('Restore student', students, name + ' · ' + oldId + ' → ' + target + ' · ' + groups.get(destination));
    } else if (former !== destination || canonical !== target) {
      state.patch(students, active.row, {'Student ID': target, 'Official Group ID': destination, 'Updated at': state.timestamp});
      state.notice('Transfer student', students, name + ' · ' + canonical + ' → ' + target + ' · ' + groups.get(destination));
    }
    if (canonical !== target) {
      linkTable.rows.filter(function(row) { return currentStudentId_(links, row.display[0]) === canonical; }).forEach(function(row) {
        if (row.display[1] !== target) state.patch(linkName, row.row, {'Current Student ID': target, 'Changed at': state.timestamp});
      });
      if (!links.has(canonical)) state.append(linkName, [canonical, target, state.timestamp].map(restoreCell_));
    }
    const membership = currentMemberships[0];
    if (membership?.display[0] === destination && membership.display[1] === target) {
      state.notice('Skip existing', memberships, name + ' · ' + groups.get(destination));
      return;
    }
    if (membership) {
      state.patch(memberships, membership.row, {'Left on': state.date, 'Active': false, 'Updated at': state.timestamp});
      state.notice('End membership', memberships, name + ' · ' + membership.display[0]);
    }
    const values = {'Class ID': destination, 'Student ID': target, 'Joined on': state.date, 'Active': true, 'Updated at': state.timestamp};
    state.append(memberships, state.tables[memberships].headers.map(function(header) { return restoreCell_(values[header]); }));
    state.notice('Start membership', memberships, name + ' · ' + groups.get(destination));
  });
}

function rowsByStudentId_(rows) {
  const index = new Map();
  rows.forEach(function(row) {
    const id = row.display[0];
    if (!id) return;
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(row);
  });
  return index;
}
