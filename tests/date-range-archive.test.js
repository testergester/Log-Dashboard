const assert = require('node:assert/strict');
const {fixtureSheets} = require('./restore-sheets-fixture');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const backend = (name) => fs.readFileSync(path.join(__dirname, '..', 'AppsScript', name + '.gs'), 'utf8');

function fixture() {
  let verificationFailure = false, removalFailure = false, lostResponse = false, modifiedDuringCopy = false;
  let committed = 0, restoreResponseLost = false, failArchiveNotesRead = false, clock = '2026-12-01 12:00:00';
  const archiveCompletion = (requests, findId) => requests.some(request =>
    request.updateCells?.start.rowIndex === 0 && findId(request.updateCells.start.sheetId)?.getName().startsWith('Archive '));
  const {tabs, book: spreadsheet, add, Sheets, Utilities} = fixtureSheets({
    display(name, y, x) {
      if (verificationFailure && name.startsWith('Archive ') && y === 3 && x === 1) return 'Corrupted';
      if (failArchiveNotesRead && name === 'Archived Lesson Note Links') {
        failArchiveNotesRead = false;
        throw new Error('Sheets service temporarily unavailable');
      }
    },
    valuesUpdated() {
      if (modifiedDuringCopy) tabs.get('LessonLogs').data[1][7] = 'Edited during the copy';
    },
    batchStart(requests, findId) {
      if (removalFailure && archiveCompletion(requests, findId)) throw new Error('Atomic operation rejected');
    },
    batchEnd(requests, findId) {
      if (restoreResponseLost && requests.some(request => request.updateCells?.rows.some(row =>
        row.values[1]?.userEnteredValue?.stringValue === 'Restore'))) {
        restoreResponseLost = false;
        throw new Error('Connection interrupted after the restore batch');
      }
      if (!archiveCompletion(requests, findId)) return;
      committed++;
      if (lostResponse) throw new Error('Connection interrupted after the atomic batch');
    },
  });
  const context = vm.createContext({
    SpreadsheetApp: { openById: () => spreadsheet },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities, Sheets,
  });
  for (const name of ['AppsScript', 'Sheets', 'Validation', 'Mpr', 'Attendance', 'ClassesAndLogs', 'DashboardData', 'ArchiveMprModel',
    'DateRangeArchive', 'RestoreStore', 'Restore', 'RestoreRecords', 'RestoreSchedule', 'TimetableImport', 'ArchiveNotes']) {
    vm.runInContext(backend(name), context, { filename: name });
  }
  Object.assign(context, {
    spreadsheet_: () => spreadsheet, today_: () => clock.slice(0, 10),
    timestamp_: () => clock, refreshWeeklyView_: () => {},
    requireSession_: request => assert.equal(request.token, 'fixture'), response_: value => value,
  });
  const config = vm.runInContext('DASHBOARD', context);
  const log = (date, group = '8A') => [group, date, group, 'English', '09:00', '09:45', '1',
    '=a saved literal note', '5', '2026-11-25', 'Lesson', 'Done', 'Unit 4', 'Listening', 'Next lesson'];
  const mpr = (key, value) => [key, 'revision', JSON.stringify(value)];
  add('Timetable', [config.timetableHeaders, ['8A', '8A', 'English', '1', '09:00', '09:45', '1', 'true', '', '[]'],
    ['9A', '9A', 'English', '2', '09:00', '09:45', '1', 'true', '', '[]']]);
  add('Official Timetable', [['Monday'], ['8A']]);
  add('Students', [config.studentHeaders, ['s1', 'Student One', '', '8A']]);
  add('ClassStudents', [config.enrollmentHeaders, ['8A', 's1', '2026-09-01', '', 'true', '']]);
  add('ArchivedStudents', [config.archivedStudentHeaders]);
  add('LessonLogs', [config.logHeaders, log('2026-11-30'), log('2026-12-01')]);
  add('AttendanceChecklists', [config.checklistHeaders, ['8A', '2026-11-30', 'old', '', ''], ['8A', '2026-12-01', 'december', '', '']]);
  add('StudentMeetingRecords', [config.studentRecordHeaders, ['8A', '2026-11-30', 'old', 's1', 'present', '1', 'September skills', ''],
    ['8A', '2026-12-01', 'december', 's1', 'late', '0', '', '']]);
  add('MprRecords', [['Record key', 'Revision', 'Data JSON'], mpr('lesson|8A|2026-11-30', {
    classId: '8A', date: '2026-11-30', confirmed: true, status: 'Done', category: 'Regular', hours: 1,
  }), mpr('answer|2026-11|actual', { text: 'Reviewed November answer', source: '1' }),
  mpr('profile', { teacher: 'Fixture Teacher' })]);

  const preview = (remove = [], options = {}) => context.archivePreview_({ options: {
    from: '2026-11-01', to: '2026-11-30', name: 'Before December', remove, ...options,
  } });
  const browse = (id, category, query) => context.archiveBrowser_({ id, category, query });
  const action = (action, fields = {}) => {
    const result = context.doPost({postData: {contents: JSON.stringify({action, token: 'fixture', ...fields})}});
    if (!result.ok) throw new Error(result.error);
    return JSON.parse(JSON.stringify(result.data));
  };
  return { tabs, context, preview, browse, action, commit: (plan) => context.archiveCommit_(plan),
    setClock(value) { clock = value; }, lostRestore() { restoreResponseLost = true; },
    failNextArchiveNotesRead() { failArchiveNotesRead = true; },
    archives: () => context.archiveBrowser_({}), committed: () => committed,
    verificationFailure: (value) => { verificationFailure = value; },
    removalFailure: (value) => { removalFailure = value; },
    modifiedDuringCopy: (value) => { modifiedDuringCopy = value; },
    lostResponse: (value) => { lostResponse = value; },
  };
}

