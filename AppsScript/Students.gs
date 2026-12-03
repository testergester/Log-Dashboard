function saveStudent_(request) {
  const input = request.student || {};
  const name = text_(input.name, 'Student name', 120, true);
  const editingId = input.id ? String(input.id) : '';
  const classId = input.classId ? String(input.classId) : '';
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const spreadsheet = spreadsheet_();
    const sheet = spreadsheet.getSheetByName(DASHBOARD.students);
    const rowNumber = editingId ? findRow_(sheet, function(row) { return row[0] === editingId; }) : 0;
    if (editingId && !rowNumber) throw new Error('Student no longer exists. Reload the dashboard.');
    if (!editingId && !classId) throw new Error('Choose an official group for the new student.');
    if (classId) {
      const classSheet = spreadsheet.getSheetByName(DASHBOARD.timetable);
      const classRow = timetableRows_(classSheet).find(function(row) { return row[0] === classId && String(row[7]).toLowerCase() !== 'false'; });
      if (!classRow) throw new Error('Choose an active class.');
    }
    const officialGroupId = rowNumber ? sheet.getRange(rowNumber, 4).getDisplayValue() : classId;
    if (!officialGroupId) throw new Error('Student has no official group. Run the student ID migration.');
    if (rowNumber && classId && classId !== officialGroupId) throw new Error('A student’s official group cannot be changed.');
    const id = rowNumber ? editingId : newStudentId_(sheet, officialGroupId);
    const row = [id, name, timestamp_(), officialGroupId];
    if (rowNumber) sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    const enrollment = classId ? setEnrollmentRow_(spreadsheet, classId, id, true) : null;
    return {student: {id: id, name: String(input.name).trim(), updatedAt: row[2], officialGroupId: officialGroupId}, enrollment: enrollment};
  } finally {
    lock.releaseLock();
  }
}

