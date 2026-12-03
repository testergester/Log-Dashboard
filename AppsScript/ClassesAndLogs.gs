function saveClass_(request) {
  const item = request.class || {};
  const name = text_(item.name, 'Class name', 120, true);
  const subject = text_(item.subject, 'Subject', 120, true);
  const weekday = Number(item.weekday);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new Error('Weekday must be 1 (Monday) through 7 (Sunday).');
  const start = time_(item.start, 'Start time');
  const end = time_(item.end, 'End time');
  if (start >= end) throw new Error('End time must be after start time.');
  const room = text_(item.room, 'Room', 120, false);
  const extras = item.meetings == null ? [] : item.meetings;
  if (!Array.isArray(extras) || extras.length > 6) throw new Error('A class can meet once on each weekday.');
  const meetings = [{weekday: weekday, start: start, end: end, room: room}];
  extras.forEach(function(entry) {
    entry = entry || {};
    const day = Number(entry.weekday);
    if (!Number.isInteger(day) || day < 1 || day > 7 || meetings.some(function(meeting) { return meeting.weekday === day; })) {
      throw new Error('Choose each weekday only once for a class.');
    }
    const extraStart = time_(entry.start, 'Start time');
    const extraEnd = time_(entry.end, 'End time');
    if (extraStart >= extraEnd) throw new Error('End time must be after start time for every meeting.');
    meetings.push({weekday: day, start: extraStart, end: extraEnd,
      room: text_(entry.room, 'Room', 120, false)});
  });
  const editingId = item.id ? String(item.id).trim() : '';
  const requestedId = item.requestedId ? groupId_(item.requestedId) : '';
  if (editingId && requestedId) throw new Error('Choose either an existing class ID or a new group ID.');
  const id = editingId || requestedId || Utilities.getUuid();
  const spreadsheet = spreadsheet_();
  const sheet = spreadsheet.getSheetByName(DASHBOARD.timetable);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const headers = ensureTimetableSheetSchema(sheet);
    const rows = timetableRows_(sheet);
    const index = timetableEditIndex_(rows,id,item.original);
    if (editingId && index < 0) throw new Error('Class no longer exists. Reload the dashboard.');
    if (!editingId && rows.some(function(row) { return row[0] === id; })) throw new Error('That group ID is already in use. Choose another one.');
    const conflict = rows.filter(function(row,i) {
      return i !== index && row[0] && String(row[7]).toLowerCase() !== 'false';
    }).map(function(row) {
      return {name: row[1], meetings: classMeetingsFromRow_(row)};
    }).find(function(existing) {
      return meetings.some(function(meeting) { return existing.meetings.some(function(other) {
        return other.weekday === meeting.weekday && timeMinutes_(meeting.start) < timeMinutes_(other.end) &&
          timeMinutes_(meeting.end) > timeMinutes_(other.start);
      }); });
    });
    if (conflict) throw new Error('A meeting overlaps with ' + conflict.name + '.');
    const previous = index >= 0 ? timetableClass_(rows[index]) : {};
    const details = timetableDetails_(Object.assign({},previous,item), start, end);
    const row = [id,name,subject,weekday,start,end,room,true,timestamp_(),JSON.stringify(meetings.slice(1)),
      details.shift,details.periodNumber,details.timeRange,details.type,details.grade,details.hours];
    const target = index >= 0 ? index + 2 : sheet.getLastRow() + 1;
    const before = index >= 0 ? timetableWritableRows_(sheet,headers)[index] : null;
    // Sheets can parse identifiers such as 8E-1 as scientific notation.
    [['Class ID', id], ['Class name', name]].forEach(function(item) {
      if (/^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i.test(item[1])) {
        sheet.getRange(target, headers.indexOf(item[0]) + 1).setNumberFormat('@');
      }
    });
    sheet.getRange(target,1,1,headers.length).setValues([timetableCells_(headers,before,row)]);
    SpreadsheetApp.flush();
    refreshWeeklyView_(spreadsheet);
    return timetableClass_(row);
  } finally {
    lock.releaseLock();
  }
}

