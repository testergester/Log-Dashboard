// Run on demand alongside the Apps Script release candidate with Sheets v4 enabled.
// Run rehearseRestoreReceipt_(syntheticSheetId) from a temporary editor entry point.
// In a fresh execution, call it again with the PREPARED JSON as the second argument.
function rehearseRestoreReceipt_(syntheticSheetId, prepared) {
  const productionId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!syntheticSheetId || syntheticSheetId === productionId) throw new Error('Use the synthetic spreadsheet ID.');
  const book = SpreadsheetApp.openById(syntheticSheetId);
  if (book.getId() !== syntheticSheetId || book.getName() !== 'Archive management rehearsal (synthetic)') {
    throw new Error('The spreadsheet does not match the archive rehearsal fixture.');
  }
  restoreService_();

  const label = 'Restore receipt rehearsal';
  const classId = 'archive-receipt-rehearsal';
  const studentId = 'archive-receipt-student';
  const date = '2099-09-02';
  const revision = prepared?.revision || classId + '-' + Utilities.getUuid();
  const timestamp = prepared?.timestamp || timestamp_();
  const fixtures = [
    {name: DASHBOARD.logs, headers: DASHBOARD.logHeaders,
      cells: [classId, date, label, 'English', '09:00', '09:45', '', label, '', timestamp, 'Lesson', 'Done', '', label, ''],
      owns: row => row[2] === label && row[7] === label && row[13] === label},
    {name: DASHBOARD.checklists, headers: DASHBOARD.checklistHeaders,
      cells: [classId, date, revision, timestamp, ''], owns: row => row[2].startsWith(classId + '-') && !row[4]},
    {name: DASHBOARD.studentRecords, headers: DASHBOARD.studentRecordHeaders,
      cells: [classId, date, revision, studentId, 'present', '1', label, timestamp],
      owns: row => row[2].startsWith(classId + '-') && row[3] === studentId && row[6] === label},
  ];
  const matchesMeeting = row => row[0] === classId && row[1] === date;
  const meetingKey = JSON.stringify([classId, date]);

  function readFixture(expectedCount) {
    const response = Sheets.Spreadsheets.Values.batchGet(book.getId(), {
      ranges: fixtures.map(({name, headers}) => "'" + name + "'!A2:" + archiveColumn_(headers.length)),
      valueRenderOption: 'UNFORMATTED_VALUE',
    });
    return Object.fromEntries(fixtures.map(({name, cells}, index) => {
      const rows = (response.valueRanges[index].values || []).filter(matchesMeeting);
      if (rows.length !== expectedCount) throw new Error(name + ': expected ' + expectedCount + ' fixture rows, found ' + rows.length + '.');
      if (rows.length && cells.some((cell, column) => String(rows[0][column] ?? '') !== cell)) {
        throw new Error(name + ': restored values differ from the fixture.');
      }
      return [name, rows.length];
    }));
  }

  const originalSpreadsheet = spreadsheet_;
  spreadsheet_ = () => book;
  try {
    if (!prepared) {
      const targets = fixtures.map(({name, headers, owns}) => {
        const sheet = book.getSheetByName(name);
        const actual = sheet?.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
        if (!actual || headers.some((header, column) => actual[column] !== header)) {
          throw new Error(name + ': rehearsal headers do not match.');
        }
        const matching = [];
        rowsWithDates_(sheet, [1]).forEach((row, index) => {
          if (row[1] !== date) return;
          if (!matchesMeeting(row) || !owns(row)) throw new Error(name + ': another row uses the rehearsal date.');
          matching.push(index + 2);
        });
        if (matching.length > 1) throw new Error(name + ': duplicate rehearsal rows already exist.');
        return {sheet, row: matching[0] || sheet.getLastRow() + 1};
      });
      targets.forEach(({sheet, row}, index) => {
        const {cells} = fixtures[index];
        const maxRows = sheet.getMaxRows();
        if (row > maxRows) sheet.insertRowsAfter(maxRows, row - maxRows);
        sheet.getRange(row, 1, 1, cells.length).setNumberFormat('@').setValues([cells]);
      });
      SpreadsheetApp.flush();
      readFixture(1);
      const preview = archivePreview_({options: {from: date, to: date, name: label + ' ' + revision, remove: ['Logs']}});
      if (preview.problems.length) throw new Error(preview.problems.join(' / '));
      if (fixtures.some(({name}) => preview.counts[name].removed !== 1)) throw new Error('Unexpected archive scope.');
      const archive = archiveCommit_(preview);
      readFixture(0);
      const next = {archive: archive.id, revision, timestamp};
      console.log('PREPARED ' + JSON.stringify(next));
      return next;
    }

    const archive = archiveCatalog_(book).find(entry => entry.id === prepared.archive);
    if (!archive?.restorable || archive.status !== 'Complete' || archive.options.name !== label + ' ' + revision ||
        archive.options.from !== date || archive.options.to !== date) throw new Error('Expected a verified rehearsal archive.');
    const origin = restorePayload_(book, restoreSource_(book, 'Archive', archive.id));
    if (fixtures.some(({name, cells}) => {
      const rows = origin[name]?.rows;
      return rows?.length !== 1 || cells.some((cell, index) => String(rows[0].display[index] ?? '') !== cell);
    })) throw new Error('The archived values do not match the prepared rehearsal.');
    readFixture(0);
    const restore = restorePreview_({kind: 'Archive', source: archive.id, options: {mode: 'history', meetings: [meetingKey], mpr: []}});
    if (!restore.canCommit || restore.changes.length !== fixtures.length ||
        fixtures.some(({name}) => !restore.changes.some(change => change.tab === name && change.action === 'Restore'))) {
      throw new Error('Unexpected restore scope: ' + JSON.stringify(restore.conflicts));
    }
    const first = restoreCommit_(restore);
    if (first.id !== restore.id || first.changed !== fixtures.length || first.warning) throw new Error('First restore failed readback: ' + JSON.stringify(first));
    const getReceipts = () => restoreHistory_(book).entries.filter(entry => entry.kind === 'Restore' && entry.id === restore.id);
    const [saved, duplicate] = getReceipts();
    if (!saved || duplicate || saved.status !== 'Complete' || saved.source !== archive.id || saved.digest !== restore.digest ||
        saved.count !== fixtures.length || JSON.stringify(restorePayload_(book, saved).meetings) !== JSON.stringify([meetingKey])) {
      throw new Error('The persisted restore receipt could not be verified.');
    }
    const afterRestore = readFixture(1);
    const retry = restoreCommit_(restore);
    if (JSON.stringify(retry) !== JSON.stringify(first) || getReceipts().length !== 1) {
      throw new Error('Retry did not reuse the single saved receipt.');
    }
    const afterRetry = readFixture(1);
    const result = {receipt: first.id, archive: archive.id, savedReceipts: 1, afterRestore, afterRetry};
    console.log('RESTORE RECEIPT REHEARSAL PASSED ' + JSON.stringify(result));
    return result;
  } finally {
    spreadsheet_ = originalSpreadsheet;
  }
}