function archiveStudent_(request) {
  const studentId = String(request.studentId || '').trim();
  if (!studentId) throw new Error('Choose a student to archive.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const spreadsheet = spreadsheet_();
    const students = spreadsheet.getSheetByName(DASHBOARD.students);
    const matches = [];
    rows_(students).forEach(function(row, index) {
      if (String(row[0] || '').trim() === studentId) matches.push(index + 2);
    });
    if (matches.length > 1) throw new Error('Students has duplicate IDs. Correct them before archiving. No student was removed.');
    const studentRow = matches.length ? matches[0] : 0;
    if (!studentRow) throw new Error('Student no longer exists. Reload the dashboard.');
    const student = students.getRange(studentRow, 1, 1, DASHBOARD.studentHeaders.length).getDisplayValues()[0];
    // Keep exact IDs consistent with attendance and membership joins.
    if (student[0] !== studentId) throw new Error('Student ID contains extra spaces. Correct it before archiving. No student was removed.');
    const groups = [];
    function addGroup(groupId, role) {
      if (!groupId) return;
      let entry = groups.find(function(item) { return item.groupId === groupId; });
      if (!entry) { entry = {groupId: groupId, roles: []}; groups.push(entry); }
      if (entry.roles.indexOf(role) < 0) entry.roles.push(role);
    }
    addGroup(student[3], 'official');
    const enrollments = spreadsheet.getSheetByName(DASHBOARD.enrollments);
    const enrollmentRows = [];
    rows_(enrollments).forEach(function(row, index) {
      if (row[1] !== studentId) return;
      enrollmentRows.push(index + 2);
      addGroup(row[0], 'enrolled');
    });
    const checklists = spreadsheet.getSheetByName(DASHBOARD.checklists);
    rowsWithDates_(checklists, [1]).forEach(function(row) {
      if (!row[4]) return;
      const payload = parseChecklistJson_(row[4], row[0], row[1], row[2]);
      if (payload.records.some(function(record) { return record.studentId === studentId; })) addGroup(row[0], 'attendance');
    });
    const legacyRecords = spreadsheet.getSheetByName(DASHBOARD.studentRecords);
    rows_(legacyRecords).forEach(function(row) {
      if (row[3] === studentId) addGroup(row[0], 'attendance');
    });
    const archived = ensureArchivedStudents_(spreadsheet);
    const archiveRows = rows_(archived);
    let lastRecordRow = 1;
    archiveRows.forEach(function(row, index) {
      // Empty Recover checkboxes are not archive records. appendRow would
      // place new entries below any prefilled FALSE values in that column.
      if (!row.slice(0, 6).some(function(value) { return String(value).trim(); })) return;
      lastRecordRow = index + 2;
      const ids = JSON.parse(row[3] || '[]');
      if (!Array.isArray(ids)) throw new Error('ArchivedStudents has invalid Student IDs JSON. Correct it before archiving. No student was removed.');
      if (String(row[0] || '').trim() === studentId || ids.some(function(id) { return String(id).trim() === studentId; })) {
        throw new Error('Student ID already exists in ArchivedStudents. Review the archive before retrying. No student was removed.');
      }
    });
    const archiveEntry = [studentId, student[1], JSON.stringify(groups), JSON.stringify([studentId]), today_(), student[3], false];
    const targetRow = lastRecordRow + 1;
    if (targetRow > archived.getMaxRows()) archived.insertRowsAfter(archived.getMaxRows(), targetRow - archived.getMaxRows());
    archived.getRange(targetRow, 1, 1, archiveEntry.length).setValues([archiveEntry]);
    archived.getRange(targetRow, 7).setNumberFormat('General')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    // Confirm the archive is persisted before removing any source rows.
    SpreadsheetApp.flush();
    const saved = archived.getRange(targetRow, 1, 1, 6).getDisplayValues()[0];
    if (archiveEntry.slice(0, 6).some(function(value, index) { return saved[index] !== String(value); })) {
      throw new Error('Student archive could not be verified. No student was removed. Check ArchivedStudents before retrying.');
    }
    enrollmentRows.reverse().forEach(function(row) { enrollments.deleteRow(row); });
    students.deleteRow(studentRow);
    return loadDashboard_();
  } finally {
    lock.releaseLock();
  }
}

function ensureArchivedStudents_(spreadsheet) {
  ensureTab_(spreadsheet, DASHBOARD.archivedStudents, DASHBOARD.archivedStudentHeaders);
  const sheet = spreadsheet.getSheetByName(DASHBOARD.archivedStudents);
  if (sheet.getMaxRows() < 2) sheet.insertRowsAfter(1, 1);
  // Setting validation preserves existing selections when setup runs again.
  sheet.getRange(2, 7, sheet.getMaxRows() - 1, 1)
    .setNumberFormat('General')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  return sheet;
}

