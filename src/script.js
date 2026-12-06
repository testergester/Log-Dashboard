import { store, schoolClient, initializeAccess } from './app-access.js';
import { attachArchives } from './archives.js';
import { attachTimetableImport } from './timetable-import.js';
import { attachStudentImport } from './student-import.js';
import { attachMarkbook } from './markbook-ui.js';
import { attachGroupsManager } from './groups-ui.js';
import { attachAdminDashboard } from './admin-ui.js';
import { installCrashLog, recordError } from './crash-log.js';
import {
  clearDraft as clearPersistedDraft,
  clearScopeDrafts,
  createDraftStore,
  draftScopeFor,
} from './draft-store.js';
import {
  LESSON_DETAIL_FIELDS,
  addDays,
  canonicalTime,
  formatDate,
  minutes,
  timeNowInTashkent,
  todayInTashkent,
} from './classic/date-time.js';
import { createScheduleView } from './classic/schedule-view.js';
import { createAttendanceView } from './classic/attendance-view.js';
import { createLessonView } from './classic/lesson-view.js';
import { createClassDialog } from './classic/class-dialog.js';

"use strict";

installCrashLog({ page: 'classic', version: '2.0.0' });
const classicDrafts = createDraftStore();

const $ = (selector) => document.querySelector(selector);
const state = {
  token: "",
  mode: "independent",
  school: null,
  member: null,
  gradingSettings: null,
  assessments: [],
  archivedAssessments: [],
  termFormative: [],
  teachers: [],
  assignments: [],
  transfers: [],
  auditEvents: [],
  ready: false,
  historyAll: false,
  archivedLogs: [],
  draftBases: new Map(),
  checklistBases: new Map(),
  classes: [],
  logs: [],
  students: [],
  archivedStudents: [],
  enrollments: [],
  checklists: [],
  studentRecords: [],
  studentsReady: false,
  meetingScheduleReady: false,
  studentArchiveReady: false,
  extendedAttendanceReady: false,
  lessonDetailsReady: false,
  rosterAudit: null,
  rosterAuditBusy: false,
  selectedDate: todayInTashkent(),
  selectedClassId: "",
  selectedStudentId: "",
  view: "day",
  groupFilter: "",
  savingAll: false,
  drafts: new Map(),
  checklistDrafts: new Map(),
  savingLessonKey: "",
  savingChecklistKey: "",
  pending: false,
  attendanceHistory: [],
  attendanceHistoryIndex: 0
};

const scheduleView = createScheduleView({
  $,
  state,
  onSaveDrafts: () => { saveDraft(); saveChecklistDraft(); },
  onChangeDate: changeDate,
  onRender: render,
});
const {
  logFor,
  lessonsOn,
  filteredLessons,
  renderWeekStrip,
  renderSchedule,
  renderClassFilters,
  renderWeekPreview,
  bindWeekPreviewEvents,
} = scheduleView;

function selectedLesson() {
  return lessonsOn(state.selectedDate).find(item => item.id === state.selectedClassId);
}

const lessonView = createLessonView({
  $,
  state,
  lessonsOn,
  logFor,
  onUpdateTeachingSaveState: updateTeachingSaveState,
  onRequest: request,
  onUpsert: upsert,
  onFinishWrite: finishWrite,
});
const {
  draftKey,
  readLessonNotes,
  saveDraft,
  readLessonDetails,
  lessonTypeValue,
  lessonStatusValue,
  renderLesson,
  renderPreviousNotes,
  getEditingRecord,
  bindLessonEvents,
} = lessonView;

const attendanceView = createAttendanceView({
  $,
  state,
  selectedLesson,
  onSaveLessonDraft: saveDraft,
  onRequest: request,
  onApplyDashboardData: applyDashboardData,
  onHandleError: handleError,
  onUpdateTeachingSaveState: updateTeachingSaveState,
  onArchiveStudent: archiveStudent,
  onUpsert: upsert,
  onApplyEnrollment: applyEnrollment,
  onFinishWrite: finishWrite,
  isSessionError,
});
const {
  checklistKey,
  savedChecklist,
  readChecklistForm,
  saveChecklistDraft,
  updateChecklistSaveButton,
  renderStudents,
  bindAttendanceEvents,
} = attendanceView;

const classDialog = createClassDialog({
  $,
  state,
  onRequest: request,
  onUpsert: upsert,
  onFinishWrite: finishWrite,
  onHandleError: handleError,
  isSessionError,
});
const { openClassDialog, bindClassDialogEvents } = classDialog;

