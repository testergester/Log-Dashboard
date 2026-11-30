const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const backend = (name) => fs.readFileSync(path.join(__dirname, '..', 'AppsScript', name + '.gs'), 'utf8');

function fixture() {
  const tabs = new Map();
  let verificationFailure = false, removalFailure = false, lostResponse = false, modifiedDuringCopy = false;
  let committed = 0;
  function add(title, data = []) {
    const sheetId = tabs.size + 1;
    const sheet = {
      data,
      getName: () => title,
      getSheetId: () => sheetId,
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((width, row) => Math.max(width, row.length), 0),
      getRange(row, col, height = 1, width = 1) {
        const get = (display) => Array.from({ length: height }, (_, i) =>
          Array.from({ length: width }, (_, j) => {
            const value = data[row + i - 1]?.[col + j - 1] ?? '';
            if (display && verificationFailure && title.startsWith('Archive ') && row === 1 && height > 2 && i === 2 && j === 0) return 'Corrupted';
            return display ? String(value) : value;
          }));
        return { getDisplayValues: () => get(true), getValues: () => get(false) };
      },
    };
    tabs.set(title, sheet);
    return sheet;
  }
  const spreadsheet = {
    getSheetByName: (title) => tabs.get(title),
    getSheets: () => [...tabs.values()],
    getId: () => 'fixture',
  };
  const context = vm.createContext({
    SpreadsheetApp: { openById: () => spreadsheet },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: crypto.randomUUID,
      computeDigest: (_, value) => crypto.createHash('sha256').update(value).digest(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      base64EncodeWebSafe: (value) => Buffer.from(value).toString('base64url'),
    },
    Sheets: { Spreadsheets: {
      Values: {
        get(_, address) {
          const [, title, end] = /^'(.*)'!A1(?::[A-Z]+(\d+))?$/.exec(address);
          const count = Number(end || 1);
          const sheet = tabs.get(title);
          return { values: sheet.getRange(1, 1, count, end ? sheet.getLastColumn() : 1).getDisplayValues() };
        },
        update({ values }, _, address) {
        const [, title, start] = /^'(.*)'!A(\d+)$/.exec(address);
        const sheet = tabs.get(title);
        values.forEach((row, index) => { sheet.data[Number(start) + index - 1] = [...row]; });
        if (modifiedDuringCopy) tabs.get('LessonLogs').data[1][7] = 'Edited during the copy';
      } },
      batchUpdate({ requests }) {
        if (removalFailure && !requests[0].addSheet) throw new Error('Atomic operation rejected');
        return { replies: requests.map((request) => {
          if (request.addSheet) {
            const sheet = add(request.addSheet.properties.title);
            return { addSheet: { properties: { sheetId: sheet.getSheetId() } } };
          }
          const command = request.deleteDimension || request.updateCells;
          const range = command.range || command.start;
          const sheet = [...tabs.values()].find((tab) => tab.getSheetId() === range.sheetId);
          if (request.deleteDimension) sheet.data.splice(range.startIndex, range.endIndex - range.startIndex);
          else command.rows.forEach((row, index) => {
            row.values.forEach(({ userEnteredValue: value }, column) => {
              sheet.data[range.rowIndex + index][range.columnIndex + column] = value.stringValue ?? value.boolValue;
            });
          });
          if (command.start?.rowIndex === 0 && sheet.getName().startsWith('Archive ')) {
            committed++;
            if (lostResponse) throw new Error('Connection interrupted after the atomic batch');
          }
          return {};
        }) };
      },
    } },
  });
  for (const name of ['AppsScript', 'Sheets', 'Validation', 'Mpr', 'Attendance', 'ClassesAndLogs', 'DashboardData', 'ArchiveMprModel', 'DateRangeArchive']) {
    vm.runInContext(backend(name), context, { filename: name });
  }
  Object.assign(context, {
    spreadsheet_: () => spreadsheet, today_: () => '2026-12-01',
    timestamp_: () => '2026-12-01 12:00:00', refreshWeeklyView_: () => {},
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
  return { tabs, context, preview, browse, commit: (plan) => context.archiveCommit_(plan),
    archives: () => context.archiveBrowser_({}), committed: () => committed,
    verificationFailure: (value) => { verificationFailure = value; },
    removalFailure: (value) => { removalFailure = value; },
    modifiedDuringCopy: (value) => { modifiedDuringCopy = value; },
    lostResponse: (value) => { lostResponse = value; },
  };
}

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