function recoverArchivedStudents() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let recovered = 0;
  const skipped = [];
  try {
    const spreadsheet = spreadsheet_();
    const archive = ensureArchivedStudents_(spreadsheet);
    const students = spreadsheet.getSheetByName(DASHBOARD.students);
    const enrollments = spreadsheet.getSheetByName(DASHBOARD.enrollments);
    const activeClasses = new Set(timetableRows_(spreadsheet.getSheetByName(DASHBOARD.timetable))
      .filter(function(row) { return row[0] && String(row[7]).toLowerCase() !== 'false'; })
      .map(function(row) { return row[0]; }));
    const rows = rows_(archive);
    for (let index = rows.length - 1; index >= 0; index--) {
      const row = rows[index];
      if (String(row[6]).toLowerCase() !== 'true') continue;
      const label = 'Row ' + (index + 2) + ' (' + (row[1] || row[0] || 'unnamed') + ')';
      if (!row[0] || !row[1] || !row[5]) {
        skipped.push(label + ': missing student ID, name or official group.'); continue;
      }
      if (findRow_(students, function(student) { return student[0] === row[0]; }) ||
          findRow_(enrollments, function(enrollment) { return enrollment[1] === row[0]; })) {
        skipped.push(label + ': student ID already exists in Students or ClassStudents.'); continue;
      }
      let groups;
      try {
        groups = JSON.parse(row[2] || '[]');
        if (!Array.isArray(groups) || groups.some(function(group) {
          return !group || typeof group.groupId !== 'string' || !group.groupId || !Array.isArray(group.roles);
        })) throw new Error('Invalid groups');
      } catch (error) {
        skipped.push(label + ': invalid Previous groups JSON.'); continue;
      }
      // Attendance-only groups are historical visits, not class memberships.
      const classIds = Array.from(new Set([row[5]].concat(groups.filter(function(group) {
        return group.roles.indexOf('official') >= 0 || group.roles.indexOf('enrolled') >= 0;
      }).map(function(group) { return group.groupId; }))));
      const unavailable = classIds.filter(function(id) { return !activeClasses.has(id); });
      if (unavailable.length) {
        skipped.push(label + ': missing or archived classes: ' + unavailable.join(', ') + '.'); continue;
      }
      const studentCount = students.getLastRow();
      const enrollmentCount = enrollments.getLastRow();
      try {
        students.appendRow([row[0], row[1], timestamp_(), row[5]]);
        classIds.forEach(function(classId) { setEnrollmentRow_(spreadsheet, classId, row[0], true); });
        SpreadsheetApp.flush();
      } catch (error) {
        // Keep the archive row available and undo this student's partial writes.
        while (enrollments.getLastRow() > enrollmentCount) enrollments.deleteRow(enrollments.getLastRow());
        while (students.getLastRow() > studentCount) students.deleteRow(students.getLastRow());
        throw error;
      }
      archive.deleteRow(index + 2);
      recovered++;
    }
  } finally { lock.releaseLock(); }
  SpreadsheetApp.getUi().alert('Recovered ' + recovered + ' students. ' + skipped.length +
    ' students left checked in the archive.' + (skipped.length ? '\n\n' + skipped.join('\n') : '') +
    '\n\nReload the dashboard to see recovered students.');
}

// Run from the spreadsheet's Teaching Dashboard menu. Compare exact displayed
// IDs, including case and whitespace, because the dashboard joins them exactly.
function checkStudentSheetIds() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('Open the dashboard spreadsheet to check student IDs.');
  const students = spreadsheet.getSheetByName(DASHBOARD.students);
  const enrollments = spreadsheet.getSheetByName(DASHBOARD.enrollments);
  if (!students || !enrollments) throw new Error('Students or ClassStudents is missing. Run setupDashboard first.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const studentRows = rows_(students);
    const enrollmentRows = rows_(enrollments);
    const studentIds = new Set(studentRows.map(function(row) { return String(row[0] || ''); })
      .filter(function(id) { return id.trim(); }));
    const enrollmentIds = new Set(enrollmentRows.map(function(row) { return String(row[1] || ''); })
      .filter(function(id) { return id.trim(); }));
    const colors = {matched: '#e7f6ee', studentsOnly: '#fff0d8', enrollmentsOnly: '#ffe5e5'};
    if (studentRows.length) {
      students.getRange(2, 1, studentRows.length, DASHBOARD.studentHeaders.length).setBackgrounds(
        studentRows.map(function(row) {
          const id = String(row[0] || '');
          const color = !id.trim() ? null : enrollmentIds.has(id) ? colors.matched : colors.studentsOnly;
          return Array(DASHBOARD.studentHeaders.length).fill(color);
        }));
    }
    if (enrollmentRows.length) {
      enrollments.getRange(2, 1, enrollmentRows.length, DASHBOARD.enrollmentHeaders.length).setBackgrounds(
        enrollmentRows.map(function(row) {
          const id = String(row[1] || '');
          const color = !id.trim() ? null : studentIds.has(id) ? colors.matched : colors.enrollmentsOnly;
          return Array(DASHBOARD.enrollmentHeaders.length).fill(color);
        }));
    }
    const result = {
      matched: [...studentIds].filter(function(id) { return enrollmentIds.has(id); }).length,
      studentsOnly: [...studentIds].filter(function(id) { return !enrollmentIds.has(id); }).length,
      classStudentsOnly: [...enrollmentIds].filter(function(id) { return !studentIds.has(id); }).length
    };
    SpreadsheetApp.flush();
    spreadsheet.toast(result.matched + ' green, ' + result.studentsOnly + ' orange, ' +
      result.classStudentsOnly + ' red IDs. Review the colored rows in Students and ClassStudents.',
    'Student ID check', 10);
    return result;
  } finally {
    lock.releaseLock();
  }
}

