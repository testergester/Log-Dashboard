const ARCHIVE_NOTE_LINKS = 'Archived Lesson Note Links';
const ARCHIVE_NOTE_LINK_HEADERS = ['Archive ID', 'Archived lesson ID', 'Destination class ID', 'Revision'];

function archiveNoteSource_(book, archiveId) {
  const id = archiveId_(archiveId);
  const archive = archiveCatalog_(book).find(function(meta) { return meta.id === id && meta.status === 'Complete'; });
  if (!archive) throw new Error('This archive is not ready to browse.');
  return archive;
}

function archiveLessonNotes_(book, archive) {
  const rows = archiveBrowseRows_(book, archive);
  const headers = archive.headers?.[DASHBOARD.logs] || rows.find(function(row) {
    return row[0] === DASHBOARD.logs && row[2] === 'Headers';
  })?.slice(4) || DASHBOARD.logHeaders;
  const columns = ['Class ID', 'Class name', 'Notes', 'Lesson title', 'Notes for next class'].map(function(header) {
    const index = headers.indexOf(header);
    return index < 0 ? null : index + 4;
  });
  const notesById = new Map();
  rows.forEach(function(row) {
    if (row[0] !== DASHBOARD.logs || row[1] !== 'Logs' || row[2] === 'Headers') return;
    const [classId, name, notes, lessonTitle, nextClassNotes] = columns.map(function(index) { return row[index] || ''; });
    const date = row[3];
    if (!classId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (!notes.trim() && !nextClassNotes.trim())) return;
    // The saved record's identity travels with its contents if rows in the archive tab move.
    const id = archiveHash_(row);
    notesById.set(id, {id: id, classId: classId, className: name || classId, date: date,
      notes: notes, lessonTitle: lessonTitle, nextClassNotes: nextClassNotes});
  });
  return Array.from(notesById.values()).sort(function(a, b) {
    return a.className.localeCompare(b.className) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
  });
}

function archiveNoteLinks_(book) {
  const sheet = book.getSheetByName(ARCHIVE_NOTE_LINKS);
  const links = new Map();
  if (!sheet) return {sheet: sheet, links: links, last: 1};
  const values = Sheets.Spreadsheets.Values.get(book.getId(), "'" + ARCHIVE_NOTE_LINKS + "'", {valueRenderOption: 'UNFORMATTED_VALUE'}).values || [];
  if (JSON.stringify(values[0]) !== JSON.stringify(ARCHIVE_NOTE_LINK_HEADERS)) {
    throw new Error('Archived Lesson Note Links has unexpected headers.');
  }
  values.slice(1).forEach(function(row, index) {
    if (!row.some(Boolean)) return;
    const [archiveId, noteId, destinationId, revision] = row;
    const key = archiveId + ':' + noteId;
    if (!archiveId || !noteId || !revision || links.has(key)) {
      throw new Error('Review duplicate or incomplete rows in Archived Lesson Note Links.');
    }
    links.set(key, {archiveId: archiveId, noteId: noteId, destinationId: destinationId || '', revision: revision, row: index + 2});
  });
  return {sheet: sheet, links: links, last: values.length};
}

function archiveNoteClasses_(book) {
  const classes = new Map();
  timetableRows_(book.getSheetByName(DASHBOARD.timetable)).forEach(function(row) {
    const id = row[0], active = String(row[7]).toLowerCase() !== 'false';
    if (!id || (!active && classes.get(id)?.active)) return;
    classes.set(id, {id: id, name: row[1] || id, active: active});
  });
  return classes;
}

function archiveNoteDestination_(classes, id) {
  return id ? {id: id, name: classes.get(id)?.name || id} : null;
}

function archiveNoteChoices_(request) {
  return archiveLocked_(function(book) {
    const archive = archiveNoteSource_(book, request.archiveId);
    const {links} = archiveNoteLinks_(book);
    const classes = archiveNoteClasses_(book);
    const destinations = Array.from(classes.values()).filter(function(item) { return item.active; });
    const groups = new Map();
    const matchText = function(text) { return text.toLowerCase().replace(/\s/g, ''); };
    archiveLessonNotes_(book, archive).forEach(function(note) {
      if (!groups.has(note.classId)) {
        const expected = [note.classId, note.className].flatMap(function(text) {
          const key = matchText(text);
          return [key + '-1', key + 'group1'];
        });
        const suggestions = destinations.filter(function(group) {
          return expected.includes(matchText(group.id)) || expected.includes(matchText(group.name));
        });
        groups.set(note.classId, {id: note.classId, name: note.className, notes: [],
          suggestedDestinationId: suggestions.length === 1 ? suggestions[0].id : ''});
      }
      const link = links.get(archive.id + ':' + note.id);
      groups.get(note.classId).notes.push(Object.assign(note, {
        destination: archiveNoteDestination_(classes, link?.destinationId),
      }));
    });
    return {groups: Array.from(groups.values()), destinations: destinations};
  });
}

