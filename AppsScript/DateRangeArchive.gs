const DATE_RANGE_ARCHIVE = Object.freeze({
  prefix: 'Archive ',
  sections: ['Students', 'Timetable', 'Logs', 'MPR'],
  columns: ['Source tab', 'Category', 'Archive action', 'Record date', 'Data →'],
  headerRow: 2,
  firstRecord: 3
});

function archiveOptions_(input) {
  input = input || {};
  const from = date_(input.from), to = date_(input.to);
  if (from > to) throw new Error('From must be on or before To.');
  const remove = DATE_RANGE_ARCHIVE.sections.filter(function(section) {
    return Array.isArray(input.remove) && input.remove.includes(section);
  });
  function selection(value) {
    if (value == null) return null;
    if (!Array.isArray(value)) throw new Error('Invalid archive selection.');
    return Array.from(new Set(value.map(String))).sort();
  }
  return {from: from, to: to, name: jsonText_(input.name, 'Archive name', 100, false) || from + ' to ' + to,
    remove: remove, students: remove.includes('Students') ? selection(input.students) : null,
    groups: remove.includes('Timetable') ? selection(input.groups) : null,
    partialMonths: Array.isArray(input.partialMonths) ? Array.from(new Set(input.partialMonths.map(String))).sort() : []};
}

function archiveMonthEnd_(month) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
}

function archiveMonths_(from, to) {
  const months = [];
  for (let month = from.slice(0, 7); month <= to.slice(0, 7);) {
    months.push(month);
    month = new Date(archiveMonthEnd_(month) + 'T12:00:00Z');
    month.setUTCDate(month.getUTCDate() + 1);
    month = month.toISOString().slice(0, 7);
  }
  return months;
}

function archiveHash_(value) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value)));
}