function noteFixture(remove = []) {
  const f = fixture();
  const {data: timetable} = f.tabs.get('Timetable');
  timetable.push(['group-one', '10B-1', 'English', 1, '11:00', '11:45', '', true],
    ['group-two', '10B-2', 'English', 1, '12:00', '12:45', '', true],
    ['inactive-group', 'Inactive group', 'English', 1, '13:00', '13:45', '', false]);
  const {data: logs} = f.tabs.get('LessonLogs');
  const lesson = (id, name, date, notes, title, next) =>
    [id, date, name, 'English', '10:00', '10:45', '2', notes, '', '', 'Lesson', 'Done', '', title, next];
  logs.push(
    lesson('class-b', '10B', '2026-10-31', 'Outside the archive', '', ''),
    lesson('class-b', '10B', '2026-11-01', 'We compared two stories.', 'Stories', 'Review the characters.'),
    lesson('class-b', '10B', '2026-11-12', 'Independent practice.', 'Practice', ''),
    lesson('class-b', '10B', '2026-11-18', '  ', 'Title with no teaching notes', ''),
    lesson('class-b', '10B', '2026-11-30', '', 'Writing', 'Bring the letters.'),
    lesson('group-one', '10B-1', '2026-12-08', 'Current group notes.', 'Projects', ''));
  const archive = f.commit(f.preview(remove));
  return {...f, archive, list: () => f.action('archiveNoteChoices', {archiveId: archive.id}),
    plan: (changes, dates = {}) => f.action('archiveNotePreview', {
      archiveId: archive.id, from: '2026-11-01', to: '2026-11-30', changes, ...dates,
    }),
    apply: preview => f.action('archiveNoteCommit', preview),
    load: () => f.action('load', {includeMpr: true, includeArchivedLessonNotes: true}),
  };
}

test('assign selected dated whole-class notes from a snapshot and read the original notes on a fresh load', () => {
  const f = noteFixture();
  assert.equal(f.archive.restorable, false);
  const originalTabs = [...f.tabs].map(([name, sheet]) => [name, structuredClone(sheet.data)]);
  const choices = f.list();
  assert.equal(choices.destinations.some(group => group.id === 'inactive-group'), false);
  const source = choices.groups.find(group => group.name === '10B');
  assert.equal(source.suggestedDestinationId, 'group-one');
  assert.deepEqual(source.notes.map(note => [note.date, note.lessonTitle]), [
    ['2026-11-01', 'Stories'], ['2026-11-12', 'Practice'], ['2026-11-30', 'Writing'],
  ]);
  const selection = [source.notes[0], source.notes[2]].map(note => [note.id, 'group-one']);
  assert.throws(() => f.plan(selection, {from: '2026-11-02'}), /date range/);
  assert.throws(() => f.plan([[source.notes[0].id, 'inactive-group']]), /active destination/);
  assert.throws(() => f.plan([selection[0], [source.notes[2].id, 'group-two']]), /one destination per archived class/);
  const preview = f.plan(selection);
  assert.deepEqual(preview.entries.map(entry => [entry.classId, entry.className, entry.destination.name, entry.date, entry.status]), [
    ['class-b', '10B', '10B-1', '2026-11-01', 'assign'], ['class-b', '10B', '10B-1', '2026-11-30', 'assign'],
  ]);
  assert.deepEqual(f.load().archivedLessonNotes, []);
  assert.equal(f.apply(preview).changed, 2);
  const fresh = f.load();
  assert.deepEqual(fresh.archivedLessonNotes.map(note => [note.classId, note.sourceClassName, note.date,
    note.lessonTitle, note.notes, note.nextClassNotes]), [
    ['group-one', '10B', '2026-11-01', 'Stories', 'We compared two stories.', 'Review the characters.'],
    ['group-one', '10B', '2026-11-30', 'Writing', '', 'Bring the letters.'],
  ]);
  assert.equal(fresh.logs.find(log => log.classId === 'group-one').notes, 'Current group notes.');
  assert.equal(f.action('load').archivedLessonNotes, undefined);
  for (const [name, original] of originalTabs) assert.deepEqual(structuredClone(f.tabs.get(name).data), original, name);
});

