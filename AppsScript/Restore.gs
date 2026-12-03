function restoreArchiveSource_(book, plan) {
  const archive = {};
  const include = [DASHBOARD.timetable, DASHBOARD.students, DASHBOARD.enrollments];
  const names = new Set(include.concat(plan.changes.map(function(change) { return change[0]; })));
  const tables = restoreTables_(book, Array.from(names));
  names.forEach(function(name) {
    const table = tables[name];
    if (!table) throw new Error('Cannot capture the original values in ' + name + '.');
    const marked = new Map(plan.changes.filter(function(change) { return change[0] === name; }).map(function(change) {
      return [change[1], change[2]];
    }));
    const selected = table.rows.filter(function(row) { return include.includes(name) || marked.has(row.row); });
    if (Array.from(marked.keys()).some(function(row) { return !selected.some(function(item) { return item.row === row; }); })) {
      throw new Error('A source row changed before its original values were captured.');
    }
    archive[name] = {headers: table.headers, rows: selected.map(function(row) {
      return Object.assign({}, row, {action: marked.get(row.row) || ''});
    })};
  });
  return archive;
}

function restoreEvidenceIndex_(book, history, source) {
  const index = new Map();
  if (!history && !book.getSheetByName(RESTORE_HISTORY)) return index;
  const entries = (history || restoreHistory_(book)).entries.filter(function(entry) {
    return entry.kind === 'Restore' && entry.status === 'Complete' && entry.sourceKind === 'Archive' && entry.reopens && (!source || entry.source === source);
  });
  if (!entries.length) return index;
  const payloads = Sheets.Spreadsheets.Values.batchGet(book.getId(), {
    ranges: entries.map(restorePayloadRange_), valueRenderOption: 'UNFORMATTED_VALUE',
  }).valueRanges || [];
  entries.forEach(function(entry, number) {
    const payload = restoreDecode_(entry, payloads[number]);
    if (!index.has(entry.source)) index.set(entry.source, {meetings: new Set(), mpr: new Set()});
    const record = index.get(entry.source);
    (payload.meetings || []).forEach(function(key) { record.meetings.add(key); });
    (payload.mpr || []).forEach(function(key) { record.mpr.add(key); });
  });
  return index;
}

function restoreSource_(book, kind, id, history) {
  id = archiveId_(id);
  if (kind !== 'Archive' && kind !== 'Import') throw new Error('Choose an archive or timetable import.');
  const entry = (history || restoreHistory_(book)).entries.find(function(item) {
    return item.kind === kind && item.id === id && item.status === 'Complete';
  });
  if (!entry) throw new Error('This operation has no verified restore data.');
  return entry;
}

function restoreImportHistory_() {
  return archiveLocked_(function(book) {
    const entries = restoreHistory_(book).entries;
    const undone = new Set(entries.filter(function(entry) {
      return entry.kind === 'Restore' && entry.status === 'Complete' && entry.sourceKind === 'Import';
    }).map(function(entry) { return entry.source; }));
    return entries.filter(function(entry) {
      return entry.kind === 'Import' && entry.status === 'Complete';
    }).reverse().map(function(entry) {
      return {id: entry.id, created: entry.created, count: entry.count, undone: undone.has(entry.id)};
    });
  });
}

