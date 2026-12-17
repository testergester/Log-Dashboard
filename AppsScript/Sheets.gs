function ensureDashboardTabs_(spreadsheet) {
  if (!spreadsheet) throw new Error('The dashboard spreadsheet is unavailable. Run setupDashboard again.');
  ensureTimetableSheetSchema(spreadsheet.getSheetByName(DASHBOARD.timetable) || spreadsheet.insertSheet(DASHBOARD.timetable));
  ensureTab_(spreadsheet, DASHBOARD.logs, DASHBOARD.logHeaders);
  ensureArchivedLessonLogs_(spreadsheet);
  ensureTab_(spreadsheet, DASHBOARD.students, DASHBOARD.studentHeaders);
  ensureArchivedStudents_(spreadsheet);
  ensureTab_(spreadsheet, DASHBOARD.enrollments, DASHBOARD.enrollmentHeaders);
  ensureTab_(spreadsheet, DASHBOARD.checklists, DASHBOARD.checklistHeaders);
  ensureTab_(spreadsheet, DASHBOARD.studentRecords, DASHBOARD.studentRecordHeaders);
}

// Older ClassStudents sheets may derive column A from the student ID in B.
// Their digits-only suffix regex fails for the new eight-character IDs.
function repairLegacyClassStudentFormulas_(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count < 1) return 0;
  const formulas = sheet.getRange(2, 1, count, 1).getFormulas();
  let repaired = 0;
  formulas.forEach(function(row, index) {
    const rowNumber = index + 2;
    const match = String(row[0] || '').match(/^=REGEXEXTRACT\(\s*B(\d+)\s*,\s*"\^ST-\(\.\*\)-\\d\+\$"\s*\)$/i);
    if (!match || Number(match[1]) !== rowNumber) return;
    sheet.getRange(rowNumber, 1).setFormula('=REGEXEXTRACT(B' + rowNumber + ',"^ST-(.+)-[a-z0-9]{8}$")');
    repaired++;
  });
  return repaired;
}

function ensureTab_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);
  const existing = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  if (existing.every(function(value) { return !value; })) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#dfeaf9');
    sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@');
  } else {
    let populated = existing.length;
    while (populated && !existing[populated - 1]) populated--;
    if (headers.slice(0, populated).some(function(header, index) { return existing[index] !== header; })) {
      throw new Error(name + ' has different column headers. No data was changed on that tab.');
    }
    if (populated < headers.length) {
      const missing = headers.slice(populated);
      sheet.getRange(1, populated + 1, 1, missing.length).setValues([missing]);
      sheet.getRange(1, populated + 1, 1, missing.length).setFontWeight('bold').setBackground('#dfeaf9');
      sheet.getRange(1, populated + 1, sheet.getMaxRows(), missing.length).setNumberFormat('@');
    }
  }
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('Run setupDashboard before using the web app.');
  return SpreadsheetApp.openById(id);
}

function rows_(sheet) {
  if (!sheet) throw new Error('A required spreadsheet tab is missing. Run setupDashboard again.');
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getDisplayValues();
}

function studentIdLinks_(book) {
  const sheet = book.getSheetByName(DASHBOARD.studentIdLinks);
  return studentIdLinksFromRows_(sheet ? rows_(sheet) : []);
}

function studentIdLinksFromRows_(rows) {
  const links = new Map();
  rows.forEach(function(row) {
    if (!row[0] && !row[1]) return;
    if (!row[0] || !row[1] || links.has(row[0])) throw new Error('Review duplicate or incomplete rows in Student ID Links.');
    links.set(row[0], row[1]);
  });
  return links;
}

function currentStudentId_(links, id) {
  const seen = new Set();
  while (links.has(id) && links.get(id) !== id) {
    if (seen.has(id)) throw new Error('Review circular references in Student ID Links.');
    seen.add(id);
    id = links.get(id);
  }
  return id;
}

function rowsWithDates_(sheet, dateColumns) {
  const displayRows = rows_(sheet);
  if (!displayRows.length) return displayRows;
  const rawRows = sheet.getRange(2, 1, displayRows.length, sheet.getLastColumn()).getValues();
  displayRows.forEach(function(row, rowIndex) {
    dateColumns.forEach(function(columnIndex) {
      row[columnIndex] = sheetDate_(rawRows[rowIndex][columnIndex]) || row[columnIndex];
    });
  });
  return displayRows;
}

function sheetDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, DASHBOARD.timezone, 'yyyy-MM-dd');
  }
  const text = String(value == null ? '' : value).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