function archivePlan_(spreadsheet, options) {
  const sources = {};
  function source(name, dates, required) {
    const sheet = spreadsheet.getSheetByName(name);
    if (!sheet) {
      if (required) throw new Error(name + ' is missing. Check the dashboard spreadsheet setup.');
      return sources[name] = {headers: [], records: []};
    }
    const width = sheet.getLastColumn();
    const headers = width ? sheet.getRange(1, 1, 1, width).getDisplayValues()[0] : [];
    const records = rowsWithDates_(sheet, dates).map(function(cells, index) {
      return {cells: cells, row: index + 2};
    }).filter(function(record) { return record.cells.some(Boolean); });
    return sources[name] = {sheet: sheet, headers: headers, records: records};
  }

  const within = function(date) { return date >= options.from && date <= options.to; };
  const selectedStudents = options.students === null ? null : new Set(options.students);
  const selectedGroups = options.groups === null ? null : new Set(options.groups);
  const selected = function(ids, id) { return ids === null || ids.has(id); };
  const removes = function(category) { return options.remove.includes(category); };
  const students = source(DASHBOARD.students, [], true);
  const memberships = source(DASHBOARD.enrollments, [2, 3], true);
  const timetable = source(DASHBOARD.timetable, [], true);
  const groupId = timetable.headers.indexOf('Class ID'), groupName = timetable.headers.indexOf('Class name'), active = timetable.headers.indexOf('Active');
  const logs = source(DASHBOARD.logs, [1], true);
  const checklists = source(DASHBOARD.checklists, [1], true);
  const marks = source(DASHBOARD.studentRecords, [1], false);
  const mpr = source(MPR_SHEET, [], false);
  const archivedStudents = source(DASHBOARD.archivedStudents, [], false);
  archivedStudents.records = archivedStudents.records.filter(function(r) { return r.cells.slice(0, 6).some(Boolean); });
  const officialTimetable = source('Official Timetable', [], false);

  const block = [];
  const output = [], changes = [];
  const counts = {};
  function capture(name, category, records, actionFor, dateFor) {
    counts[name] = {category: category, saved: records.length, removed: 0, deactivated: 0};
    if (!sources[name].headers.length) return;
    output.push([name, category, 'Headers', '', ...sources[name].headers]);
    records.forEach(function(record) {
      const action = actionFor ? actionFor(record.cells) : '';
      const date = dateFor ? dateFor(record.cells) : '';
      output.push([name, category, action, date, ...record.cells]);
      if (action) {
        counts[name][action === 'Remove' ? 'removed' : 'deactivated']++;
        changes.push([name, record.row, action, record.cells]);
      }
    });
  }

  const chosenStudents = new Set(students.records.filter(function(record) {
    return removes('Students') && selected(selectedStudents, record.cells[0]);
  }).map(function(record) { return record.cells[0]; }));
  const chosenGroups = new Set(timetable.records.filter(function(record) {
    return removes('Timetable') && String(record.cells[active]).toLowerCase() !== 'false' &&
      selected(selectedGroups, record.cells[groupId]);
  }).map(function(record) { return record.cells[groupId]; }));

  function dated(source, name) {
    return source.records.filter(function(record) {
      let date;
      try { date = date_(record.cells[1]); }
      catch (_) { block.push(name + ' row ' + record.row + ' has an invalid lesson date.'); }
      return date && within(date);
    });
  }
  const datedLogs = dated(logs, DASHBOARD.logs);
  const datedChecklists = dated(checklists, DASHBOARD.checklists);
  const datedMarks = dated(marks, DASHBOARD.studentRecords);
  const retainedMeetings = logs.records.concat(checklists.records, marks.records).filter(function(record) {
    return !removes('Logs') || !within(record.cells[1]);
  });
  const retainedReferences = new Set(retainedMeetings.map(function(record) { return record.cells[0]; }));
  const studentsNeedingGroup = students.records.filter(function(record) {
    return chosenGroups.has(record.cells[3]) && !chosenStudents.has(record.cells[0]);
  });
  studentsNeedingGroup.forEach(function(record) { retainedReferences.add(record.cells[3]); });
  memberships.records.forEach(function(record) {
    if (!chosenStudents.has(record.cells[1])) retainedReferences.add(record.cells[0]);
  });

  const monthSet = new Set(archiveMonths_(options.from, options.to));
  const mprScope = new Map();
  const partialMonths = new Set();
  const retainedMprLessons = [];
  mpr.records.forEach(function(record) {
    const parts = record.cells[0].split('|');
    const type = parts[0];
    let value;
    try { value = JSON.parse(record.cells[2]); }
    catch (_) { block.push('MprRecords row ' + record.row + ' contains invalid JSON.'); return; }
    if (!value || typeof value !== 'object') {
      block.push('MprRecords row ' + record.row + ' contains invalid data.');
      return;
    }
    if (type === 'lesson' || type === 'activity') {
      let date;
      try { date = date_(value.date); }
      catch (_) { block.push('MprRecords row ' + record.row + ' has an invalid activity date.'); return; }
      if (within(date)) mprScope.set(record.cells[0], {date: date, remove: removes('MPR')});
      if (type === 'lesson' && (!within(date) || !removes('MPR'))) {
        retainedReferences.add(value.classId);
        if (within(date) && removes('Logs')) retainedMprLessons.push(record.cells[0]);
      }
    } else if (type === 'month' || type === 'answer') {
      const month = parts[1];
      if (!monthSet.has(month)) return;
      const full = options.from <= month + '-01' && options.to >= archiveMonthEnd_(month);
      if (!full) partialMonths.add(month);
      mprScope.set(record.cells[0], {date: month, remove: removes('MPR') && (full || options.partialMonths.includes(month))});
    } else if (['profile', 'weeklyLoad', 'group'].includes(type)) {
      mprScope.set(record.cells[0], {date: '', remove: false});
    } else {
      block.push('MprRecords row ' + record.row + ' has an unrecognised record type.');
    }
  });

  const studentsToRemove = students.records.filter(function(r) { return chosenStudents.has(r.cells[0]); });
  if (studentsToRemove.some(function(r) { return !r.cells[0]; })) block.push('A selected student has no ID.');
  if (new Set(studentsToRemove.map(function(r) { return r.cells[0].trim(); })).size !== studentsToRemove.length) {
    block.push('Selected students have duplicate IDs.');
  }
  if (chosenGroups.has('')) block.push('A selected timetable row has no group ID.');
  const archiveNames = new Set();
  students.records.concat(archivedStudents.records).forEach(function(r) { if (r.cells[0]) archiveNames.add(r.cells[0]); });
  archivedStudents.records.forEach(function(r) {
    if (!r.cells[3]) return;
    try { JSON.parse(r.cells[3]).forEach(function(id) { archiveNames.add(id); }); }
    catch (_) { block.push('ArchivedStudents row ' + r.row + ' has invalid student IDs.'); }
  });
  datedChecklists.forEach(function(record) {
    const row = record.cells;
    if (!row[4]) return;
    try { parseChecklistJson_(row[4], row[0], row[1], row[2]); }
    catch (_) { block.push('AttendanceChecklists row ' + record.row + ' could not be verified.'); }
  });

  capture(DASHBOARD.students, 'Students', students.records, function(row) { return chosenStudents.has(row[0]) ? 'Remove' : ''; });
  capture(DASHBOARD.enrollments, 'Students', memberships.records, function(row) { return chosenStudents.has(row[1]) ? 'Remove' : ''; });
  capture(DASHBOARD.archivedStudents, 'Students', archivedStudents.records);
  const historical = 'Historical student identities';
  const prior = archiveEvidence_(spreadsheet, 'Dashboard').students.filter(function(student) {
    return !archiveNames.has(student.id);
  });
  sources[historical] = {headers: ['Student ID', 'Name', 'Official group'],
    records: prior.map(function(student) {
      archiveNames.add(student.id);
      return {cells: [student.id, student.name, student.officialGroupId]};
    })};
  if (prior.length) capture(historical, 'Students', sources[historical].records);
  capture(DASHBOARD.timetable, 'Timetable', timetable.records, function(row) {
    if (!chosenGroups.has(row[groupId]) || String(row[active]).toLowerCase() === 'false') return '';
    return retainedReferences.has(row[groupId]) ? 'Deactivate' : 'Remove';
  });
  capture('Official Timetable', 'Timetable', officialTimetable.records);
  const logAction = function() { return removes('Logs') ? 'Remove' : ''; };
  const lessonDate = function(row) { return row[1]; };
  capture(DASHBOARD.logs, 'Logs', datedLogs, logAction, lessonDate);
  capture(DASHBOARD.checklists, 'Logs', datedChecklists, logAction, lessonDate);
  capture(DASHBOARD.studentRecords, 'Logs', datedMarks, logAction, lessonDate);
  capture(MPR_SHEET, 'MPR', mpr.records.filter(function(r) { return mprScope.has(r.cells[0]); }),
    function(row) { return mprScope.get(row[0]).remove ? 'Remove' : ''; },
    function(row) { return mprScope.get(row[0]).date; });
  const attendanceKeys = new Set();
  const attendanceIdentities = new Set();
  datedChecklists.forEach(function(record) {
    const row = record.cells;
    if (!row[4]) return;
    try {
      parseChecklistJson_(row[4], row[0], row[1], row[2]).records.forEach(function(mark) {
        attendanceKeys.add(JSON.stringify([row[0], row[1], mark.studentId]));
        attendanceIdentities.add(mark.studentId);
      });
    } catch (_) { /* Verification error is shown above. */ }
  });
  const legacyRevisions = new Set(datedChecklists.filter(function(r) { return !r.cells[4]; })
    .map(function(r) { return JSON.stringify(r.cells.slice(0, 3)); }));
  datedMarks.forEach(function(record) {
    const row = record.cells;
    if (legacyRevisions.has(JSON.stringify(row.slice(0, 3)))) {
      attendanceKeys.add(JSON.stringify([row[0], row[1], row[3]]));
      attendanceIdentities.add(row[3]);
    }
  });
  const unresolvedNames = Array.from(attendanceIdentities).filter(function(id) { return !archiveNames.has(id); }).length;
  const preview = {options: options, counts: counts, attendanceMarks: attendanceKeys.size,
    partialMonths: Array.from(partialMonths).sort(), retainedMprLessons: retainedMprLessons.length,
    retainedGroupReferences: chosenGroups.size ? retainedMeetings.filter(function(r) { return chosenGroups.has(r.cells[0]); }).length : 0,
    studentsNeedingGroup: studentsNeedingGroup.map(function(r) { return r.cells[1] || r.cells[0]; }),
    students: students.records.filter(function(r) { return r.cells[0]; }).map(function(r) {
      return {id: r.cells[0], name: r.cells[1], group: r.cells[3]};
    }),
    groups: Array.from(new Map(timetable.records.filter(function(r) {
      return r.cells[groupId] && String(r.cells[active]).toLowerCase() !== 'false';
    }).map(function(r) { return [r.cells[groupId], {id: r.cells[groupId], name: r.cells[groupName]}]; })).values()),
    unresolvedNames: unresolvedNames, problems: block};
  // Include inputs used to compute historical reports, even outside the selected dates.
  preview.digest = archiveHash_([options, Object.keys(sources).map(function(name) {
    return [name, sources[name].sheet ? sources[name].sheet.getSheetId() : null,
      sources[name].headers, sources[name].records.map(function(r) { return [r.row, r.cells]; })];
  })]);
  return {preview: preview, sources: sources, output: output, changes: changes, months: Array.from(monthSet)};
}