function restoreArchiveChoices_(request) {
  return archiveLocked_(function(book) {
    restoreService_();
    const entry = restoreSource_(book, 'Archive', request.source);
    const archived = restorePayload_(book, entry);
    const snapshot = archiveCatalog_(book).find(function(meta) { return meta.id === entry.id; });
    if (!snapshot?.restorable || snapshot.status !== 'Complete') throw new Error('This archive has no verified restore data.');
    const schedule = restoreScheduleRows_(archived[DASHBOARD.timetable]);
    const current = restoreScheduleRows_(restoreTable_(book, DASHBOARD.timetable));
    const groupNames = new Map(schedule.map(function(row) { return [row.id, row.name]; }));
    [DASHBOARD.logs, DASHBOARD.checklists, DASHBOARD.studentRecords].forEach(function(name) {
      (archived[name]?.rows || []).forEach(function(row) {
        if (!groupNames.has(row.display[0])) groupNames.set(row.display[0], name === DASHBOARD.logs ? row.display[2] : row.display[0]);
      });
    });
    const groups = Array.from(groupNames, function(entry) { return {id: entry[0], name: entry[1]}; });
    const meetings = new Map();
    [DASHBOARD.logs, DASHBOARD.checklists, DASHBOARD.studentRecords].forEach(function(name) {
      (archived[name]?.rows || []).forEach(function(row) {
        const [id, date, label] = row.display;
        const key = restoreMeetingKey_(row.display);
        if (!meetings.has(key)) meetings.set(key, {id: key, date: date, className: groupNames.get(id) || (name === DASHBOARD.logs ? label : id)});
      });
    });
    return {
      name: snapshot.options.name, from: snapshot.options.from, to: snapshot.options.to, created: entry.created,
      current: Array.from(restoreActiveGroups_(current), function(item) { return {id: item[0], name: item[1]}; }),
      scheduled: Array.from(restoreActiveGroups_(schedule), function(item) { return {id: item[0], name: item[1]}; }),
      groups: groups,
      meetings: Array.from(meetings.values()).sort(function(a, b) { return a.date.localeCompare(b.date) || a.className.localeCompare(b.className); }),
      slots: schedule.filter(function(row) { return row.active; }).flatMap(function(row) {
        return row.meetings.map(function(meeting, index) {
          return {id: row.row + ':' + index, label: restoreScheduleLabel_({name: row.name, meetings: [meeting]})};
        });
      }),
      students: archived[DASHBOARD.students].rows.filter(function(row) { return row.display[0] && row.display[1]; }).map(function(row) {
        return {id: row.display[0], name: row.display[1], group: row.display[3]};
      }),
      mpr: (archived[MPR_SHEET]?.rows || []).map(function(row) { return row.display[0]; }),
    };
  });
}

function restoreOptions_(input, kind) {
  input = input || {};
  function ids(value) {
    return Array.isArray(value) ? Array.from(new Set(value.map(String))).sort() : [];
  }
  function pairs(value) {
    const entries = Array.isArray(value) ? value : [];
    if (entries.some(function(item) { return !Array.isArray(item) || item.length !== 2 || !item.every(function(part) {
      return typeof part === 'string' && part.length <= 160;
    }); })) throw new Error('Review the restore selections.');
    const map = new Map(entries);
    if (map.size !== entries.length) throw new Error('Choose one destination or roster policy per record.');
    return Array.from(map).sort(function(a, b) { return a[0].localeCompare(b[0]); });
  }
  if (kind === 'Import') return {mode: 'import'};
  if (!['history', 'current', 'students', 'slots', 'rollback'].includes(input.mode)) throw new Error('Choose a restore option.');
  const schedule = input.mode === 'slots' || input.mode === 'rollback';
  const history = input.mode === 'students' ? input.history !== false : !schedule || input.history === true;
  if (history && Boolean(input.from) !== Boolean(input.to)) throw new Error('Enter both restore dates.');
  const from = history && input.from ? date_(input.from) : '';
  const to = history && input.to ? date_(input.to) : '';
  if (from && from > to) throw new Error('Restore From must be on or before To.');
  return {
    mode: input.mode, history: history, from: from, to: to,
    mapped: input.mode === 'current' ? pairs(input.mapped) : [],
    students: input.mode === 'students' ? pairs(input.students) : [],
    slots: input.mode === 'slots' ? ids(input.slots) : [],
    rosters: input.mode === 'rollback' ? pairs(input.rosters) : [],
    excluded: history ? ids(input.excluded) : [],
    meetings: history && input.meetings != null ? ids(input.meetings) : null,
    mpr: history ? (input.mpr == null ? null : ids(input.mpr)) : [],
  };
}