test('malformed archive note links do not block ordinary dashboard records or a restore refresh', () => {
  const f = noteFixture(['Logs']);
  const note = f.list().groups.find(group => group.name === '10B').notes[0];
  f.apply(f.plan([[note.id, 'group-one']]));
  const links = f.tabs.get('Archived Lesson Note Links').data;
  links.push([...links[1]]);

  const dashboard = f.load();
  assert.equal(dashboard.archivedLessonNotes, undefined);
  assert.match(dashboard.archivedLessonNotesError, /could not load assigned archive notes/i);
  assert.equal(dashboard.logs.find(log => log.classId === 'group-one').notes, 'Current group notes.');
  assert.ok(dashboard.classes.some(group => group.id === 'group-one'));
  assert.equal(f.action('load').archivedLessonNotesError, undefined);
  assert.throws(() => f.list(), /duplicate or incomplete rows/);

  const restore = f.action('restorePreview', {kind: 'Archive', source: f.archive.id, options: {mode: 'history'}});
  assert.ok(restore.canCommit);
  f.action('restoreCommit', restore);
  const refreshed = f.load();
  assert.equal(refreshed.logs.find(log => log.classId === 'class-b' && log.date === note.date).notes, note.notes);
  assert.match(refreshed.archivedLessonNotesError, /could not load assigned archive notes/i);

  links.pop();
  const recovered = f.load();
  assert.equal(recovered.archivedLessonNotesError, undefined);
  assert.deepEqual(recovered.archivedLessonNotes.map(entry => entry.notes), [note.notes]);
});

test('a transient archive note read leaves ordinary notes available and the next refresh recovers', () => {
  const f = noteFixture();
  const note = f.list().groups.find(group => group.name === '10B').notes[0];
  f.apply(f.plan([[note.id, 'group-one']]));
  f.failNextArchiveNotesRead();

  const failed = f.load();
  assert.equal(failed.archivedLessonNotes, undefined);
  assert.match(failed.archivedLessonNotesError, /reload to try again/i);
  assert.equal(failed.logs.find(log => log.classId === 'group-one').notes, 'Current group notes.');
  const recovered = f.load();
  assert.equal(recovered.archivedLessonNotesError, undefined);
  assert.deepEqual(recovered.archivedLessonNotes.map(entry => entry.notes), [note.notes]);
});

test('a later retired timetable meeting does not hide the active destination for the same group', () => {
  const f = noteFixture();
  f.tabs.get('Timetable').data.push(['group-one', 'Former 10B-1', 'English', 2, '11:00', '11:45', '', false]);

  const choices = f.list();
  assert.deepEqual(choices.destinations.filter(group => group.id === 'group-one'), [
    {id: 'group-one', name: '10B-1', active: true},
  ]);
  const group = choices.groups.find(group => group.name === '10B');
  assert.equal(group.suggestedDestinationId, 'group-one');
  const preview = f.plan([[group.notes[0].id, 'group-one']]);
  assert.deepEqual(preview.entries[0].destination, {id: 'group-one', name: '10B-1'});
  assert.equal(f.apply(preview).changed, 1);
  assert.deepEqual(f.load().archivedLessonNotes.map(note => note.classId), ['group-one']);
});

test('retries, moves and removal preserve one link and require a fresh preview after intervening changes', () => {
  const f = noteFixture(['Logs']);
  const note = f.list().groups.find(group => group.name === '10B').notes[0];
  const assign = id => f.plan([[note.id, id]]);
  const destinations = () => f.load().archivedLessonNotes.map(entry => entry.classId);
  const staleFirstAssignment = assign('group-two');
  const original = assign('group-one');
  assert.equal(f.apply(original).changed, 1);
  assert.equal(f.apply(original).changed, 0);
  const repeated = assign('group-one');
  assert.equal(repeated.entries[0].status, 'unchanged');
  assert.equal(f.apply(repeated).changed, 0);
  assert.deepEqual(destinations(), ['group-one']);

  const move = assign('group-two');
  assert.equal(move.entries[0].status, 'move');
  assert.equal(move.entries[0].previous.name, '10B-1');
  assert.equal(move.entries[0].destination.name, '10B-2');
  assert.equal(f.apply(move).changed, 1);
  assert.deepEqual(destinations(), ['group-two']);
  assert.throws(() => f.apply(original), /after the preview/);

  const remove = assign('');
  assert.equal(remove.entries[0].status, 'remove');
  assert.equal(remove.entries[0].previous.name, '10B-2');
  assert.equal(f.apply(remove).changed, 1);
  assert.deepEqual(destinations(), []);
  assert.throws(() => f.apply(staleFirstAssignment), /after the preview/);
  assert.equal(f.list().groups.find(group => group.name === '10B').notes[0].destination, null);
  assert.ok(f.browse(f.archive.id, 'Logs', 'We compared two stories.').rows.some(row => row.includes('We compared two stories.')));
});