function studentGroupSegment_(groupId) {
  const segment = String(groupId || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!segment) throw new Error('Official group ID cannot form a student ID.');
  return segment;
}

function newStudentId_(sheet, groupId, usedIds) {
  const used = usedIds || new Set(rows_(sheet).map(function(row) { return row[0]; }));
  const spreadsheet = sheet.getParent && sheet.getParent();
  if (spreadsheet) studentIdLinks_(spreadsheet).forEach(function(next, before) { used.add(before); used.add(next); });
  const archived = spreadsheet && spreadsheet.getSheetByName(DASHBOARD.archivedStudents);
  if (archived) rows_(archived).forEach(function(row) {
    if (row[0]) used.add(row[0]);
    JSON.parse(row[3] || '[]').forEach(function(id) { used.add(id); });
  });
  const prefix = 'ST-' + studentGroupSegment_(groupId) + '-';
  for (let attempt = 0; attempt < 100; attempt++) {
    const random = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 10), 16).toString(36).padStart(8, '0');
    const id = prefix + random;
    if (!used.has(id)) { used.add(id); return id; }
  }
  throw new Error('Could not generate a unique student ID. Try again.');
}

// Fill complete rows entered or pasted directly into the Students sheet.
// The ID is created once, after both name (B) and official group (D) exist.
function fillMissingStudentIds_(spreadsheet, firstRow, lastRow) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = spreadsheet.getSheetByName(DASHBOARD.students);
    const start = Math.max(2, firstRow || 2);
    const end = Math.min(lastRow || sheet.getLastRow(), sheet.getLastRow());
    if (end < start) return 0;
    const rows = sheet.getRange(start, 1, end - start + 1, DASHBOARD.studentHeaders.length).getDisplayValues();
    const idFormulas = sheet.getRange(start, 1, rows.length, 1).getFormulas();
    const usedIds = new Set(rows_(sheet).map(function(row) { return row[0]; }).filter(Boolean));
    const activeGroups = new Set(timetableRows_(spreadsheet.getSheetByName(DASHBOARD.timetable))
      .filter(function(row) { return row[0] && String(row[7]).toLowerCase() !== 'false'; })
      .map(function(row) { return row[0]; }));
    const generated = [];
    const stamp = timestamp_();
    rows.forEach(function(row, index) {
      const name = String(row[1] || '').trim();
      const groupId = String(row[3] || '').trim();
      if (row[0] || idFormulas[index][0] || !name || !groupId || !activeGroups.has(groupId)) return;
      generated.push({row: start + index, id: newStudentId_(sheet, groupId, usedIds),
        groupId: groupId, needsTimestamp: !row[2]});
    });
    if (!generated.length) return 0;
    writeStudentColumnRuns_(sheet, 1, generated.map(function(item) { return {row: item.row, value: item.id}; }));
    writeStudentColumnRuns_(sheet, 3, generated.filter(function(item) { return item.needsTimestamp; })
      .map(function(item) { return {row: item.row, value: stamp}; }));

    const enrollmentSheet = spreadsheet.getSheetByName(DASHBOARD.enrollments);
    const existing = new Set(rows_(enrollmentSheet).filter(function(row) {
      return String(row[4]).toLowerCase() !== 'false';
    }).map(function(row) { return row[0] + '\u0000' + row[1]; }));
    const joinedOn = today_();
    const enrollments = generated.filter(function(item) {
      return !existing.has(item.groupId + '\u0000' + item.id);
    }).map(function(item) { return [item.groupId, item.id, joinedOn, '', true, stamp]; });
    if (enrollments.length) {
      const nextRow = enrollmentSheet.getLastRow() + 1;
      const missingRows = nextRow + enrollments.length - 1 - enrollmentSheet.getMaxRows();
      if (missingRows > 0) enrollmentSheet.insertRowsAfter(enrollmentSheet.getMaxRows(), missingRows);
      enrollmentSheet.getRange(nextRow, 1, enrollments.length, DASHBOARD.enrollmentHeaders.length).setValues(enrollments);
    }
    return generated.length;
  } finally {
    lock.releaseLock();
  }
}