function archiveLocked_(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return work(spreadsheet_()); }
  finally { lock.releaseLock(); }
}

function archivePreview_(request) {
  return archiveLocked_(function(spreadsheet) {
    const preview = archivePlan_(spreadsheet, archiveOptions_(request.options)).preview;
    preview.id = Utilities.getUuid();
    return preview;
  });
}

function archiveId_(id) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(String(id))) throw new Error('Invalid archive ID.');
  return String(id);
}

function archiveMetadata_(sheet) {
  const cells = sheet.getRange(1, 1, 1, 2).getDisplayValues()[0];
  if (cells[0] !== 'Building' && cells[0] !== 'Complete') return null;
  const meta = JSON.parse(cells[1]);
  if (sheet.getName() !== archiveSheetName_(meta.id, meta.options)) throw new Error('An archive tab was renamed.');
  return Object.assign(meta, {status: cells[0], sheet: sheet.getName(), sheetId: sheet.getSheetId()});
}

function archiveSheetName_(id, options) {
  return DATE_RANGE_ARCHIVE.prefix + options.from + ' to ' + options.to + ' · ' + id;
}

function archiveCatalog_(spreadsheet) {
  return spreadsheet.getSheets().filter(function(sheet) {
    return /^Archive \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2} · [a-f0-9-]{36}$/.test(sheet.getName());
  }).map(archiveMetadata_).filter(Boolean).sort(function(a, b) { return b.created.localeCompare(a.created); });
}