function setNotice(message, error = false) {
  if (message && typeof window !== "undefined") window.CrashLog?.step("notice", { level: error ? "error" : "info" });
  const notice = $("#global-notice");
  notice.textContent = message;
  notice.classList.toggle("error", error);
  notice.hidden = !message;
}

function setAccessError(message) {
  if (message && typeof window !== "undefined") window.CrashLog?.step("access-notice", { level: "error" });
  const error = $("#access-error");
  error.textContent = message;
  error.hidden = !message;
}

function updateAccess() {
  const signedIn = Boolean(state.token);
  const managedTeacher = state.mode === 'school-teacher';
  const schoolAdmin = state.mode === 'school-admin';
  const markbookOpen = typeof markbookUI !== 'undefined' && markbookUI?.isOpen?.();
  const groupsOpen = typeof groupsUI !== 'undefined' && groupsUI?.isOpen?.();
  const subpageOpen = Boolean(markbookOpen || groupsOpen);
  $('#access-panel').hidden = signedIn;
  $('#workspace').hidden = !signedIn || !state.ready || subpageOpen;
  if ($('.page-heading')) $('.page-heading').hidden = subpageOpen;
  if ($('#markbook-page')) $('#markbook-page').hidden = !signedIn || !state.ready || !markbookOpen;
  if ($('#groups-page')) $('#groups-page').hidden = !signedIn || !state.ready || !groupsOpen;
  $('#sign-out-button').hidden = !signedIn;
  $('#add-class-button').hidden = managedTeacher;
  $('#import-timetable-button').hidden = managedTeacher;
  $('#bulk-students-button').hidden = managedTeacher;
  $('#add-class-button').disabled = !signedIn || !state.ready || managedTeacher;
  $('#import-timetable-button').disabled = !signedIn || !state.ready || managedTeacher;
  $('#bulk-students-button').disabled = !signedIn || !state.ready || managedTeacher;
  if ($('#open-groups-button')) $('#open-groups-button').disabled = !signedIn || !state.ready;
  if ($('#open-markbook-button')) $('#open-markbook-button').disabled = !signedIn || !state.ready;
  if ($('#school-admin-button')) $('#school-admin-button').hidden = !signedIn || !state.ready || !schoolAdmin;
  $('#firebase-setup-hint').hidden = store.configured;
  $('#login-button').disabled = !store.configured;
  const roleTag = schoolAdmin ? ` · Admin (${state.school?.name || 'School'})` : managedTeacher ? ` · ${state.school?.name || 'School'} Teacher` : '';
  $('#connection-state').textContent = signedIn
    ? ((store.connected() ? 'Connected' : 'Offline · changes unsaved') + roleTag)
    : store.configured ? 'Sign in required' : 'Setup required';
}

async function request(action, fields = {}) {
  const uid = state.token;
  if (state.mode === 'school-admin' || state.mode === 'school-teacher') {
    if (action === 'load') return schoolClient.snapshot();
    if (action === 'saveGradingSettings') return schoolClient.saveSettings(fields.settings || {});
    const res = await schoolClient.mutate(action, fields);
    if (uid !== state.token) throw new Error('Account changed; previous request discarded.');
    return res;
  }
  if (action === 'load') fields.range = state.historyAll ? undefined : store.historyRange(state.selectedDate);
  const source = {
    saveClass: ['classes', fields.class?.id],
    archiveClass: ['classes', fields.classId],
    saveStudent: ['students', fields.student?.id],
    archiveStudent: ['students', fields.studentId],
  };
  if (source[action]) {
    const [list, id] = source[action];
    fields.expectedRevision = state[list].find(x => x.id === id)?.revision || 0;
  }
  if (action === 'saveClass' && fields.class?.id) fields.expectedRevision = Number($('#class-id').dataset.revision || 0);
  if (action === 'saveStudent' && fields.student?.id) fields.expectedRevision = Number($('#rename-student-name').dataset.revision || 0);
  if (['saveLog', 'editLog', 'archiveLog'].includes(action)) {
    const i = fields.log || fields;
    fields.expectedRevision = state.logs.find(x => x.classId === i.classId && x.date === i.date)?.revision || 0;
    if (action === 'editLog' || action === 'archiveLog') fields.expectedRevision = getEditingRecord()?.revision || fields.expectedRevision;
    if (action === 'saveLog' && state.draftBases.has(i.classId + '|' + i.date)) fields.expectedRevision = state.draftBases.get(i.classId + '|' + i.date);
  }
  if (action === 'saveChecklist') {
    const i = fields.checklist, k = i.classId + '|' + i.date;
    if (state.checklistBases.has(k)) i.revision = state.checklistBases.get(k);
  }
  const result = await store.request(action, fields);
  if (uid !== state.token) throw new Error('Account changed; previous request discarded.');
  return result;
}

