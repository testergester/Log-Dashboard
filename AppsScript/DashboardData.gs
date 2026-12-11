function loadDashboard_(includeMpr, includeArchivedLessonNotes) {
  const spreadsheet = spreadsheet_();
  const studentLinks = studentIdLinks_(spreadsheet);
  const studentId = function(id) { return currentStudentId_(studentLinks, id); };
  const currentMark = function(record) { return Object.assign({}, record, {studentId: studentId(record.studentId)}); };
  const logSheet = spreadsheet.getSheetByName(DASHBOARD.logs);
  const lessonDetailHeaders = logSheet.getLastColumn() >= 15 ? logSheet.getRange(1, 13, 1, 3).getDisplayValues()[0] : [];
  // Setup and timetable writes maintain the sheets. Reads must not rewrite
  // them; opening the dashboard should only load records.
  const classes = timetableRows_(spreadsheet.getSheetByName(DASHBOARD.timetable)).filter(function(row) { return row[0]; }).map(timetableClass_);
  const logs = rowsWithDates_(spreadsheet.getSheetByName(DASHBOARD.logs), [1]).map(function(row) {
    return {classId: row[0], date: row[1], className: row[2], subject: row[3], start: storedTime_(row[4]), end: storedTime_(row[5]), room: row[6], notes: row[7], rating: Number(row[8]) || null, updatedAt: row[9], lessonType: row[10] || 'Lesson', lessonStatus: row[11] || 'Done', unit: row[12] || '', lessonTitle: row[13] || '', nextClassNotes: row[14] || ''};
  }).filter(function(item) { return item.classId && item.date; });
  const students = rows_(spreadsheet.getSheetByName(DASHBOARD.students)).map(function(row) {
    return {id: row[0], name: row[1], updatedAt: row[2], officialGroupId: row[3]};
  }).filter(function(item) { return item.id; });
  const archiveSheet = spreadsheet.getSheetByName(DASHBOARD.archivedStudents);
  const archivedStudents = archiveSheet ? rows_(archiveSheet).map(function(row) {
    return {id: row[0], name: row[1], groups: JSON.parse(row[2] || '[]'),
      ids: JSON.parse(row[3] || '[]'), removedOn: row[4], officialGroupId: row[5]};
  }).filter(function(item) { return item.id; }) : [];
  const enrollments = rowsWithDates_(spreadsheet.getSheetByName(DASHBOARD.enrollments), [2, 3]).map(function(row) {
    return {classId: row[0], studentId: studentId(row[1]), joinedOn: row[2], leftOn: row[3],
      active: String(row[4]).toLowerCase() !== 'false'};
  }).filter(function(item) { return item.classId && item.studentId; });
  const checklistByMeeting = {};
  rowsWithDates_(spreadsheet.getSheetByName(DASHBOARD.checklists), [1]).map(function(row) {
    const payload = row[4] ? parseChecklistJson_(row[4], row[0], row[1], row[2]) : null;
    return {classId: row[0], date: row[1], revision: row[2], updatedAt: row[3],
      storage: payload ? 'json-v1' : 'legacy-rows', recordCount: payload ? payload.records.length : null,
      classInfo: payload ? payload.classInfo : null, records: payload ? payload.records.map(currentMark) : null};
  }).filter(function(item) { return item.classId && item.date && item.revision; }).forEach(function(item) {
    // A class can have only one attendance record per date. If historical
    // duplicates exist, expose only the last row until it is next corrected.
    checklistByMeeting[item.classId + '|' + item.date] = item;
  });
  const checklists = Object.keys(checklistByMeeting).map(function(key) { return checklistByMeeting[key]; });
  const legacyRevisions = {};
  checklists.filter(function(item) { return !item.records; }).forEach(function(item) {
    legacyRevisions[item.classId + '|' + item.date] = item.revision;
  });
  const legacyStudentRecords = Object.keys(legacyRevisions).length
    ? rowsWithDates_(spreadsheet.getSheetByName(DASHBOARD.studentRecords), [1]).filter(function(row) {
        return row[2] === legacyRevisions[row[0] + '|' + row[1]];
      }).map(function(row) {
        return {classId: row[0], date: row[1], studentId: studentId(row[3]), attendance: row[4], participation: Number(row[5]), note: row[6], updatedAt: row[7]};
      }) : [];
  const studentRecords = [];
  checklists.forEach(function(item) {
    if (item.records) {
      item.records.forEach(function(record) {
        studentRecords.push({classId: item.classId, date: item.date, studentId: record.studentId,
          studentName: record.studentName, attendance: record.attendance,
          participation: Number(record.participation), note: record.note, updatedAt: item.updatedAt});
      });
    } else {
      legacyStudentRecords.filter(function(record) {
        return record.classId === item.classId && record.date === item.date;
      }).forEach(function(record) { studentRecords.push(record); });
    }
  });
  const mprSheet = includeMpr && typeof MPR_SHEET === 'string' && spreadsheet.getSheetByName(MPR_SHEET);
  let mprRecords = null, mprError = '';
  if (mprSheet) {
    try {
      mprRecords = loadMpr_(mprSheet);
      mprRecords.forEach(function(record) {
        if (Array.isArray(record.value?.attendees)) record.value.attendees.forEach(function(attendee) {
          if (attendee?.id) attendee.id = studentId(attendee.id);
        });
      });
    }
    catch (error) { mprError = 'Could not read MprRecords. Review the MPR sheet for incomplete rows, then reload.'; }
  }
  const archive = typeof archiveEvidence_ === 'function'
    ? archiveEvidence_(spreadsheet, includeMpr ? 'MPR' : 'Dashboard') : {students: [], closed: []};
  const existingIds = new Set(students.concat(archivedStudents).map(function(student) { return student.id; }));
  archive.students.forEach(function(student) {
    const id = studentId(student.id);
    if (existingIds.has(id)) return;
    existingIds.add(id);
    archivedStudents.push({id: id, ids: [student.id], name: student.name, officialGroupId: student.officialGroupId, groups: []});
  });
  if (includeMpr) {
    archive.marks = (archive.marks || []).map(currentMark);
    archive.students = archive.students.map(function(student) { return Object.assign({}, student, {id: studentId(student.id)}); });
  }
  let archivedLessonNotes, archivedLessonNotesError;
  if (includeArchivedLessonNotes && typeof assignedArchiveNotes_ === 'function') {
    try {
      archivedLessonNotes = assignedArchiveNotes_(spreadsheet, classes);
    } catch (error) {
      archivedLessonNotesError = 'Could not load assigned archive notes. Reload to try again.';
    }
  }
  return {archivedMeetings: archive.closed, archivedLessonNotes: archivedLessonNotes, archivedLessonNotesError: archivedLessonNotesError,
    mprArchiveEvidence: includeMpr ? archive : undefined, mprRecords: mprRecords, mprError: mprError, classes: classes, logs: logs, students: students, archivedStudents: archivedStudents, enrollments: enrollments,
    studentIdLinks: Array.from(studentLinks, function(link) { return [link[0], studentId(link[0])]; }),
    checklists: checklists, studentRecords: studentRecords, attendanceStorage: 'json-v1',
    meetingScheduleVersion: 1, studentArchiveVersion: 1, extendedAttendanceVersion: 1,
    lessonDetailsVersion: lessonDetailHeaders.join('|') === 'Unit|Lesson title|Notes for next class' ? 1 : 0,
    timezone: DASHBOARD.timezone};
}