function archiveBrowseRows_(spreadsheet, meta) {
  if (!meta.outputRows) return [];
  return spreadsheet.getSheetByName(meta.sheet)
    .getRange(DATE_RANGE_ARCHIVE.firstRecord, 1, meta.outputRows, meta.width).getDisplayValues();
}

function archiveBrowser_(request) {
  const spreadsheet = spreadsheet_();
  const catalog = archiveCatalog_(spreadsheet);
  if (!request.id) return catalog;
  const meta = catalog.find(function(entry) { return entry.id === archiveId_(request.id); });
  if (!meta || meta.status !== 'Complete') throw new Error('This archive is not ready to browse.');
  if (!DATE_RANGE_ARCHIVE.sections.includes(request.category)) throw new Error('Choose an archive category.');
  const values = archiveBrowseRows_(spreadsheet, meta);
  const studentGroups = request.category === 'Students' ? archiveStudentGroups_(values, meta.headers || {}) : undefined;
  const names = Object.create(null);
  values.forEach(function(row) {
    if (row[2] === 'Headers' || !['Students', 'ArchivedStudents', 'Historical student identities'].includes(row[0]) || !row[4]) return;
    if (!names[row[4]]) names[row[4]] = row[5];
    if (row[0] === 'ArchivedStudents' && row[7]) {
      JSON.parse(row[7]).forEach(function(id) { if (!names[id]) names[id] = row[5]; });
    }
  });
  const words = jsonText_(request.query, 'Search', 150, false).toLowerCase().split(/\s+/).filter(Boolean);
  const matches = values.filter(function(row) {
    if (row[1] !== request.category || row[2] === 'Headers') return false;
    const text = row.concat(names[row[4]] || '', names[row[5]] || '', row[0] === DASHBOARD.studentRecords ? names[row[7]] || '' : '').join(' ').toLowerCase();
    return words.every(function(word) { return text.includes(word); });
  });
  const offset = Math.max(0, Number.isSafeInteger(request.offset) ? request.offset : 0);
  const page = matches.slice(offset, offset + 30);
  const pageNames = {};
  page.forEach(function(row) {
    const id = row[0] === DASHBOARD.studentRecords ? row[7] : row[0] === DASHBOARD.enrollments ? row[5] : '';
    if (id && names[id]) pageNames[id] = names[id];
    if (row[0] === DASHBOARD.checklists && row[8]) {
      JSON.parse(row[8]).records.forEach(function(mark) {
        if (names[mark.studentId]) pageNames[mark.studentId] = names[mark.studentId];
      });
    }
  });
  return {rows: page, headers: meta.headers, names: pageNames, offset: offset, total: matches.length, studentGroups: studentGroups};
}