function isSessionError(error) {
  return /session expired/i.test(error.message);
}

function clearSession() {
  state.token = "";
}

function handleError(error, target = "global") {
  if (error.code === 'account-changed') return;
  if (isSessionError(error)) {
    clearSession();
    state.classes = [];
    state.logs = [];
    state.students = [];
    state.archivedStudents = [];
    state.enrollments = [];
    state.checklists = [];
    state.studentRecords = [];
    state.studentsReady = false;
    state.meetingScheduleReady = false;
    state.studentArchiveReady = false;
    state.rosterAudit = null;
    updateAccess();
    setAccessError("Your session expired. Please sign in again.");
    return;
  }
  if (target === "access") setAccessError(error.message);
  else setNotice(error.message, true);
}

let loadSequence = 0;
async function loadData() {
  const sequence = ++loadSequence;
  const uid = state.token;
  const user = store.currentUser();
  let wantsSchool = schoolClient.getPreferredMode() === 'school';
  if (!wantsSchool && user?.getIdTokenResult) {
    try {
      const tok = await user.getIdTokenResult();
      if (tok?.claims?.role === 'teacher' && tok?.claims?.schoolId) wantsSchool = true;
    } catch { /* fall back to independent */ }
  }
  if (wantsSchool) {
    const info = await schoolClient.me();
    if (uid !== state.token || sequence !== loadSequence) return;
    if (!info.school) {
      const regDlg = $('#school-register-dialog');
      if (regDlg && !regDlg.open) {
        const form = $('#school-register-form');
        if (form.elements.teacherName && !form.elements.teacherName.value) form.elements.teacherName.value = info.identity?.name || '';
        regDlg.showModal();
      }
      return;
    }
    if (info.member?.mustChangePassword) {
      const pwDlg = $('#password-activate-dialog');
      if (pwDlg && !pwDlg.open) pwDlg.showModal();
      return;
    }
    state.mode = info.member?.role === 'headteacher' ? 'school-admin' : 'school-teacher';
    const data = await schoolClient.snapshot();
    if (uid !== state.token || sequence !== loadSequence) return;
    applyDashboardData(data);
    return;
  }
  state.mode = 'independent';
  const data = await request("load", { token: uid });
  if (uid !== state.token || sequence !== loadSequence) return;
  applyDashboardData(data);
  store.watch(state.historyAll ? undefined : store.historyRange(state.selectedDate), next => {
    if (state.token !== uid || sequence !== loadSequence) return;
    if (state.pending || state.savingAll) return;
    if (state.drafts.size || state.checklistDrafts.size) {
      setNotice('Records updated elsewhere. Your unsaved drafts have been kept.');
      return;
    }
    applyDashboardData(next);
  }, handleError);
}