// Called under the save lock. Sheets can turn 8E-1 into 0.8, breaking
// the class/date lookup and the match with the original checklist JSON.
function writeMeetingRow_(sheet, rowNumber, row, classColumns) {
  const columns = classColumns.filter(function(column) {
    return /^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i.test(row[column - 1]);
  });
  if (!rowNumber && !columns.length) return sheet.appendRow(row);
  const target = rowNumber || sheet.getLastRow() + 1;
  if (!rowNumber && target > sheet.getMaxRows()) sheet.insertRowAfter(target - 1);
  columns.forEach(function(column) {
    sheet.getRange(target, column).setNumberFormat('@');
  });
  sheet.getRange(target, 1, 1, row.length).setValues([row]);
}

function findDateRow_(sheet, classId, date) {
  const matches = findDateRows_(sheet, classId, date);
  return matches.length ? matches[0] : 0;
}

function findDateRows_(sheet, classId, date) {
  const data = rowsWithDates_(sheet, [1]);
  const matches = [];
  for (let index = 0; index < data.length; index++) {
    if (String(data[index][0]).trim() === String(classId).trim() && data[index][1] === date) matches.push(index + 2);
  }
  return matches;
}

function findRow_(sheet, match) {
  const data = rows_(sheet);
  for (let index = 0; index < data.length; index++) if (match(data[index])) return index + 2;
  return 0;
}

function timetableColumns_(sheet) {
  return sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0] : [];
}

// A narrow editor entry point for upgrading an existing deployment.
function upgradeTimetableHeaders() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureTimetableSheetSchema(spreadsheet_().getSheetByName(DASHBOARD.timetable));
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
}

// Call inside a writer's script lock, or during explicit setup.
function ensureTimetableSheetSchema(sheet) {
  const headers = timetableColumns_(sheet);
  const required = DASHBOARD.timetableHeaders;
  const missing = required.filter(function(header) {
    if (headers.indexOf(header) !== headers.lastIndexOf(header)) throw new Error('Duplicate timetable column: ' + header);
    return !headers.includes(header);
  });
  if (missing.length) {
    const width = headers.length + missing.length;
    if (width > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
  }
  return headers.concat(missing);
}

function timetableRows_(sheet) {
  const data = rows_(sheet);
  if (!data.length) return [];
  const headers = timetableColumns_(sheet);
  const indices = DASHBOARD.timetableHeaders.map(function(header) { return headers.indexOf(header); });
  return data.map(function(row) { return indices.map(function(index) { return index < 0 ? '' : row[index]; }); });
}

function timetableClass_(row) {
  const meetings = classMeetingsFromRow_(row);
  return Object.assign({id:row[0], name:row[1], subject:row[2], meetings:meetings,
    active:String(row[7]).toLowerCase() !== 'false', updatedAt:row[8]}, meetings[0]);
}

// setValues interprets strings beginning with = as formulas. Retain the distinction
// between literal text and formulas when rewriting a rectangular batch.
function timetableWritableRows_(sheet, headers) {
  const height = sheet.getLastRow() - 1;
  if (height < 1) return [];
  const range = sheet.getRange(2, 1, height, headers.length);
  const formulas = range.getFormulas();
  return range.getValues().map(function(row, i) {
    return row.map(function(value, j) {
      return formulas[i][j] || (typeof value === 'string' && value.startsWith('=') ? "'" + value : value);
    });
  });
}

function timetableCells_(headers, previous, values) {
  const row = previous ? previous.slice() : Array(headers.length).fill('');
  values.forEach(function(value, index) { row[headers.indexOf(DASHBOARD.timetableHeaders[index])] = value; });
  return row;
}

function timetableDetails_(input, start, end) {
  const shift = input.shift || (start >= '13:00' ? 'Afternoon' : 'Morning');
  const period = Number(input.periodNumber || Math.max(1, Math.round((timeMinutes_(start) - (shift === 'Afternoon' ? 780 : 480)) / 50) + 1));
  const type = input.type || 'regular';
  const grade = input.grade === '' || input.grade == null ? '' : Number(input.grade);
  const hours = Number(input.hours || 1);
  if (!['Morning','Afternoon'].includes(shift) || !Number.isInteger(period) || period < 1 || period > 24 ||
      !['regular','eca','mc'].includes(type) || (grade !== '' && (!Number.isInteger(grade) || grade < 1 || grade > 12)) ||
      !Number.isFinite(hours) || hours <= 0 || hours > 24) throw new Error('Check the shift, period, grade and hours for this lesson.');
  return {shift:shift, periodNumber:period, timeRange:start + '–' + end, type:type, grade:grade, hours:hours};
}

function timetableRevision_(sheet) {
  return archiveHash_(timetableRows_(sheet).map(function(row) { return row.map(function(cell) { return cell || ''; }); }));
}