function archiveStudentGroups_(rows, headers) {
  const groupNames = new Map(), groups = new Map();
  const column = function(tab, label, fallback) {
    const index = (headers[tab] || []).indexOf(label);
    return 4 + (index < 0 ? fallback : index);
  };
  const groupId = column(DASHBOARD.timetable, 'Class ID', 0);
  const groupName = column(DASHBOARD.timetable, 'Class name', 1);
  const studentId = column(DASHBOARD.students, 'Student ID', 0);
  const studentName = column(DASHBOARD.students, 'Name', 1);
  const official = column(DASHBOARD.students, 'Official Group ID', 3);
  rows.forEach(function(row) {
    if (row[0] === DASHBOARD.timetable && row[2] !== 'Headers' && row[groupId] && !groupNames.has(row[groupId])) {
      groupNames.set(row[groupId], row[groupName] || row[groupId]);
    }
  });
  rows.forEach(function(row) {
    if (row[0] !== DASHBOARD.students || row[2] === 'Headers' || !row[studentId] || !row[studentName]) return;
    const id = row[official] || '';
    if (!groups.has(id)) groups.set(id, {id: id, name: groupNames.get(id) || id || 'No class', students: []});
    groups.get(id).students.push({id: row[studentId], name: row[studentName], row: row});
  });
  return Array.from(groups.values()).sort(function(a, b) { return a.name.localeCompare(b.name) || a.id.localeCompare(b.id); });
}

function archiveReportRows_(plan, dashboard, today) {
  if (!plan.sources[MPR_SHEET].sheet) return [];
  if (dashboard.mprError) throw new Error(dashboard.mprError);
  const records = dashboard.mprRecords;
  const output = [];
  plan.months.forEach(function(month) {
    const report = MprModel.report(dashboard, records, month, today);
    output.push(['Monthly report', 'MPR', '', month, 'Summary', JSON.stringify({
      totals: report.totals, confirmed: report.confirmed
    })]);
    report.fields.forEach(function(field) {
      const reviewed = MprModel.get(records, 'answer|' + month + '|' + field.id);
      output.push(['Monthly report', 'MPR', '', month, 'Answer', field.section, field.label,
        reviewed ? reviewed.text : field.text, reviewed && reviewed.source !== field.text ? 'Source changed at capture' : '',
        JSON.stringify(field.sources.map(function(source) { return source.label; }))]);
    });
    report.gaps.forEach(function(gap) {
      output.push(['Monthly report', 'MPR', '', month, 'Review item', gap.text]);
    });
  });
  return output;
}