function applyDashboardData(data) {
  if (!Array.isArray(data.classes) || !Array.isArray(data.logs)) throw new Error("The database returned unexpected data.");
  const studentKeys = ["students", "enrollments", "checklists", "studentRecords"];
  const hasStudentData = studentKeys.every(key => Array.isArray(data[key]));
  if (!hasStudentData && studentKeys.some(key => data[key] !== undefined)) {
    throw new Error("Student records could not be loaded. Refresh your records.");
  }
  state.ready = true;
  updateAccess();
  state.classes = data.classes.map(item => ({
    ...item,
    start: canonicalTime(item.start),
    end: canonicalTime(item.end),
    meetings: (item.meetings || [{ weekday: item.weekday, start: item.start, end: item.end, room: item.room }])
      .map(meeting => ({ ...meeting, start: canonicalTime(meeting.start), end: canonicalTime(meeting.end) })),
  }));
  state.archivedLogs = data.archivedLogs || [];
  state.logs = data.logs.map(item => ({ ...item, start: canonicalTime(item.start), end: canonicalTime(item.end) }));
  state.students = hasStudentData ? data.students : [];
  state.archivedStudents = hasStudentData && Array.isArray(data.archivedStudents) ? data.archivedStudents : [];
  state.enrollments = hasStudentData ? data.enrollments : [];
  state.checklists = hasStudentData ? data.checklists : [];
  state.studentRecords = hasStudentData ? data.studentRecords : [];
  state.gradingSettings = data.gradingSettings || null;
  state.assessments = Array.isArray(data.assessments) ? data.assessments : [];
  state.archivedAssessments = Array.isArray(data.archivedAssessments) ? data.archivedAssessments : [];
  state.termFormative = Array.isArray(data.termFormative) ? data.termFormative : [];
  state.school = data.school || null;
  state.member = data.member || null;
  state.teachers = Array.isArray(data.teachers) ? data.teachers : [];
  state.assignments = Array.isArray(data.assignments) ? data.assignments : [];
  state.transfers = Array.isArray(data.transfers) ? data.transfers : [];
  state.auditEvents = Array.isArray(data.auditEvents) ? data.auditEvents : [];
  if (data.mode) state.mode = data.mode;
  state.studentsReady = hasStudentData;
  state.meetingScheduleReady = Number(data.meetingScheduleVersion || 0) >= 1;
  state.studentArchiveReady = data.studentArchiveVersion === 1;
  state.extendedAttendanceReady = data.extendedAttendanceVersion === 1;
  state.lessonDetailsReady = data.lessonDetailsVersion === 1;
  state.rosterAudit = null;
  if (!state.selectedClassId) {
    const lessons = lessonsOn(state.selectedDate);
    const now = timeNowInTashkent();
    state.selectedClassId = (lessons.find(item => !item.archived && minutes(item.end) > now) || lessons[0])?.id || "";
  }
  render();
}