function restoreState_(tables, timestamp) {
  const writes = new Map(), changes = [], conflicts = [];
  const next = new Map();
  const state = {
    tables: tables, writes: writes, conflicts: conflicts, changes: changes,
    timestamp: timestamp, date: timestamp.slice(0, 10), meetings: [], mpr: [],
    notice: function(action, tab, record) { changes.push({action: action, tab: tab, record: record}); },
    conflict: function(key, message, skippable) {
      conflicts.push({key: key, message: message, skippable: Boolean(skippable)});
    },
    write: function(name, row, cells) {
      if (!writes.has(name)) writes.set(name, []);
      writes.get(name).push({row: row, cells: cells});
    },
    patch: function(name, row, values) {
      const table = tables[name];
      const original = table.rows.find(function(item) { return item.row === row; });
      const cells = Object.entries(values).map(function(entry) {
        const [header, value] = entry, index = table.headers.indexOf(header);
        if (index < 0 || index !== table.headers.lastIndexOf(header)) throw new Error('Restore requires a single ' + header + ' column in ' + name + '.');
        const cell = Object.assign({}, original?.cells[index]);
        delete cell.userEnteredValue;
        delete cell.textFormatRuns;
        return [index, Object.assign(cell, restoreCell_(value))];
      });
      state.write(name, row, cells);
    },
    append: function(name, cells) {
      const row = state.nextRow(name);
      next.set(name, row);
      state.write(name, row, cells.map(function(cell, index) { return [index, cell]; }));
    },
    nextRow: function(name) { return (next.get(name) || tables[name].height) + 1; },
  };
  return state;
}

function restoreBuild_(book, entry, options, timestamp, history) {
  const payload = restorePayload_(book, entry);
  const names = [DASHBOARD.timetable, DASHBOARD.students, DASHBOARD.enrollments, DASHBOARD.logs, DASHBOARD.checklists];
  if (entry.kind === 'Archive') names.push.apply(names, Object.keys(payload).filter(function(name) { return !names.includes(name); }));
  const rosterMode = options.mode === 'students' || options.mode === 'rollback';
  const optional = [DASHBOARD.archivedStudents, DASHBOARD.studentIdLinks];
  if (rosterMode) optional.forEach(function(name) { if (!names.includes(name)) names.push(name); });
  if (options.mode === 'students' && !names.includes(DASHBOARD.studentRecords)) names.push(DASHBOARD.studentRecords);
  const tables = restoreTables_(book, names);
  names.forEach(function(name) {
    if (!tables[name] && (!optional.includes(name) || book.getSheetByName(name))) throw new Error(name + ' is missing or has no headers. Check the dashboard spreadsheet setup.');
  });
  if (rosterMode && !tables[DASHBOARD.studentIdLinks]) {
    const ids = new Set(book.getSheets().map(function(sheet) { return sheet.getSheetId(); }));
    let id = 1;
    while (ids.has(id)) id++;
    tables[DASHBOARD.studentIdLinks] = {sheetId: id, width: DASHBOARD.studentIdLinkHeaders.length, maxRows: 50,
      height: 1, headers: DASHBOARD.studentIdLinkHeaders, rows: [], create: true};
  }
  const state = restoreState_(tables, timestamp);
  if (entry.kind === 'Import') {
    if (history.entries.some(function(item) {
      return item.kind === 'Restore' && item.status === 'Complete' && item.source === entry.id && item.sourceKind === 'Import';
    })) state.conflict('import', 'This import has already been undone.');
    else restoreImportPlan_(state, payload);
  } else {
    const snapshot = archiveCatalog_(book).find(function(meta) { return meta.id === entry.id; });
    if (!snapshot?.restorable || snapshot.status !== 'Complete') throw new Error('This archive has no verified restore data.');
    const {from, to} = snapshot.options;
    if (options.from && (options.from < from || options.to > to)) throw new Error('Restore dates must be within the archive’s date range.');
    state.range = {from: options.from || from, to: options.to || to,
      narrowed: Boolean(options.from && (options.from !== from || options.to !== to))};
    state.archiveDate = entry.created.slice(0, 10);
    let active = restoreScheduleRows_(tables[DASHBOARD.timetable]);
    if (options.mode === 'slots' || options.mode === 'rollback') {
      active = restoreSchedulePlan_(state, payload[DASHBOARD.timetable], options);
    }
    if (options.history) restoreHistoricalPlan_(state, payload, options, restoreActiveGroups_(active), restoreEvidenceIndex_(book, history, entry.id).get(entry.id));
    if (options.mode === 'students') {
      const archivedIdentities = options.students.length ? archiveEvidence_(book, 'Dashboard').students : [];
      restoreStudentTransfers_(state, payload, options.students, restoreActiveGroups_(active), archivedIdentities);
    } else if (options.mode === 'rollback') {
      restoreRosterPlan_(state, payload, options, restoreActiveGroups_(active));
    }
  }
  state.digest = restoreHash_([entry.id, entry.hash, options, timestamp, Object.entries(tables).map(function(item) {
    return [item[0], item[1] ? restoreTableHash_(item[1]) : null];
  }), Array.from(state.writes), state.meetings, state.mpr]);
  return state;
}