function archiveEvidenceRows_(plan, dashboard) {
  const options = plan.preview.options;
  if (!options.remove.length) return [];
  const output = [];
  const removed = new Set(plan.changes.filter(function(change) {
    return change[0] === DASHBOARD.logs || change[0] === DASHBOARD.checklists || change[0] === DASHBOARD.studentRecords;
  }).map(function(change) { return JSON.stringify(change[3].slice(0, 2)); }));
  const removedMpr = new Set(plan.changes.filter(function(change) { return change[0] === MPR_SHEET; })
    .map(function(change) { return change[3][0]; }));
  const removedStudents = new Set(plan.changes.filter(function(change) { return change[0] === DASHBOARD.students; })
    .map(function(change) { return change[3][0]; }));
  removedMpr.forEach(function(key) { output.push(['Closed MPR item', '', '', '', key]); });
  const meeting = function(item) { return JSON.stringify([item.classId, item.date]); };
  removed.forEach(function(key) { output.push(['Closed meeting', '', '', JSON.parse(key)[1], key]); });
  function evidence(type, date, value) { output.push([type, '', '', date, JSON.stringify(value)]); }

  const mprRecords = dashboard.mprRecords || [];
  const activeLessonKeys = new Set(mprRecords.filter(function(record) {
    return record.key.startsWith('lesson|') && !removedMpr.has(record.key);
  }).map(function(record) { return record.key; }));
  const usedByMpr = function(item) { return activeLessonKeys.has(MprModel.recordKey(item.classId, item.date)); };
  dashboard.logs.filter(function(log) { return removed.has(meeting(log)) && usedByMpr(log); })
    .forEach(function(log) { evidence('MPR lesson', log.date, log); });
  dashboard.studentRecords.filter(function(mark) { return removed.has(meeting(mark)) && usedByMpr(mark); })
    .forEach(function(mark) { evidence('MPR mark', mark.date, mark); });
  dashboard.students.filter(function(student) { return removedStudents.has(student.id); })
    .forEach(function(student) { evidence('Archived identity', '', student); });
  if (options.remove.includes('Students') || options.remove.includes('Timetable')) {
    plan.months.forEach(function(month) {
      const hasMpr = mprRecords.some(function(record) {
        return !removedMpr.has(record.key) && (record.value.date || record.key.split('|')[1] || '').startsWith(month);
      });
      if (hasMpr) MprModel.groupsFor(dashboard, mprRecords, month).forEach(function(group) {
        evidence('MPR group', month, group);
      });
    });
  }
  return output;
}

function archiveEvidence_(spreadsheet, mode, classId, date) {
  const result = {logs: [], marks: [], students: [], groups: {}, closed: [], closedMpr: []};
  const seen = new Set();
  const restored = restoreEvidenceIndex_(spreadsheet);
  archiveCatalog_(spreadsheet).forEach(function(meta) {
    if (meta.status !== 'Complete' || !meta.evidenceRows) return;
    if (date && (!meta.options.remove.includes('Logs') || date < meta.options.from || date > meta.options.to)) return;
    const sheet = spreadsheet.getSheetByName(meta.sheet);
    sheet.getRange(DATE_RANGE_ARCHIVE.firstRecord + meta.outputRows, 1, meta.evidenceRows, 5).getDisplayValues()
      .forEach(function(row) {
        const reopened = restored.get(meta.id);
        if (row[0] === 'Closed meeting' && reopened?.meetings.has(row[4])) return;
        if (row[0] === 'Closed MPR item' && reopened?.mpr.has(row[4])) return;
        const key = row[0] + '|' + row[3] + '|' + row[4];
        if (seen.has(key)) return;
        seen.add(key);
        if (row[0] === 'Closed meeting') result.closed.push({classId: JSON.parse(row[4])[0], date: row[3], archiveId: meta.id});
        if (row[0] === 'Archived identity') result.students.push(JSON.parse(row[4]));
        if (mode !== 'MPR') return;
        if (row[0] === 'Closed MPR item') result.closedMpr.push(row[4]);
        if (row[0] === 'MPR lesson') result.logs.push(JSON.parse(row[4]));
        if (row[0] === 'MPR mark') result.marks.push(JSON.parse(row[4]));
        if (row[0] === 'MPR group') {
          const group = JSON.parse(row[4]);
          const groups = result.groups[row[3]] || (result.groups[row[3]] = []);
          if (!groups.some(function(item) { return item.id === group.id; })) groups.push(group);
        }
      });
  });
  return date ? result.closed.some(function(meeting) { return meeting.classId === classId && meeting.date === date; }) : result;
}