test('archives saved before the additional lesson detail columns can still supply their original Logs', () => {
  const f = fixture();
  f.tabs.get('LessonLogs').data.forEach(row => { row.length = 12; });
  const archive = f.commit(f.preview());
  const {groups: [group]} = f.action('archiveNoteChoices', {archiveId: archive.id});
  const [note] = group.notes;
  const preview = f.action('archiveNotePreview', {archiveId: archive.id, from: '2026-11-01', to: '2026-11-30', changes: [[note.id, '9A']]});
  f.action('archiveNoteCommit', preview);
  const {archivedLessonNotes: [linked]} = f.action('load', {includeArchivedLessonNotes: true});
  assert.equal(linked.notes, '=a saved literal note');
  assert.equal(linked.lessonTitle, '');
  assert.equal(linked.nextClassNotes, '');
});

test('the archived copy always includes all categories and removal respects boundaries', () => {
  const f = fixture();
  const plan = f.preview(['Logs', 'MPR', 'Timetable']);
  assert.equal(plan.attendanceMarks, 1);
  assert.equal(plan.counts.Students.saved, 1);
  assert.equal(plan.counts.Students.removed, 0);
  assert.equal(plan.counts.Timetable.removed, 1);
  assert.equal(plan.counts.Timetable.deactivated, 1);
  const result = f.commit(plan);
  assert.equal(result.status, 'Complete');
  assert.equal(f.tabs.get('Students').data[1][0], 's1');
  assert.equal(f.tabs.get('ClassStudents').data[1][2], '2026-09-01');
  assert.equal(f.tabs.get('Timetable').data[1][7], false);
  assert.equal(f.tabs.get('LessonLogs').data[1][1], '2026-12-01');
  assert.equal(f.tabs.get('StudentMeetingRecords').data[1][1], '2026-12-01');
  assert.equal(f.tabs.get('MprRecords').data[1][0], 'profile');
  const logs = f.browse(result.id, 'Logs', '8A 2026-11-30');
  assert.ok(logs.rows.some((row) => row.includes('=a saved literal note')));
  assert.equal(logs.names.s1, 'Student One');
  assert.ok(f.browse(result.id, 'Students').rows.some((row) => row.includes('Student One')));
  assert.ok(f.browse(result.id, 'MPR', 'Reviewed November answer').rows.some((row) => row[0] === 'Monthly report'));
  assert.throws(() => f.context.requireUnarchivedMeeting_(f.context.spreadsheet_(), '8A', '2026-11-30'), /archived/);
  assert.doesNotThrow(() => f.context.requireUnarchivedMeeting_(f.context.spreadsheet_(), '8A', '2026-12-01'));
});

test('Logs-only preserves November MPR totals and the December roster', () => {
  const f = fixture();
  const totals = () => vm.runInContext("(() => { const d = loadDashboard_(true); return MprModel.report(d, d.mprRecords, '2026-11', '2026-12-01').totals.normal; })()", f.context);
  assert.equal(totals(), 1);
  f.commit(f.preview(['Logs']));
  assert.equal(totals(), 1);
  assert.equal(f.tabs.get('Students').data.length, 2);
  assert.equal(f.tabs.get('ClassStudents').data.length, 2);
  assert.equal(f.tabs.get('AttendanceChecklists').data[1][1], '2026-12-01');
});

test('partial months are kept unless explicitly selected, and snapshot mode moves nothing', () => {
  const f = fixture();
  const plan = f.preview(['MPR'], { from: '2026-11-29' });
  assert.equal(plan.partialMonths[0], '2026-11');
  assert.equal(plan.counts.MprRecords.removed, 1);
  assert.equal(f.preview(['MPR'], { from: '2026-11-29', partialMonths: ['2026-11'] }).counts.MprRecords.removed, 2);
  f.commit(f.preview());
  assert.equal(f.tabs.get('LessonLogs').data.length, 3);
  assert.equal(f.tabs.get('MprRecords').data.length, 4);
  assert.equal(f.archives().length, 1);
});