function timetableEditIndex_(rows,id,original) {
  const matches = rows.map(function(row,i) { return {row:row,i:i}; }).filter(function(entry) {
    const row = entry.row;
    return row[0] === id && String(row[7]).toLowerCase() !== 'false' && (!original ||
      (Number(row[3]) === Number(original.weekday) && storedTime_(row[4]) === original.start && row[8] === original.updatedAt));
  });
  if (matches.length > 1) throw new Error('Select the specific meeting in the timetable before editing.');
  return matches.length ? matches[0].i : -1;
}

function archiveClass_(request) {
  const id = String(request.classId || '');
  if (!id) throw new Error('Class ID is required.');
  const spreadsheet = spreadsheet_();
  const sheet = spreadsheet.getSheetByName(DASHBOARD.timetable);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const headers = ensureTimetableSheetSchema(sheet);
    const index = timetableEditIndex_(timetableRows_(sheet),id,request.original);
    if (index < 0) throw new Error('Class no longer exists. Reload the dashboard.');
    const updatedAt = timestamp_();
    const row = timetableWritableRows_(sheet,headers)[index];
    row[headers.indexOf('Active')] = false;
    row[headers.indexOf('Updated at')] = updatedAt;
    sheet.getRange(index + 2,1,1,headers.length).setValues([row]);
    refreshWeeklyView_(spreadsheet);
    return {id: id, archived: true, updatedAt: updatedAt};
  } finally {
    lock.releaseLock();
  }
}

function lessonDetails_(input, previous) {
  const result = {};
  [['unit', 'Unit', 120, 12], ['lessonTitle', 'Lesson title', 200, 13], ['nextClassNotes', 'Notes for next class', 2000, 14]].forEach(function(field) {
    const value = Object.prototype.hasOwnProperty.call(input, field[0]) ? input[field[0]] : previous ? previous[field[3]] : '';
    result[field[0]] = jsonText_(value, field[1], field[2], false);
  });
  return result;
}

function lessonDetailCells_(details) {
  return [text_(details.unit, 'Unit', 120, false), text_(details.lessonTitle, 'Lesson title', 200, false),
    text_(details.nextClassNotes, 'Notes for next class', 2000, false)];
}

function saveLog_(request) {
  const input = request.log || {};
  const classId = String(input.classId || '').trim();
  const date = date_(input.date);
  const notes = text_(input.notes, 'Notes', 5000, false);
  const rating = input.rating === null || input.rating === undefined || input.rating === '' ? '' : Number(input.rating);
  if (rating !== '' && (!Number.isInteger(rating) || rating < 1 || rating > 5)) throw new Error('Choose a rating from 1 to 5.');
  const lessonType = text_(input.lessonType || 'Lesson', 'Lesson type', 60, true);
  const lessonStatus = text_(input.lessonStatus || 'Done', 'Lesson status', 60, true);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const spreadsheet = spreadsheet_();
    if (typeof requireUnarchivedMeeting_ === 'function') requireUnarchivedMeeting_(spreadsheet, classId, date);
    const classSheet = spreadsheet.getSheetByName(DASHBOARD.timetable);
    const lessonDay = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1;
    // A Sheets timetable may repeat a class ID for different weekdays.
    // Prefer the actual day's row over the first row carrying that ID.
    const classRows = timetableRows_(classSheet);
    const classRow = classRows.find(function(row) {
      return row[0] === classId && String(row[7]).toLowerCase() !== 'false' &&
        classMeetingsFromRow_(row).some(function(meeting) { return meeting.weekday === lessonDay; });
    }) || classRows.find(function(row) { return row[0] === classId; });
    if (!classRow) throw new Error('Class no longer exists. Reload the dashboard.');
    const logSheet = spreadsheet.getSheetByName(DASHBOARD.logs);
    const rowNumber = findDateRow_(logSheet, classId, date);
    if (!rowNumber && String(classRow[7]).toLowerCase() === 'false') throw new Error('Cannot create a new log for an archived class.');
    // The dashboard opens a concrete class meeting. Do not reject that meeting
    // because the weekly timetable was edited after the selected date.
    const previous = rowNumber ? logSheet.getRange(rowNumber, 1, 1, DASHBOARD.logHeaders.length).getDisplayValues()[0] : null;
    const details = lessonDetails_(input, previous);
    const meeting = classMeetingsFromRow_(classRow).find(function(item) { return item.weekday === lessonDay; });
    const row = [classId, date, previous ? previous[2] : classRow[1], previous ? previous[3] : classRow[2], previous ? previous[4] : meeting ? meeting.start : classRow[4], previous ? previous[5] : meeting ? meeting.end : classRow[5], previous ? previous[6] : meeting ? meeting.room : classRow[6], notes, rating, timestamp_(), lessonType, lessonStatus].concat(lessonDetailCells_(details));
    if (rowNumber) logSheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    else logSheet.appendRow(row);
    return {classId: classId, date: date, className: row[2], subject: row[3],
      start: storedTime_(row[4]), end: storedTime_(row[5]), room: row[6],
      notes: String(input.notes == null ? '' : input.notes).trim(), rating: rating || null,
      updatedAt: row[9], lessonType: lessonType, lessonStatus: lessonStatus,
      unit: details.unit, lessonTitle: details.lessonTitle, nextClassNotes: details.nextClassNotes};
  } finally {
    lock.releaseLock();
  }
}