function render() {
  const group = selectedLesson();
  $("#schedule-view").hidden = false;
  $("#group-view").hidden = !group;
  $("#week-strip").hidden = false;
  $(".view-switch").hidden = false;
  $("#add-class-button").hidden = false;
  $("#teaching-empty").hidden = Boolean(group);
  if (group) {
    $("#group-name").textContent = group.name;
    $("#group-detail").textContent = [
      formatDate(state.selectedDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
      group.subject,
      group.start + "–" + group.end,
      group.room && "Room " + group.room,
    ].filter(Boolean).join(" · ");
  }
  $("#chosen-date").textContent = formatDate(state.selectedDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  $("#today-button").title = "Return to today";
  $("#page-title").textContent = group ? "Group record" : state.view === "day"
    ? state.selectedDate === todayInTashkent() ? "Today’s classes" : "Daily timetable"
    : "Your teaching week";
  $("#page-subtitle").textContent = group
    ? "Previous notes, this meeting's note, and student attendance in one place."
    : "Your schedule and lesson notes in one place.";
  $("#day-view-button").setAttribute("aria-pressed", String(state.view === "day"));
  $("#week-view-button").setAttribute("aria-pressed", String(state.view === "week"));
  $("#previous-date").setAttribute("aria-label", state.view === "week" ? "Previous week" : "Previous day");
  $("#next-date").setAttribute("aria-label", state.view === "week" ? "Next week" : "Next day");
  renderClassFilters();
  renderWeekStrip();
  renderSchedule();
  if (state.view === "week") renderWeekPreview();
  renderLesson();
  renderPreviousNotes();
  renderStudents();
  updateTeachingSaveState();
  if (location.hash === '#markbook' && state.ready && !markbookUI?.isOpen?.()) markbookUI?.open?.();
  else if (location.hash === '#groups' && state.ready && !groupsUI?.isOpen?.()) groupsUI?.open?.();
  else { markbookUI?.render?.(); groupsUI?.render?.(); }
}

function changeDate(date) {
  if (state.pending || state.savingAll) return;
  saveDraft();
  saveChecklistDraft();
  state.selectedDate = date;
  if (!filteredLessons(date).some(item => item.id === state.selectedClassId)) state.selectedClassId = filteredLessons(date)[0]?.id || "";
  render();
  if (state.token) loadData().catch(handleError);
}

function upsert(items, match, value) {
  const index = items.findIndex(match);
  if (index < 0) items.push(value);
  else items[index] = value;
}

function applyEnrollment(enrollment) {
  if (!enrollment) return;
  const active = state.enrollments.find(item => item.classId === enrollment.classId &&
    item.studentId === enrollment.studentId && item.active);
  if (active) Object.assign(active, enrollment);
  else if (enrollment.active) state.enrollments.push(enrollment);
}

function applyChecklist(saved) {
  const payload = saved.checklist;
  if (!payload) throw new Error("The checklist save response was incomplete. Reload the dashboard.");
  upsert(state.checklists, item => item.classId === saved.classId && item.date === saved.date, {
    classId: saved.classId, date: saved.date, revision: saved.revision,
    updatedAt: saved.updatedAt, storage: "firebase-v1", recordCount: payload.records.length,
    classInfo: payload.classInfo, records: payload.records
  });
  state.studentRecords = state.studentRecords.filter(item => item.classId !== saved.classId || item.date !== saved.date);
  payload.records.forEach(item => state.studentRecords.push({
    classId: saved.classId, date: saved.date, studentId: item.studentId,
    studentName: item.studentName, attendance: item.attendance,
    participation: Number(item.participation), note: item.note, updatedAt: saved.updatedAt
  }));
}

async function archiveStudent(studentId) {
  if (state.pending) return;
  const student = state.students.find(item => item.id === studentId);
  if (!student) return;
  if (!state.studentArchiveReady) {
    setNotice('Student records are not ready yet.', true);
    return;
  }
  if (!confirm('Archive ' + student.name + '? They will leave all active groups. Their ID, group history, and saved attendance will be kept.')) return;
  saveChecklistDraft();
  state.pending = true;
  try {
    const data = await request('archiveStudent', { token: state.token, studentId });
    if (!Array.isArray(data.archivedStudents) || !Array.isArray(data.students) ||
      !data.archivedStudents.some(item => item.id === studentId && item.name === student.name) ||
      data.students.some(item => item.id === studentId)) {
      throw new Error('Student archive was not confirmed. Reload the dashboard and check ArchivedStudents.');
    }
    state.checklistDrafts.forEach((rows, key) => {
      const [classId, date] = key.split('|');
      const hasSavedChecklist = data.checklists.some(item => item.classId === classId && item.date === date);
      if (!hasSavedChecklist) state.checklistDrafts.set(key, rows.filter(item => item.studentId !== studentId));
    });
    state.selectedStudentId = '';
    if ($('#history-dialog').open) $('#history-dialog').close();
    applyDashboardData(data);
    setNotice(student.name + ' moved to ArchivedStudents. Saved attendance was kept.');
  } catch (error) {
    if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (isSessionError(error) && $('#history-dialog').open) $('#history-dialog').close();
    handleError(error);
  } finally {
    state.pending = false;
    updateChecklistSaveButton();
  }
}

function finishWrite(message) {
  for (const k of state.draftBases.keys()) if (!state.drafts.has(k)) state.draftBases.delete(k);
  for (const k of state.checklistBases.keys()) if (!state.checklistDrafts.has(k)) state.checklistBases.delete(k);
  state.rosterAudit = null;
  render();
  setNotice(message);
}

function resetWorkspace() {
  markbookUI?.close?.();
  groupsUI?.close?.();
  loadSequence++;
  state.token = '';
  state.mode = 'independent';
  state.school = null;
  state.member = null;
  state.gradingSettings = null;
  state.historyAll = false;
  state.ready = false;
  for (const name of ['classes', 'logs', 'students', 'archivedStudents', 'archivedLogs', 'enrollments', 'checklists', 'studentRecords', 'assessments', 'archivedAssessments', 'termFormative', 'teachers', 'assignments', 'transfers', 'auditEvents']) state[name] = [];
  state.drafts.clear();
  state.checklistDrafts.clear();
  state.draftBases.clear();
  state.checklistBases.clear();
  state.selectedClassId = '';
  state.selectedStudentId = '';
  state.rosterAudit = null;
  state.pending = false;
  state.savingAll = false;
  state.studentsReady = false;
  state.meetingScheduleReady = false;
  state.studentArchiveReady = false;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  document.querySelectorAll('form').forEach(form => form.reset());
  $('#lesson-notes').innerHTML = '';
  $('#load-history-button').textContent = 'Load all history';
  for (const id of ['schedule-list', 'student-list', 'previous-notes-list', 'archives-list', 'student-history', 'student-totals', 'history-title', 'record-notes']) document.getElementById(id)?.replaceChildren();
  updateAccess();
}

function hydrateClassicDrafts(uid) {
  if (!uid) return;
  const all = classicDrafts.readAll(draftScopeFor({ uid }));
  for (const [k, entry] of Object.entries(all)) {
    const [cid, dt, sk] = k.split('|');
    if (!cid || !dt || sk) continue;
    const key2 = cid + '|' + dt;
    if (entry.lesson) state.drafts.set(key2, entry.lesson);
    if (entry.checklist?.records) state.checklistDrafts.set(key2, entry.checklist.records);
  }
}

async function saveCurrentChecklist() {
  if (state.pending || !state.selectedClassId) return false;
  saveChecklistDraft();
  const key = checklistKey();
  const records = readChecklistForm();
  if (!records.length && !savedChecklist()) return false;
  if (!state.extendedAttendanceReady && records.some(item => item.attendance === "late" || item.attendance === "excused")) {
    setNotice("Attendance records are not ready yet.", true);
    return false;
  }
  const checklist = {
    schemaVersion: 1, classId: state.selectedClassId, date: state.selectedDate,
    revision: savedChecklist()?.revision || "", records,
  };
  state.pending = true;
  state.savingChecklistKey = key;
  $("#save-checklist-button").disabled = true;
  $("#save-checklist-button").textContent = "Saving…";
  $("#checklist-status").textContent = "Saving checklist…";
  $("#checklist-status").classList.remove("error");
  updateTeachingSaveState();
  try {
    const saved = await request("saveChecklist", { token: state.token, checklist });
    applyChecklist(saved);
    if (JSON.stringify(state.checklistDrafts.get(key)) === JSON.stringify(records)) {
      state.checklistDrafts.delete(key);
      if (state.token) clearPersistedDraft(draftScopeFor({ uid: state.token }), { classId: state.selectedClassId, date: state.selectedDate }, 'checklist');
    }
    state.savingChecklistKey = "";
    finishWrite(state.checklistDrafts.has(key) ? "Checklist saved; newer changes are still unsaved." : "Checklist saved.");
    return true;
  } catch (error) {
    if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (!state.checklistDrafts.has(key)) state.checklistDrafts.set(key, records);
    if (isSessionError(error)) handleError(error);
    else {
      $("#checklist-status").textContent = error.message;
      $("#checklist-status").classList.add("error");
    }
    return false;
  } finally {
    state.savingChecklistKey = "";
    state.pending = false;
    updateChecklistSaveButton();
    updateTeachingSaveState();
  }
}

async function saveCurrentLesson() {
  if (state.pending || !state.selectedClassId) return false;
  const rating = document.querySelector('input[name="rating"]:checked')?.value;
  const lessonType = lessonTypeValue().trim();
  const lessonStatus = lessonStatusValue().trim();
  if (!lessonType) {
    $("#lesson-status").textContent = "Enter a custom lesson type before saving.";
    $("#lesson-status").classList.add("error");
    $("#custom-lesson-type").focus();
    return false;
  }
  if (!lessonStatus) {
    $("#lesson-status").textContent = "Enter a custom lesson status before saving.";
    $("#lesson-status").classList.add("error");
    $("#custom-lesson-status")?.focus();
    return false;
  }
  saveDraft();
  const key = draftKey();
  const record = {
    classId: state.selectedClassId,
    date: state.selectedDate,
    notes: readLessonNotes(),
    rating: rating ? Number(rating) : null,
    lessonType,
    lessonStatus,
    ...readLessonDetails(),
  };
  const submittedDraft = { notes: record.notes, rating: rating || "", lessonType, lessonStatus, ...readLessonDetails() };
  if (!state.lessonDetailsReady && LESSON_DETAIL_FIELDS.some(k => record[k])) {
    $("#lesson-status").textContent = "Lesson records are not ready yet.";
    $("#lesson-status").classList.add("error");
    return false;
  }
  if (record.notes.length > 5000) {
    $("#lesson-status").textContent = "Notes are too long. Shorten them before saving.";
    $("#lesson-status").classList.add("error");
    $("#lesson-notes").focus();
    return false;
  }
  state.pending = true;
  state.savingLessonKey = key;
  $("#save-lesson-button").disabled = true;
  $("#save-lesson-button").textContent = "Saving…";
  $("#lesson-status").textContent = "Saving lesson…";
  $("#lesson-status").classList.remove("error");
  updateTeachingSaveState();
  try {
    const saved = await request("saveLog", { token: state.token, log: record });
    upsert(state.logs, item => item.classId === saved.classId && item.date === saved.date, saved);
    if (JSON.stringify(state.drafts.get(key)) === JSON.stringify(submittedDraft)) {
      state.drafts.delete(key);
      if (state.token) clearPersistedDraft(draftScopeFor({ uid: state.token }), { classId: state.selectedClassId, date: state.selectedDate }, 'lesson');
    }
    state.savingLessonKey = "";
    finishWrite(state.drafts.has(key) ? "Lesson saved; newer changes are still unsaved." : "Lesson saved.");
    return true;
  } catch (error) {
    if (typeof window !== "undefined") window.CrashLog?.record(error);
    if (!state.drafts.has(key)) state.drafts.set(key, submittedDraft);
    if (isSessionError(error)) {
      handleError(error);
    } else {
      $("#lesson-status").textContent = error.message;
      $("#lesson-status").classList.add("error");
    }
    return false;
  } finally {
    state.savingLessonKey = "";
    state.pending = false;
    $("#save-lesson-button").disabled = false;
    $("#save-lesson-button").textContent = "Save lesson";
    updateTeachingSaveState();
  }
}

function updateTeachingSaveState() {
  const button = $("#save-all-button");
  const status = $("#save-all-status");
  if (!button || !status) return;
  const lesson = selectedLesson();
  const dirty = state.drafts.has(draftKey()) || state.checklistDrafts.has(checklistKey());
  button.disabled = state.pending || state.savingAll || !lesson || Boolean(lesson.archived && !logFor(lesson.id, state.selectedDate) && !savedChecklist());
  button.textContent = state.savingAll || state.pending ? "Saving…" : "Save all · ⌘ / Ctrl S";
  status.textContent = state.savingAll ? "Saving this lesson and attendance…" : state.pending ? "Saving…"
    : !lesson ? "Select a class to begin." : dirty ? "Unsaved changes for this lesson"
    : logFor(lesson.id, state.selectedDate) || savedChecklist() ? "Saved records loaded" : "Not recorded yet";
  status.classList.toggle("has-changes", dirty);
  $("#next-class-button").disabled = state.pending || state.savingAll || !lesson;
  document.querySelectorAll("#class-filters button").forEach(filter => { filter.disabled = state.pending || state.savingAll; });
}

async function saveAllTeachingRecords() {
  if (state.pending || state.savingAll || !selectedLesson()) return;
  if (!lessonTypeValue().trim() || !lessonStatusValue().trim() || readLessonNotes().length > 5000) {
    await saveCurrentLesson();
    return;
  }
  saveDraft();
  saveChecklistDraft();
  const lesson = selectedLesson();
  const saveLesson = !lesson.archived || Boolean(logFor(lesson.id, state.selectedDate));
  const saveAttendance = state.studentsReady && (readChecklistForm().length > 0 || Boolean(savedChecklist())) &&
    (!lesson.archived || Boolean(savedChecklist())) && (!savedChecklist() || state.checklistDrafts.has(checklistKey()));
  state.savingAll = true;
  updateTeachingSaveState();
  let lessonSaved = false;
  try {
    if (saveLesson) {
      if (!await saveCurrentLesson()) return;
      lessonSaved = true;
    }
    if (saveAttendance && !await saveCurrentChecklist()) {
      if (state.token) setNotice((lessonSaved ? "Lesson saved. " : "") + "Attendance was not saved. Your attendance changes are still here; retry Save all.", true);
      return;
    }
    if (state.token) setNotice(state.drafts.has(draftKey()) || state.checklistDrafts.has(checklistKey())
      ? "Submitted records saved. Newer changes are still unsaved." : "Lesson and available attendance records saved.");
  } finally {
    state.savingAll = false;
    updateTeachingSaveState();
  }
}

// Attach feature modules and dialogs
$('#load-history-button').addEventListener('click', async () => {
  if (!state.token || state.pending) return;
  state.historyAll = !state.historyAll;
  $('#load-history-button').textContent = state.historyAll ? 'Use recent history' : 'Load all history';
  try { await loadData(); } catch (error) { handleError(error); }
});
$('#settings-button').addEventListener('click', () => document.querySelector('#archives-dialog').showModal());
attachArchives({ getData: () => state, onReload: loadData, onError: handleError });
attachTimetableImport({ getState: () => state, onReload: async () => { await loadData(); setNotice('Your reviewed timetable has been added.'); } });
attachStudentImport({ getState: () => state, onReload: loadData, onNotice: setNotice, beforeOpen: () => { if (state.selectedClassId) { saveDraft(); saveChecklistDraft(); } } });
const markbookUI = attachMarkbook({ getState: () => state, onRequest: (action, fields) => request(action, { ...fields, token: state.token }), onReload: loadData, onNotice: setNotice, onOpenOtherClose: () => groupsUI?.close?.() });
const groupsUI = attachGroupsManager({ getState: () => state, onRequest: (action, fields) => request(action, { ...fields, token: state.token }), onReload: loadData, onEditClass: cls => openClassDialog(cls), onAddClass: () => openClassDialog(null), onNotice: setNotice, onOpenOtherClose: () => markbookUI?.close?.() });
attachAdminDashboard({ getState: () => state, onReload: loadData, onNotice: setNotice });

$('#school-register-cancel')?.addEventListener('click', () => { $('#school-register-dialog').close(); schoolClient.setPreferredMode('independent'); loadData().catch(handleError); });
$('#school-register-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget), err = $('#school-register-error');
  err.hidden = true;
  try {
    await schoolClient.registerSchool({ city: fd.get('city'), schoolNumber: fd.get('schoolNumber'), name: fd.get('name'), teacherName: fd.get('teacherName'), academicYear: fd.get('academicYear') });
    $('#school-register-dialog').close();
    await loadData();
    setNotice('School registered. Open School Admin to create teacher accounts and assignments.');
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});
$('#password-activate-form')?.addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget), err = $('#password-activate-error');
  err.hidden = true;
  if (fd.get('password') !== fd.get('confirm')) { err.textContent = 'Passwords do not match.'; err.hidden = false; return; }
  try {
    await schoolClient.activateTeacher(fd.get('password'));
    $('#password-activate-dialog').close();
    await loadData();
    setNotice('Password updated. Welcome to your school workspace.');
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});