function archiveNotePlan_(book, request, revision) {
  const archive = archiveNoteSource_(book, request.archiveId);
  const from = date_(request.from), to = date_(request.to);
  if (from < archive.options.from || to > archive.options.to || from > to) {
    throw new Error('Choose an ordered date range within this archive.');
  }
  const changes = request.changes;
  if (!Array.isArray(changes) || !changes.length || changes.some(function(change) {
    return !Array.isArray(change) || change.length !== 2 || !change.every(function(part) { return typeof part === 'string'; });
  })) throw new Error('Select archived notes to preview.');
  const selected = new Map(changes);
  if (selected.size !== changes.length) throw new Error('Choose one destination per archived lesson.');
  const classes = archiveNoteClasses_(book);
  const store = archiveNoteLinks_(book);
  const sources = new Map(), entries = [];
  for (const note of archiveLessonNotes_(book, archive)) {
    if (!selected.has(note.id)) continue;
    if (note.date < from || note.date > to) throw new Error('A selected note is outside the date range.');
    const destinationId = selected.get(note.id);
    if (destinationId && !classes.get(destinationId)?.active) throw new Error('Choose an active destination group.');
    if (destinationId && sources.has(note.classId) && sources.get(note.classId) !== destinationId) {
      throw new Error('Choose one destination per archived class.');
    }
    if (destinationId) sources.set(note.classId, destinationId);
    const current = store.links.get(archive.id + ':' + note.id);
    const previousId = current?.destinationId || '';
    const status = destinationId === previousId ? 'unchanged' : !destinationId ? 'remove' : previousId ? 'move' : 'assign';
    entries.push({id: note.id, classId: note.classId, className: note.className, date: note.date, lessonTitle: note.lessonTitle,
      destination: archiveNoteDestination_(classes, destinationId), previous: archiveNoteDestination_(classes, previousId),
      status: status, current: current});
  }
  if (entries.length !== selected.size) throw new Error('A selected note is no longer available. Open the archive again.');
  const digest = archiveHash_([archive.id, from, to, revision, entries.map(function(entry) {
    return [entry.id, entry.destination, entry.previous, entry.current?.revision || ''];
  })]);
  return {archiveId: archive.id, from: from, to: to, changes: changes, revision: revision, digest: digest, entries: entries, store: store};
}

function archiveNotePreview_(request) {
  return archiveLocked_(function(book) {
    const {store, entries, ...preview} = archiveNotePlan_(book, request, Utilities.getUuid());
    preview.entries = entries.map(function(entry) {
      const {current, ...display} = entry;
      return display;
    });
    return preview;
  });
}

function archiveNoteCommit_(request) {
  return archiveLocked_(function(book) {
    const revision = archiveId_(request.revision);
    const plan = archiveNotePlan_(book, request, revision);
    const changes = plan.entries.filter(function(entry) { return entry.status !== 'unchanged'; });
    const savedRevision = archiveHash_([revision, request.digest]);
    if (plan.digest !== request.digest) {
      // A lost response can be retried while the confirmed destinations are still in place.
      if (!changes.length && plan.entries.some(function(entry) { return entry.current?.revision === savedRevision; })) return {changed: 0};
      throw new Error('The assignments changed after the preview. Preview again before applying.');
    }
    if (!changes.length) return {changed: 0};
    saveArchiveNoteLinks_(book, plan.store, plan.archiveId, savedRevision, changes);
    return {changed: changes.length};
  });
}

function saveArchiveNoteLinks_(book, store, archiveId, revision, entries) {
  const requests = [];
  let sheetId = store.sheet?.getSheetId(), available = store.sheet?.getMaxRows(), last = store.last;
  if (!store.sheet) {
    const existing = new Set(book.getSheets().map(function(sheet) { return sheet.getSheetId(); }));
    sheetId = 1;
    while (existing.has(sheetId)) sheetId++;
    available = 50;
    requests.push({addSheet: {properties: {sheetId: sheetId, title: ARCHIVE_NOTE_LINKS,
      gridProperties: {rowCount: available, columnCount: ARCHIVE_NOTE_LINK_HEADERS.length, frozenRowCount: 1}}}});
    requests.push(restoreGridWrite_(sheetId, 1, 1, [ARCHIVE_NOTE_LINK_HEADERS.map(restoreText_)]));
  }
  const writes = entries.map(function(entry) {
    // Retain a revision after unlinking so an older preview cannot apply after a move and removal.
    return restoreGridWrite_(sheetId, entry.current?.row || ++last, 1,
      [[archiveId, entry.id, entry.destination?.id || '', revision].map(restoreText_)]);
  });
  requests.push.apply(requests, restoreAddRows_(sheetId, available, last));
  requests.push.apply(requests, writes);
  Sheets.Spreadsheets.batchUpdate({requests: requests}, book.getId());
}

function assignedArchiveNotes_(book, classes) {
  const active = new Set(classes.filter(function(item) { return item.active; }).map(function(item) { return item.id; }));
  const assigned = new Map();
  archiveNoteLinks_(book).links.forEach(function(link) {
    if (!active.has(link.destinationId)) return;
    if (!assigned.has(link.archiveId)) assigned.set(link.archiveId, new Map());
    assigned.get(link.archiveId).set(link.noteId, link.destinationId);
  });
  if (!assigned.size) return [];
  return archiveCatalog_(book).filter(function(meta) { return meta.status === 'Complete' && assigned.has(meta.id); }).flatMap(function(meta) {
    const destinations = assigned.get(meta.id);
    return archiveLessonNotes_(book, meta).filter(function(note) { return destinations.has(note.id); }).map(function(note) {
      return {archiveId: meta.id, classId: destinations.get(note.id), sourceClassName: note.className, date: note.date,
        notes: note.notes, lessonTitle: note.lessonTitle, nextClassNotes: note.nextClassNotes};
    });
  });
}
