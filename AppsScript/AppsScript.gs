/**
 * TEACHING DASHBOARD BACKEND
 *
 * Paste this file into Extensions > Apps Script for the spreadsheet you want to use.
 * In Project Settings > Script properties, add:
 *   OWNER_USERNAME = your chosen username
 *   SETUP_PASSWORD = a new password of at least 12 characters
 * Run setupDashboard after installing or updating this script. It creates missing
 * tabs, hashes a new SETUP_PASSWORD if provided, and deletes that property.
 * Then deploy as a Web app: Execute as Me; access Anyone.
 * Never put the password, hash, or script properties in GitHub Pages files.
 *
 * The GitHub Pages dashboard sends text/plain JSON POSTs and reads the JSON
 * response after the Apps Script redirect. ALLOWED_ORIGIN is only used by the
 * older hidden-frame response path; if used, set the exact origin without a
 * trailing slash, such as https://your-name.github.io.
 */

const DASHBOARD = Object.freeze({
  timezone: 'Asia/Tashkent',
  loginBlockSeconds: 900,
  loginLimit: 5,
  sessionLifetimeMs: 24 * 60 * 60 * 1000,
  hashRounds: 12000,
  timetable: 'Timetable',
  weeklyView: 'WeeklyView',
  logs: 'LessonLogs',
  archivedLogs: 'ArchivedLessonLogs',
  students: 'Students',
  archivedStudents: 'ArchivedStudents',
  enrollments: 'ClassStudents',
  studentIdLinks: 'Student ID Links',
  checklists: 'AttendanceChecklists',
  studentRecords: 'StudentMeetingRecords',
  timetableHeaders: ['Class ID', 'Class name', 'Subject', 'Weekday', 'Start time', 'End time', 'Room', 'Active', 'Updated at', 'Additional meetings JSON', 'Shift', 'Period', 'Time range', 'Type', 'Grade', 'Hours'],
  logHeaders: ['Class ID', 'Lesson date', 'Class name', 'Subject', 'Start time', 'End time', 'Room', 'Notes', 'Rating', 'Updated at', 'Lesson type', 'Lesson status', 'Unit', 'Lesson title', 'Notes for next class'],
  studentHeaders: ['Student ID', 'Name', 'Updated at', 'Official Group ID'],
  archivedStudentHeaders: ['Student ID', 'Full name', 'Previous groups JSON', 'Student IDs JSON', 'Removed on', 'Official Group ID', 'Recover'],
  enrollmentHeaders: ['Class ID', 'Student ID', 'Joined on', 'Left on', 'Active', 'Updated at'],
  studentIdLinkHeaders: ['Previous Student ID', 'Current Student ID', 'Changed at'],
  checklistHeaders: ['Class ID', 'Lesson date', 'Revision', 'Updated at', 'Checklist JSON'],
  studentRecordHeaders: ['Class ID', 'Lesson date', 'Revision', 'Student ID', 'Attendance', 'Participation', 'Note', 'Updated at']
});

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Teaching Dashboard')
    .addItem('Recover checked lesson logs', 'recoverArchivedLessonLogs')
    .addItem('Recover checked students', 'recoverArchivedStudents')
    .addItem('Check student IDs', 'checkStudentSheetIds')
    .addToUi();
}

function setupDashboard() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('Open this script from the target Google Sheet.');
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SPREADSHEET_ID', spreadsheet.getId());
  ensureDashboardTabs_(spreadsheet);
  ensureTab_(spreadsheet, MPR_SHEET, MPR_HEADERS);
  repairLegacyClassStudentFormulas_(spreadsheet.getSheetByName(DASHBOARD.enrollments));
  fillMissingStudentIds_(spreadsheet);
  sortTimetable_(spreadsheet.getSheetByName(DASHBOARD.timetable));
  SpreadsheetApp.flush();
  refreshWeeklyView_(spreadsheet);

  const username = (props.getProperty('OWNER_USERNAME') || '').trim();
  const temporaryPassword = props.getProperty('SETUP_PASSWORD');
  if (!username) throw new Error('Set OWNER_USERNAME in Script properties.');
  if (temporaryPassword) {
    if (temporaryPassword.length < 12) throw new Error('SETUP_PASSWORD must have at least 12 characters.');
    const salt = Utilities.getUuid() + Utilities.getUuid();
    props.setProperties({PASSWORD_SALT: salt, PASSWORD_HASH: hashPassword_(temporaryPassword, salt)});
    props.deleteProperty('SETUP_PASSWORD');
  }
  if (!props.getProperty('PASSWORD_HASH')) {
    throw new Error('Set SETUP_PASSWORD in Script properties, then run setupDashboard again.');
  }
  Logger.log('Dashboard setup complete. Spreadsheet ID: ' + spreadsheet.getId());
}