bindWeekPreviewEvents();
bindClassDialogEvents();
bindLessonEvents();
bindAttendanceEvents();

$("#previous-date").addEventListener("click", () => changeDate(addDays(state.selectedDate, state.view === "week" ? -7 : -1)));
$("#next-date").addEventListener("click", () => changeDate(addDays(state.selectedDate, state.view === "week" ? 7 : 1)));
$("#today-button").addEventListener("click", () => changeDate(todayInTashkent()));
$("#back-to-schedule").addEventListener("click", () => {
  if (state.pending || state.savingAll) return;
  saveDraft();
  saveChecklistDraft();
  state.selectedClassId = "";
  render();
  $("#schedule-view").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("#previous-records").addEventListener("toggle", event => {
  if (event.currentTarget.open) {
    const list = $("#previous-notes-list");
    list.scrollTop = list.scrollHeight;
  }
});
$("#checklist-form").addEventListener("submit", event => {
  event.preventDefault();
  return saveCurrentChecklist();
});
$("#lesson-form").addEventListener("submit", event => {
  event.preventDefault();
  return saveCurrentLesson();
});
$("#save-all-button").addEventListener("click", saveAllTeachingRecords);
$("#next-class-button").addEventListener("click", () => {
  if (state.pending || state.savingAll) return;
  const lessons = filteredLessons(state.selectedDate);
  const index = lessons.findIndex(item => item.id === state.selectedClassId);
  if (!lessons[index + 1]) { setNotice("This is the last class for this day."); return; }
  saveDraft();
  saveChecklistDraft();
  state.selectedClassId = lessons[index + 1].id;
  $("#student-search").value = "";
  render();
});
document.querySelectorAll("[data-teaching-jump]").forEach(button => button.addEventListener("click", () => {
  const target = $("#" + button.dataset.teachingJump);
  if (target?.hidden || $("#group-view").hidden) return;
  if (target.tagName === "DETAILS") target.open = true;
  target.scrollIntoView({ block: "start" });
}));
document.addEventListener?.("keydown", event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && !$("#workspace").hidden && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    saveAllTeachingRecords();
  } else if (event.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !event.target.isContentEditable && !$("#workspace").hidden && !$("#student-panel").hidden && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    $("#student-search").focus();
  }
});

initializeAccess({
  onUser: async user => {
    const prevUid = state.token;
    if (!user && prevUid) clearScopeDrafts(draftScopeFor({ uid: prevUid }));
    resetWorkspace();
    state.token = user?.uid || '';
    state.view = 'week';
    state.selectedDate = todayInTashkent();
    if (user) hydrateClassicDrafts(user.uid);
    updateAccess();
    if (user) {
      setNotice('Loading your teaching records…');
      try { await loadData(); setNotice(''); }
      catch (error) { recordError(error, { kind: 'request', action: 'loadData' }); handleError(error); }
    }
  },
  onConnection: () => updateAccess(),
  onError: error => { recordError(error, { kind: 'handled', action: 'auth' }); setAccessError(error.message); },
});

updateAccess();