test('the Students category groups the entire archive roster beyond the first page and search results', () => {
  const f = fixture();
  const students = f.tabs.get('Students').data;
  for (let index = 0; index < 36; index++) students.push(['id-' + index, 'Class student ' + index, '', '8A']);
  students.push(['other', 'Another class student', '', '9A']);
  const archive = f.commit(f.preview());
  assert.equal(archive.restorable, false);
  const result = f.browse(archive.id, 'Students');
  assert.equal(result.rows.length, 30);
  assert.equal(result.studentGroups.find(group => group.id === '8A').students.length, 37);
  assert.ok(result.studentGroups.find(group => group.id === '8A').students.some(student => student.id === 'id-35'));
  assert.equal(result.studentGroups.find(group => group.id === '9A').students[0].id, 'other');
  assert.equal(f.browse(archive.id, 'Students', 'Class student 35').studentGroups.find(group => group.id === '8A').students.length, 37);
});

test('stale previews and copy verification failures preserve active records', () => {
  const f = fixture();
  const stale = f.preview(['Logs']);
  f.tabs.get('LessonLogs').data[1][7] = 'Corrected after preview';
  assert.throws(() => f.commit(stale), /changed after the preview/);
  const plan = f.preview(['Logs']);
  f.verificationFailure(true);
  assert.throws(() => f.commit(plan), /copy was not verified/);
  assert.equal(f.tabs.get('LessonLogs').data.length, 3);
  f.verificationFailure(false);
  f.modifiedDuringCopy(true);
  assert.throws(() => f.commit(plan), /changed during copying/);
  assert.equal(f.tabs.get('LessonLogs').data.length, 3);
});

test('retries are safe before and after the atomic removal', () => {
  const f = fixture();
  const plan = f.preview(['Logs']);
  f.removalFailure(true);
  assert.throws(() => f.commit(plan), /Atomic operation rejected/);
  assert.equal(f.tabs.get('LessonLogs').data.length, 3);
  assert.equal(f.archives()[0].status, 'Building');
  f.removalFailure(false);
  f.lostResponse(true);
  assert.throws(() => f.commit(f.archives()[0]), /interrupted/);
  const complete = f.commit(plan);
  assert.equal(complete.status, 'Complete');
  assert.equal(f.committed(), 1);
  assert.equal(f.archives().length, 1);
});

test('the backend and browser use the same MPR model', () => {
  assert.equal(backend('ArchiveMprModel'), fs.readFileSync(path.join(__dirname, '..', 'mpr-model.js'), 'utf8'));
});

function octoberFixture(remove = ['Logs', 'MPR'], prepare = () => {}) {
  const f = fixture();
  const logs = f.tabs.get('LessonLogs').data;
  logs[1][1] = '2026-10-28';
  logs[1].push({userEnteredValue: {formulaValue: '=N2+$C$1'}, relative: '=RC[-2]+R1C3', display: '3'});
  logs[0].push('Custom calculation');
  f.tabs.get('AttendanceChecklists').data[1][1] = '2026-10-28';
  f.tabs.get('StudentMeetingRecords').data[1][1] = '2026-10-28';
  const mpr = f.tabs.get('MprRecords').data;
  mpr[1][0] = 'lesson|8A|2026-10-28';
  mpr[1][2] = mpr[1][2].replace('2026-11-30', '2026-10-28');
  mpr[2][0] = 'answer|2026-10|actual';
  prepare(f);
  const archive = f.commit(f.preview(remove, {from: '2026-10-01', to: '2026-10-31', name: 'October 2026'}));
  f.setClock('2026-12-03 13:00:00');
  return Object.assign(f, {
    archive,
    restore: (mode, selections = {}) => f.context.restorePreview_({kind: 'Archive', source: archive.id, options: {mode, ...selections}}),
    apply: preview => f.context.restoreCommit_(preview),
  });
}

test('October restore appends typed records, keeps new classes and students, and reopens the meeting and MPR once', () => {
  const f = octoberFixture();
  const timetable = f.tabs.get('Timetable').data;
  timetable[1][7] = false;
  timetable.push(['new-id', 'New class', 'English', 1, '11:00', '11:45', '', true]);
  const roster = f.tabs.get('Students').data;
  roster.push(['new-student', 'New Student', '', 'new-id']);
  const choices = f.context.restoreArchiveChoices_({source: f.archive.id});
  assert.equal(choices.from, '2026-10-01');
  assert.equal(choices.current.some(row => row.id === 'new-id'), true);
  const preview = f.restore('history');
  assert.ok(preview.canCommit);
  f.lostRestore();
  assert.throws(() => f.apply(preview), /interrupted/);
  const receipt = f.apply(preview);
  assert.equal(receipt.changed, 5);
  const logRows = f.tabs.get('LessonLogs').data;
  assert.equal(logRows[1][1], '2026-12-01');
  assert.equal(logRows[2][1], '2026-10-28');
  assert.equal(logRows[2][7], '=a saved literal note');
  assert.equal(logRows[2][15].userEnteredValue.formulaValue, '=N3+$C$1');
  assert.equal(timetable.at(-1)[0], 'new-id');
  assert.equal(roster.at(-1)[0], 'new-student');
  const dashboard = f.context.loadDashboard_(true);
  assert.equal(dashboard.archivedMeetings.length, 0);
  assert.equal(dashboard.mprArchiveEvidence.closedMpr.length, 0);
  assert.equal(dashboard.studentRecords.filter(row => row.date === '2026-10-28').length, 1);
  assert.equal(dashboard.mprRecords.filter(row => row.key === 'lesson|8A|2026-10-28').length, 1);
  assert.equal(f.restore('history').canCommit, false);
});