function doPost(e) {
  let request = {};
  const started = Date.now();
  try {
    const contents = e && e.postData && e.postData.contents;
    if (!contents) throw new Error('Missing request body.');
    if (contents.length > 50000) throw new Error('Request is too large.');
    request = JSON.parse((e.parameter && e.parameter.payload) || contents);
    if (request.replyOrigin && !isAllowedOrigin_(request.replyOrigin)) {
      throw new Error('Set ALLOWED_ORIGIN to the dashboard website origin in Script properties.');
    }
    if (typeof logDashboardRequest_ === "function") logDashboardRequest_("request-start", request, started);
    const action = request && request.action;
    let data;
    switch (action) {
      case 'login': data = login_(request); break;
      case 'logout': data = logout_(request); break;
      case 'load': requireSession_(request); data = loadDashboard_(request.includeMpr === true, request.includeArchivedLessonNotes === true); break;
      case 'extractTimetable': requireSession_(request); data = extractTimetable_(request); break;
      case 'timetableRevision': requireSession_(request); data = {revision:timetableRevision_(spreadsheet_().getSheetByName(DASHBOARD.timetable))}; break;
      case 'replaceTimetable': requireSession_(request); data = replaceTimetable_(request); break;
      case 'restoreImportHistory': requireSession_(request); data = restoreImportHistory_(); break;
      case 'restoreArchiveChoices': requireSession_(request); data = restoreArchiveChoices_(request); break;
      case 'restorePreview': requireSession_(request); data = restorePreview_(request); break;
      case 'restoreCommit': requireSession_(request); data = restoreCommit_(request); break;
      case 'archivePreview': requireSession_(request); data = archivePreview_(request); break;
      case 'archiveCommit': requireSession_(request); data = archiveCommit_(request); break;
      case 'archiveBrowse': requireSession_(request); data = archiveBrowser_(request); break;
      case 'archiveNoteChoices': requireSession_(request); data = archiveNoteChoices_(request); break;
      case 'archiveNotePreview': requireSession_(request); data = archiveNotePreview_(request); break;
      case 'archiveNoteCommit': requireSession_(request); data = archiveNoteCommit_(request); break;
      case 'saveMpr': requireSession_(request); data = saveMpr_(request); break;
      case 'saveClass': requireSession_(request); data = saveClass_(request); break;
      case 'archiveClass': requireSession_(request); data = archiveClass_(request); break;
      case 'archiveLog': requireSession_(request); data = archiveLog_(request); break;
      case 'editLog': requireSession_(request); data = editLog_(request); break;
      case 'saveLog': requireSession_(request); data = saveLog_(request); break;
      case 'saveStudent': requireSession_(request); data = saveStudent_(request); break;
      case 'archiveStudent': requireSession_(request); data = archiveStudent_(request); break;
      case 'setEnrollment': requireSession_(request); data = setEnrollment_(request); break;
      case 'saveChecklist': requireSession_(request); data = saveChecklist_(request); break;
      default: throw new Error('Unknown action.');
    }
    if (typeof logDashboardRequest_ === "function") logDashboardRequest_("request-success", request, started);
    return response_({ok: true, data: data, requestId: request.requestId}, request);
  } catch (error) {
    if (typeof logDashboardRequest_ === "function") logDashboardRequest_("request-failure", request, started, error);
    return response_({ok: false, error: String(error.message || error), requestId: request.requestId}, request);
  }
}

function doGet() {
  return json_({ok: true, data: {service: 'Teaching Dashboard', status: 'ready'}});
}