function classMeetingsFromRow_(row) {
  const primary = {weekday: Number(row[3]), start: storedTime_(row[4]), end: storedTime_(row[5]), room: row[6] || ''};
  Object.assign(primary,timetableDetails_({shift:row[10],periodNumber:row[11],type:row[13],grade:row[14],hours:row[15]},primary.start,primary.end));
  const extras = row[9] ? JSON.parse(row[9]) : [];
  if (!Array.isArray(extras)) throw new Error('Additional meetings JSON must be an array for ' + row[0] + '.');
  return [primary].concat(extras.map(function(item) {
    return Object.assign({weekday:Number(item.weekday),start:storedTime_(item.start),end:storedTime_(item.end),room:item.room || ''}, timetableDetails_(item,storedTime_(item.start),storedTime_(item.end)));
  }));
}


function ensureArchivedLessonLogs_(spreadsheet) {
  const source = spreadsheet.getSheetByName(DASHBOARD.logs);
  const headers = source.getRange(1, 1, 1, source.getLastColumn()).getDisplayValues()[0];
  const archive = spreadsheet.getSheetByName(DASHBOARD.archivedLogs);
  if (archive) {
    const existing = archive.getRange(1, 1, 1, archive.getLastColumn()).getDisplayValues()[0];
    const oldWidth = existing.indexOf('Archive reason');
    if (oldWidth >= 0 && oldWidth < headers.length) {
      // Insert new data columns before archive metadata, preserving recovery checkboxes.
      if (existing.slice(0, oldWidth).some(function(header, index) { return header !== headers[index]; }) ||
          existing[oldWidth + 1] !== 'Archived at' || existing[oldWidth + 2] !== 'Recover') {
        throw new Error('ArchivedLessonLogs has different column headers. No archive data was changed.');
      }
      archive.insertColumnsBefore(oldWidth + 1, headers.length - oldWidth);
      archive.getRange(1, oldWidth + 1, 1, headers.length - oldWidth).setValues([headers.slice(oldWidth)]);
      archive.getRange(1, oldWidth + 1, archive.getMaxRows(), headers.length - oldWidth).setNumberFormat('@');
    }
  }
  ensureTab_(spreadsheet, DASHBOARD.archivedLogs, headers.concat(['Archive reason', 'Archived at', 'Recover']));
  return spreadsheet.getSheetByName(DASHBOARD.archivedLogs);
}