test('current classes mode requires an explicit ID match and retains historical class IDs', () => {
  const f = octoberFixture(['Logs']);
  const timetable = f.tabs.get('Timetable').data;
  timetable[1][7] = false;
  timetable.push(['new-id', '8A', 'English', 1, '12:00', '12:45', '', true]);
  assert.equal(f.restore('current').canCommit, false);
  const mapped = f.restore('current', {mapped: [['8A', 'new-id']]});
  assert.ok(mapped.canCommit);
  f.apply(mapped);
  assert.equal(f.tabs.get('LessonLogs').data.at(-1)[0], '8A');
  assert.equal(f.tabs.get('AttendanceChecklists').data.at(-1)[0], '8A');
  assert.equal(timetable.at(-1)[0], 'new-id');
});

test('transferring selected archived students preserves suffixes, attendance and unchecked classmates', () => {
  const f = octoberFixture(['Students', 'Logs'], ({tabs}) => {
    tabs.get('Students').data[1][0] = '8a-jshdkfhkjhjk';
    tabs.get('Students').data.push(['8a-second', 'Unchecked student', '', '8A']);
    tabs.get('ClassStudents').data[1][1] = '8a-jshdkfhkjhjk';
    tabs.get('StudentMeetingRecords').data[1][3] = '8a-jshdkfhkjhjk';
  });
  const timetable = f.tabs.get('Timetable').data;
  timetable[1][7] = false;
  timetable.push(['8a-1', '8A-1', 'English', 1, '11:00', '11:45', '', true]);
  const id = '8a-jshdkfhkjhjk';
  const choice = f.context.restoreArchiveChoices_({source: f.archive.id});
  assert.deepEqual(Array.from(choice.students, row => row.id), [id, '8a-second']);
  assert.match(f.restore('students', {students: [[id, '8A']]}).conflicts[0].message, /Choose an active class/);
  const preview = f.restore('students', {students: [[id, '8a-1']]});
  assert.ok(preview.changes.some(change => change.record.includes('8a-jshdkfhkjhjk → 8a-1-jshdkfhkjhjk')));
  f.apply(preview);
  const students = f.tabs.get('Students').data;
  assert.equal(students.at(-1)[0], '8a-1-jshdkfhkjhjk');
  assert.equal(students.at(-1)[3], '8a-1');
  assert.equal(students.some(row => row[0].includes('second')), false);
  const roster = f.tabs.get('ClassStudents').data;
  assert.equal(roster.at(-1)[0], '8a-1');
  assert.equal(roster.at(-1)[1], '8a-1-jshdkfhkjhjk');
  assert.equal(roster.at(-1)[2], '2026-12-03');
  assert.equal(f.tabs.get('StudentMeetingRecords').data.at(-1)[3], id);
  assert.equal(f.context.loadDashboard_().studentRecords.find(row => row.date === '2026-10-28').studentId, '8a-1-jshdkfhkjhjk');
  assert.deepEqual(f.tabs.get('Student ID Links').data[1].slice(0, 2), [id, '8a-1-jshdkfhkjhjk']);
  const repeat = f.restore('students', {history: false, students: [[id, '8a-1']]});
  assert.equal(repeat.canCommit, false);
  assert.ok(repeat.changes.some(change => change.action === 'Skip existing'));
});