function requireUnarchivedMeeting_(spreadsheet, classId, date) {
  if (archiveEvidence_(spreadsheet, 'Closed', classId, date)) {
    throw new Error('This meeting was archived. Open Archive to see its saved lesson and attendance.');
  }
}

function archiveAtomicRemovals_(plan, archiveSheetId, created) {
  const requests = [];
  Object.keys(plan.sources).forEach(function(name) {
    const source = plan.sources[name];
    const changes = plan.changes.filter(function(change) { return change[0] === name; });
    if (!changes.length) return;
    const sheetId = source.sheet.getSheetId();
    changes.filter(function(change) { return change[2] === 'Deactivate'; }).forEach(function(change) {
      [['Active',{boolValue:false}],['Updated at',{stringValue:created}]].forEach(function(entry) {
        requests.push({updateCells:{start:{sheetId:sheetId,rowIndex:change[1]-1,columnIndex:source.headers.indexOf(entry[0])},
          rows:[{values:[{userEnteredValue:entry[1]}]}],fields:'userEnteredValue'}});
      });
    });
    const rows = changes.filter(function(change) { return change[2] === 'Remove'; })
      .map(function(change) { return change[1] - 1; }).sort(function(a, b) { return b - a; });
    for (let index = 0; index < rows.length;) {
      const end = rows[index++] + 1;
      let start = end - 1;
      while (rows[index] === start - 1) start = rows[index++];
      requests.push({deleteDimension: {range: {sheetId: sheetId, dimension: 'ROWS', startIndex: start, endIndex: end}}});
    }
  });
  requests.push({updateCells: {start: {sheetId: archiveSheetId, rowIndex: 0, columnIndex: 0},
    rows: [{values: [{userEnteredValue: {stringValue: 'Complete'}}]}], fields: 'userEnteredValue'}});
  return requests;
}