function restorePreview_(request) {
  return archiveLocked_(function(book) {
    restoreService_();
    const history = restoreHistory_(book);
    const entry = restoreSource_(book, request.kind, request.source, history);
    const options = restoreOptions_(request.options, entry.kind);
    const timestamp = timestamp_();
    const state = restoreBuild_(book, entry, options, timestamp, history);
    return {
      id: Utilities.getUuid(), source: entry.id, kind: entry.kind, options: options, timestamp: timestamp,
      digest: state.digest, changes: state.changes, conflicts: state.conflicts,
      canCommit: !state.conflicts.length && Boolean(state.writes.size || state.meetings.length || state.mpr.length),
    };
  });
}

function restoreReceipt_(book, entry, warning) {
  if (entry?.status !== 'Complete') throw new Error('Could not confirm the restore. Retry the same confirmation.');
  if (entry.weekly) {
    try { refreshWeeklyView_(book, restoreFreshTimetable_(book)); }
    catch (_) { warning = 'The restore was saved. WeeklyView could not be refreshed. Retry the same confirmation to refresh it.'; }
  }
  return {id: entry.id, changed: entry.count, weekly: entry.weekly, warning: warning || ''};
}

function restoreCommit_(request) {
  return archiveLocked_(function(book) {
    restoreService_();
    const id = archiveId_(request.id);
    const history = restoreHistory_(book);
    const previous = history.entries.find(function(item) { return item.kind === 'Restore' && item.id === id; });
    if (previous) {
      if (previous.source !== request.source || previous.sourceKind !== request.kind || previous.digest !== request.digest) {
        throw new Error('This confirmation differs from the saved restore.');
      }
      return restoreReceipt_(book, previous);
    }
    const entry = restoreSource_(book, request.kind, request.source, history);
    const options = restoreOptions_(request.options, entry.kind);
    const timestamp = String(request.timestamp || '');
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp) || timestamp.slice(0, 10) !== timestamp_().slice(0, 10)) {
      throw new Error('Create a fresh restore preview.');
    }
    const state = restoreBuild_(book, entry, options, timestamp, history);
    if (state.digest !== request.digest) throw new Error('The Sheet changed after the preview. Create a fresh restore preview.');
    if (state.conflicts.length || !(state.writes.size || state.meetings.length || state.mpr.length)) {
      throw new Error('Review the restore conflicts and selections before confirming.');
    }
    const requests = [];
    let count = 0;
    state.writes.forEach(function(writes, name) {
      const table = state.tables[name];
      if (table.create) {
        requests.push({addSheet: {properties: {title: name, sheetId: table.sheetId,
          gridProperties: {rowCount: table.maxRows, columnCount: table.width, frozenRowCount: 1}}}});
        requests.push(restoreGridWrite_(table.sheetId, 1, 1, [table.headers.map(restoreText_)]));
      }
      requests.push.apply(requests, restoreTableWrites_(table, writes));
      count += new Set(writes.map(function(write) { return write.row; })).size;
    });
    const details = {
      source: entry.id, sourceKind: entry.kind, created: timestamp, digest: request.digest, count: count,
      weekly: state.writes.has(DASHBOARD.timetable), reopens: Boolean(state.meetings.length || state.mpr.length),
    };
    requests.push.apply(requests, restoreJournalWrite_(book, id, 'Restore', 'Complete', details,
      {meetings: state.meetings, mpr: state.mpr, options: options, changes: state.changes}, history));
    Sheets.Spreadsheets.batchUpdate({requests: requests}, book.getId());
    const receipt = restoreHistory_(book).entries.find(function(item) { return item.kind === 'Restore' && item.id === id; });
    let warning = '';
    try {
      restorePayload_(book, receipt);
      verifyRestoreWrites_(book, state.tables, state.writes);
    } catch (_) { warning = 'The restore receipt was saved, but the Sheet readback could not be verified. Check the affected tabs before retrying.'; }
    return restoreReceipt_(book, receipt, warning);
  });
}