function writeStudentColumnRuns_(sheet, column, cells) {
  for (let index = 0; index < cells.length;) {
    let end = index + 1;
    while (end < cells.length && cells[end].row === cells[end - 1].row + 1) end++;
    sheet.getRange(cells[index].row, column, end - index, 1)
      .setValues(cells.slice(index, end).map(function(item) { return [item.value]; }));
    index = end;
  }
}

function setEnrollment_(request) {
  const classId = String(request.classId || '');
  const studentId = String(request.studentId || '');
  if (typeof request.active !== 'boolean') throw new Error('Enrollment status is required.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const spreadsheet = spreadsheet_();
    const classRow = timetableRows_(spreadsheet.getSheetByName(DASHBOARD.timetable)).find(function(row) {
      return row[0] === classId && String(row[7]).toLowerCase() !== 'false';
    });
    if (!classRow) throw new Error('Choose an active class.');
    const studentRow = findRow_(spreadsheet.getSheetByName(DASHBOARD.students), function(row) { return row[0] === studentId; });
    if (!studentRow) {
      throw new Error('Student no longer exists. Reload the dashboard.');
    }
    if (request.active && spreadsheet.getSheetByName(DASHBOARD.students).getRange(studentRow, 4).getDisplayValue() !== classId) {
      throw new Error('Other classes use one-meeting guest attendance, not ongoing enrollment.');
    }
    return setEnrollmentRow_(spreadsheet, classId, studentId, request.active);
  } finally {
    lock.releaseLock();
  }
}

function setEnrollmentRow_(spreadsheet, classId, studentId, active) {
  const sheet = spreadsheet.getSheetByName(DASHBOARD.enrollments);
  const rowNumber = findRow_(sheet, function(row) {
    return row[0] === classId && row[1] === studentId && String(row[4]).toLowerCase() !== 'false';
  });
  if (active) {
    if (rowNumber) {
      const row = sheet.getRange(rowNumber, 1, 1, DASHBOARD.enrollmentHeaders.length).getDisplayValues()[0];
      return {classId: classId, studentId: studentId, joinedOn: row[2], leftOn: '', active: true};
    }
    const joinedOn = today_();
    sheet.appendRow([classId, studentId, joinedOn, '', true, timestamp_()]);
    return {classId: classId, studentId: studentId, joinedOn: joinedOn, leftOn: '', active: true};
  } else {
    if (!rowNumber) throw new Error('Student is not in this class.');
    const joinedOn = sheet.getRange(rowNumber, 3).getDisplayValue();
    const leftOn = today_();
    sheet.getRange(rowNumber, 4, 1, 3).setValues([[leftOn, false, timestamp_()]]);
    return {classId: classId, studentId: studentId, joinedOn: joinedOn, leftOn: leftOn, active: false};
  }
}

function today_() {
  return Utilities.formatDate(new Date(), DASHBOARD.timezone, 'yyyy-MM-dd');
}

function enrolledOn_(row, date) {
  return row[2] <= date && (!row[3] || date < row[3]);
}