test('roster-only transfer renames retained IDs, preserves excluded history, and refuses a destination collision', () => {
  const f = octoberFixture(['Logs'], ({tabs}) => {
    tabs.get('Students').data[1][0] = 'ST-8A-unchange1';
    tabs.get('ClassStudents').data[1][1] = 'ST-8A-unchange1';
  });
  const id = 'ST-8A-unchange1';
  const destination = '580cf2fc-0361-4ee6-954a-172537af3866';
  const renamed = 'ST-9A-2-unchange1';
  f.tabs.get('Timetable').data.push([destination, '9A-2', 'English', 1, '11:00', '11:45', '', true]);
  f.tabs.get('Students').data.push([renamed, 'Unrelated student', '', destination]);
  const request = {history: false, students: [[id, destination]]};
  assert.match(f.restore('students', request).conflicts[0].message, /already assigned/);
  f.tabs.get('Students').data.pop();
  f.apply(f.restore('students', request));
  const roster = f.tabs.get('ClassStudents').data;
  assert.deepEqual(roster[1].slice(0, 5), ['8A', id, '2026-09-01', '2026-12-03', false]);
  assert.equal(roster.at(-1)[1], renamed);
  assert.equal(f.context.loadDashboard_().enrollments.find(row => row.classId === '8A').studentId, renamed);
  assert.equal(f.tabs.get('LessonLogs').data.some(row => row[1] === '2026-10-28'), false);
  assert.equal(f.tabs.get('Students').data[1][0], renamed);
  f.apply(f.restore('students', {history: false, students: [[id, '8A']]}));
  assert.equal(f.tabs.get('Students').data[1][0], id);
  assert.equal(f.context.loadDashboard_().enrollments.at(-1).studentId, id);
});

test('inclusive restore dates select linked records and leave later October dates and monthly MPR archived', () => {
  const f = octoberFixture(['Logs', 'MPR'], ({tabs}) => {
    const sheet = tabs.get('LessonLogs').data;
    for (const date of ['2026-10-27', '2026-10-29']) {
      const row = sheet[1].slice();
      row[1] = date;
      sheet.push(row);
    }
  });
  assert.throws(() => f.restore('history', {from: '2026-09-30', to: '2026-10-28'}), /within the archive/);
  assert.throws(() => f.restore('history', {from: '2026-10-28', to: '2026-10-27'}), /on or before/);
  assert.throws(() => f.restore('history', {from: '2026-10-28'}), /both restore dates/);
  const partial = f.restore('history', {from: '2026-10-27', to: '2026-10-28'});
  f.apply(partial);
  const days = () => f.tabs.get('LessonLogs').data.map(row => row[1]).filter(date => date.startsWith('2026-10')).sort();
  assert.deepEqual(days(), ['2026-10-27', '2026-10-28']);
  assert.equal(f.tabs.get('AttendanceChecklists').data.at(-1)[1], '2026-10-28');
  assert.equal(f.context.loadDashboard_(true).mprRecords.some(row => row.key === 'answer|2026-10|actual'), false);
  assert.ok(f.context.loadDashboard_().archivedMeetings.some(row => row.date === '2026-10-29'));
  f.apply(f.restore('history'));
  assert.deepEqual(days(), ['2026-10-27', '2026-10-28', '2026-10-29']);
  assert.equal(f.context.loadDashboard_(true).mprRecords.some(row => row.key === 'answer|2026-10|actual'), true);
});

test('explicit category selections restore a meeting bundle and then MPR separately', () => {
  const f = octoberFixture(['Logs', 'MPR'], ({tabs}) => {
    const logs = tabs.get('LessonLogs').data;
    const other = logs[1].slice();
    other[1] = '2026-10-29';
    logs.push(other);
  });
  const available = f.context.restoreArchiveChoices_({source: f.archive.id});
  assert.deepEqual(Array.from(available.meetings, item => item.date), ['2026-10-28', '2026-10-29']);
  f.apply(f.restore('history', {meetings: [available.meetings[0].id], mpr: []}));
  assert.equal(f.tabs.get('AttendanceChecklists').data.at(-1)[1], '2026-10-28');
  assert.ok(f.context.loadDashboard_().archivedMeetings.some(row => row.date === '2026-10-29'));
  assert.equal(f.context.loadDashboard_(true).mprRecords.some(row => row.key.startsWith('lesson|')), false);
  f.apply(f.restore('history', {meetings: [], mpr: ['lesson|8A|2026-10-28']}));
  assert.equal(f.context.loadDashboard_(true).mprRecords.some(row => row.key === 'lesson|8A|2026-10-28'), true);
  assert.ok(f.context.loadDashboard_().archivedMeetings.some(row => row.date === '2026-10-29'));
});

test('selected slots can coexist with a new timetable and detect an overlap', () => {
  const f = octoberFixture(['Logs']);
  const timetable = f.tabs.get('Timetable').data;
  timetable[1][7] = false;
  timetable.push(['new-id', 'New class', 'English', 1, '09:15', '10:00', '', true]);
  const slots = f.context.restoreArchiveChoices_({source: f.archive.id}).slots;
  const id = slots.find(slot => slot.label.startsWith('8A')).id;
  assert.match(f.restore('slots', {slots: [id]}).conflicts[0].message, /overlaps/);
  timetable.at(-1)[4] = '11:00';
  timetable.at(-1)[5] = '11:45';
  f.apply(f.restore('slots', {slots: [id]}));
  assert.equal(timetable[1][7], true);
  assert.equal(timetable.at(-1)[7], true);
  assert.ok(f.context.loadDashboard_().archivedMeetings.length);
});