function archiveLog_(request) {
  const reason = text_(request.reason, 'Why', 1000, true);
  const date = date_(request.date);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const spreadsheet = spreadsheet_();
    const source = spreadsheet.getSheetByName(DASHBOARD.logs);
    const matches = findDateRows_(source, request.classId, date);
    if (matches.length !== 1) throw new Error('Expected one lesson record. Reload and check the sheet for duplicates.');
    const archive = ensureArchivedLessonLogs_(spreadsheet);
    const width = source.getLastColumn();
    const targetRow = archive.getLastRow() + 1;
    source.getRange(matches[0], 1, 1, width).copyTo(archive.getRange(targetRow, 1, 1, width));
    archive.getRange(targetRow, width + 1, 1, 2).setValues([[reason, timestamp_()]]);
    archive.getRange(targetRow, width + 3).insertCheckboxes();
    SpreadsheetApp.flush();
    source.deleteRow(matches[0]);
    return {classId: request.classId, date: date};
  } finally { lock.releaseLock(); }
}

function recoverArchivedLessonLogs() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let recovered = 0;
  let conflicts = 0;
  try {
    const spreadsheet = spreadsheet_();
    const source = spreadsheet.getSheetByName(DASHBOARD.logs);
    const archive = ensureArchivedLessonLogs_(spreadsheet);
    const width = source.getLastColumn();
    const rows = rowsWithDates_(archive, [1]);
    for (let index = rows.length - 1; index >= 0; index--) {
      if (String(rows[index][width + 2]).toLowerCase() !== 'true') continue;
      if (findDateRow_(source, rows[index][0], rows[index][1])) { conflicts++; continue; }
      archive.getRange(index + 2, 1, 1, width).copyTo(source.getRange(source.getLastRow() + 1, 1, 1, width));
      SpreadsheetApp.flush();
      archive.deleteRow(index + 2);
      recovered++;
    }
  } finally { lock.releaseLock(); }
  SpreadsheetApp.getUi().alert('Recovered ' + recovered + ' lesson records. ' + conflicts + ' conflicts left in the archive because that class and date already exist. Reload the dashboard to see recovered records.');
}

function editLog_(request) {
  const input = request.log || {};
  const date = date_(input.date);
  const notes = text_(input.notes, 'Notes', 5000, false);
  const type = text_(input.lessonType, 'Lesson type', 60, true);
  const status = text_(input.lessonStatus, 'Lesson status', 60, true);
  const rating = input.rating == null || input.rating === '' ? '' : Number(input.rating);
  if (rating !== '' && (!Number.isInteger(rating) || rating < 1 || rating > 5)) throw new Error('Choose a rating from 1 to 5.');
  const name = text_(input.className, 'Class name', 120, true);
  const subject = text_(input.subject, 'Subject', 120, true);
  const start = time_(input.start, 'Start time');
  const end = time_(input.end, 'End time');
  if (start >= end) throw new Error('End time must be after start time.');
  const room = text_(input.room, 'Room', 120, false);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = spreadsheet_().getSheetByName(DASHBOARD.logs);
    const matches = findDateRows_(sheet, input.classId, date);
    if (matches.length !== 1) throw new Error('Lesson no longer exists or has duplicates. Reload the dashboard.');
    const current = sheet.getRange(matches[0], 10).getDisplayValues()[0][0];
    if (String(current) !== String(input.updatedAt || '')) throw new Error('This lesson changed elsewhere. Reload before editing.');
    const updated = timestamp_();
    const previous = sheet.getRange(matches[0], 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const details = lessonDetails_(input, previous);
    sheet.getRange(matches[0], 3, 1, 13).setValues([[name, subject, start, end, room, notes, rating, updated, type, status].concat(lessonDetailCells_(details))]);
    return {classId: input.classId, date: date, className: name, subject: subject, start: start, end: end, room: room, notes: input.notes || '', rating: rating || null, updatedAt: updated, lessonType: type, lessonStatus: status,
      unit: details.unit, lessonTitle: details.lessonTitle, nextClassNotes: details.nextClassNotes};
  } finally { lock.releaseLock(); }
}