function archiveCommit_(request) {
  const id = archiveId_(request.id);
  return archiveLocked_(function(spreadsheet) {
    if (typeof Sheets === 'undefined') throw new Error('Enable the Google Sheets advanced service in Apps Script to archive.');
    const options = archiveOptions_(request.options);
    const title = archiveSheetName_(id, options);
    const catalog = archiveCatalog_(spreadsheet);
    const previous = catalog.find(function(entry) { return entry.id === id; });
    if (previous && (previous.digest !== request.digest || JSON.stringify(previous.options) !== JSON.stringify(options))) {
      throw new Error('The archive request no longer matches its original preview.');
    }
    function finish(meta) {
      if (meta.counts[DASHBOARD.timetable].removed || meta.counts[DASHBOARD.timetable].deactivated) {
        try { refreshWeeklyView_(spreadsheet, restoreFreshTimetable_(spreadsheet)); }
        catch (_) { meta.warning = 'The archive is complete. WeeklyView could not be refreshed. Retry the same archive to refresh it.'; }
      }
      return meta;
    }
    if (previous && previous.status === 'Complete') return finish(previous);

    const plan = archivePlan_(spreadsheet, options);
    if (plan.preview.problems.length) throw new Error(plan.preview.problems[0]);
    if (plan.preview.digest !== request.digest) throw new Error('The Sheet changed after the preview. Create a new preview before archiving.');
    const duplicate = catalog.find(function(entry) { return entry.status === 'Complete' && entry.digest === request.digest; });
    if (duplicate) return finish(duplicate);

    const created = previous ? previous.created : timestamp_();
    const restoration = plan.changes.length ? restoreArchiveSource_(spreadsheet, plan) : null;
    const restoreEntry = restoration ? restoreStage_(spreadsheet, id, 'Archive', {created: created}, restoration) : null;
    const dashboard = loadDashboard_(true);
    const report = archiveReportRows_(plan, dashboard, created.slice(0, 10));
    const evidence = archiveEvidenceRows_(plan, dashboard);
    const output = plan.output.concat(report);
    const rows = [DATE_RANGE_ARCHIVE.columns].concat(output, evidence);
    const width = rows.reduce(function(max, row) { return Math.max(max, row.length); }, 0);
    const headers = {};
    Object.keys(plan.sources).forEach(function(name) { headers[name] = plan.sources[name].headers; });
    const meta = {id: id, options: options, created: created, digest: request.digest, counts: plan.preview.counts,
      attendanceMarks: plan.preview.attendanceMarks, width: width, headers: headers,
      outputRows: output.length, evidenceRows: evidence.length, version: 1, restorable: Boolean(restoreEntry)};
    rows.unshift(['Building', JSON.stringify(meta)]);
    const values = rows.map(function(row) {
      return Array.from({length: width}, function(_, index) { return String(row[index] ?? ''); });
    });
    values.forEach(function(row) {
      if (row.some(function(cell) { return cell.length > 50000; })) throw new Error('A value exceeds the Google Sheets cell limit.');
    });

    const existing = spreadsheet.getSheetByName(title);
    let archiveSheetId = existing ? existing.getSheetId() : null;
    if (archiveSheetId === null) {
      const added = Sheets.Spreadsheets.batchUpdate({requests: [{addSheet: {properties: {title: title,
        gridProperties: {rowCount: values.length, columnCount: width, frozenRowCount: 2}}}}]}, spreadsheet.getId());
      archiveSheetId = added.replies[0].addSheet.properties.sheetId;
    }
    // RAW preserves displayed values, including leading equals signs, as literal text.
    for (let start = 0; start < values.length; start += 100) {
      Sheets.Spreadsheets.Values.update({values: values.slice(start, start + 100)}, spreadsheet.getId(),
        "'" + title + "'!A" + (start + 1), {valueInputOption: 'RAW'});
    }
    const raw = Sheets.Spreadsheets.Values.get(spreadsheet.getId(),
      "'" + title + "'!A1:" + archiveColumn_(width) + values.length, {valueRenderOption: 'UNFORMATTED_VALUE'});
    const returned = raw.values || [];
    const saved = values.map(function(row, index) {
      return row.map(function(_, column) { return returned[index]?.[column] ?? ''; });
    });
    if (archiveHash_(saved) !== archiveHash_(values)) throw new Error('The archive copy was not verified. Active records are still in place.');
    // A second check narrows the window for manual edits in Sheets, which bypass the script lock.
    if (archivePlan_(spreadsheet, options).preview.digest !== request.digest) {
      throw new Error('The Sheet changed during copying. Active records are still in place. Create a new preview.');
    }
    if (restoreEntry && restoreHash_(restoreArchiveSource_(spreadsheet, plan)) !== restoreHash_(restoration)) {
      throw new Error('Original cell values changed while copying. Create a fresh archive preview.');
    }
    const requests = archiveAtomicRemovals_(plan, archiveSheetId, created);
    if (restoreEntry) requests.push(restoreCompleteEntry_(restoreEntry));
    Sheets.Spreadsheets.batchUpdate({requests: requests}, spreadsheet.getId());
    const receipt = Sheets.Spreadsheets.Values.get(spreadsheet.getId(), "'" + title + "'!A1");
    if (receipt.values?.[0]?.[0] !== 'Complete') throw new Error('Could not confirm completion. Retry this archive.');
    return finish(Object.assign(meta, {status: 'Complete', sheet: title, sheetId: archiveSheetId}));
  });
}

function archiveColumn_(index) {
  let name = '';
  while (index > 0) {
    index--;
    name = String.fromCharCode(65 + index % 26) + name;
    index = Math.floor(index / 26);
  }
  return name;
}