test('full rollback can keep one class roster and replace another, with past records retained', () => {
  const f = octoberFixture(['Logs']);
  const timetable = f.tabs.get('Timetable').data;
  timetable[1][4] = '11:00';
  timetable[1][5] = '11:45';
  timetable.push(['new-id', 'New class', 'English', 3, '11:00', '11:45', '', true]);
  const roster = f.tabs.get('ClassStudents').data, students = f.tabs.get('Students').data;
  roster[1][3] = '2026-12-01';
  roster[1][4] = false;
  roster.push(['8A', 'keep', '2026-12-02', '', true], ['9A', 'replace', '2026-12-03', '', true]);
  students.push(['keep', 'Keep Student', '', '8A'], ['replace', 'Replace Student', '', '9A']);
  const preview = f.restore('rollback', {rosters: [['8A', 'keep'], ['9A', 'replace']]});
  assert.equal(preview.conflicts.length, 0);
  f.apply(preview);
  assert.ok(timetable.some(row => row[0] === '8A' && row[4] === '09:00' && row[7] === 'true'));
  assert.equal(timetable.find(row => row[0] === 'new-id')[7], false);
  assert.equal(roster.find(row => row[1] === 'keep')[4], true);
  assert.deepEqual(roster.find(row => row[1] === 'replace').slice(3, 5), ['2026-12-03', false]);
  assert.equal(students.some(row => row[0] === 'replace'), true);
  assert.equal(roster.at(-1)[1], 's1');
  assert.equal(f.tabs.get('LessonLogs').data[1][1], '2026-12-01');
});

test('stale previews and conflicting records cannot replace current data or split linked attendance', () => {
  const f = octoberFixture(['Logs']);
  const preview = f.restore('history');
  f.tabs.get('LessonLogs').data[1][7] = 'New December note';
  assert.throws(() => f.apply(preview), /changed after the preview/);
  const data = f.tabs.get('LessonLogs').data;
  data.push(['8A', '2026-10-28', '8A', 'English']);
  const conflict = f.restore('history');
  assert.equal(conflict.canCommit, false);
  assert.equal(conflict.conflicts[0].key, 'meeting:["8A","2026-10-28"]');
  assert.equal(f.restore('history', {excluded: [conflict.conflicts[0].key]}).canCommit, false);
  assert.equal(f.tabs.get('AttendanceChecklists').data.length, 2);
});

test('import undo restores previous active slots and keeps historical records for retired import classes', () => {
  const f = fixture(), context = f.context;
  const timetable = f.tabs.get('Timetable');
  const slots = [
    {day: 'Mon', shift: 'Morning', periodNumber: 3, classGroup: '8A', startTime: '10:00', endTime: '10:45'},
    {day: 'Wed', shift: 'Morning', periodNumber: 1, classGroup: 'New class', startTime: '08:00', endTime: '08:45'},
  ];
  const request = {slots, revision: context.timetableRevision_(timetable), operationId: 'bfb28f83-a084-4eef-8122-412ae0584fd4'};
  const result = context.replaceTimetable_(request);
  assert.equal(result.id, request.operationId);
  assert.equal(context.replaceTimetable_(request).id, result.id);
  assert.equal(context.restoreImportHistory_().length, 1);
  const newGroup = timetable.data.at(-1)[0];
  f.tabs.get('LessonLogs').data.push([newGroup, '2026-12-02', 'New class']);
  const students = f.tabs.get('Students').data;
  students.push(['new-student', 'New student', '', newGroup]);
  const preview = () => context.restorePreview_({kind: 'Import', source: result.id});
  assert.match(preview().conflicts[0].message, /still has students assigned/);
  students.pop();
  timetable.data[1][4] = '11:00';
  assert.match(preview().conflicts[0].message, /was edited/);
  timetable.data[1][4] = '10:00';
  const undo = preview();
  assert.ok(undo.canCommit);
  assert.ok(undo.changes.some(change => change.action === 'Keep historical records'));
  const receipt = context.restoreCommit_(undo);
  assert.equal(context.restoreCommit_(undo).id, receipt.id);
  assert.equal(timetable.data[1][4], '09:00');
  assert.equal(timetable.data[2][7], 'true');
  assert.equal(timetable.data.at(-1)[7], false);
  assert.equal(f.tabs.get('LessonLogs').data.at(-1)[0], newGroup);
  assert.equal(context.restoreImportHistory_()[0].undone, true);
});
