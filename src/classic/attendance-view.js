// Student attendance checklist, roster ID audit, and attendance history views for Classic dashboard.
import { lessonEnrollments } from '../roster-model.js';
import { clearDraft as clearPersistedDraft, draftScopeFor, saveDraft as savePersistedDraft } from '../draft-store.js';
import {
  ATTENDANCE_OPTIONS, attendanceLabel, attends, formatDate,
  markReason, markScore, pointLabel, savedTime,
} from './date-time.js';

// Compare profile and enrollment IDs for one group. Students whose official group
// is this group belong in the report even when their enrollment row is missing.
export function compareStudentSheetIds(students, enrollments, classId) {
  const byId = new Map(students.filter(item => item.id).map(item => [String(item.id), item]));
  const memberships = new Map();
  enrollments.filter(item => item.classId === classId && item.studentId).forEach(item => {
    const id = String(item.studentId);
    if (!memberships.has(id)) memberships.set(id, []);
    memberships.get(id).push(item);
  });
  const ids = new Set(memberships.keys());
  students.filter(item => item.id && item.officialGroupId === classId).forEach(item => ids.add(String(item.id)));
  const order = { 'enrollment-only': 0, 'student-only': 1, matched: 2 };
  return [...ids].map(id => {
    const student = byId.get(id);
    const rows = memberships.get(id) || [];
    return {
      id,
      name: student?.name || 'Unknown student',
      status: student ? (rows.length ? 'matched' : 'student-only') : 'enrollment-only',
      enrollmentCount: rows.length,
      activeEnrollmentCount: rows.filter(item => item.active).length,
    };
  }).sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function createAttendanceView({
  $,
  state,
  selectedLesson,
  onSaveLessonDraft,
  onRequest,
  onApplyDashboardData,
  onHandleError,
  onUpdateTeachingSaveState,
  onArchiveStudent,
  onUpsert,
  onApplyEnrollment,
  onFinishWrite,
  isSessionError,
}) {
  function checklistKey() {
    return state.selectedClassId + '|' + state.selectedDate;
  }

  function savedChecklist() {
    return state.checklists.find(item => item.classId === state.selectedClassId && item.date === state.selectedDate);
  }

  function savedStudentRows() {
    return state.studentRecords.filter(item => item.classId === state.selectedClassId && item.date === state.selectedDate);
  }

  function rosterEnrollments() {
    return lessonEnrollments(state.enrollments, {
      classId: state.selectedClassId,
      date: state.selectedDate,
      includeCurrent: !savedChecklist() && Boolean(state.classes.find(c => c.id === state.selectedClassId)?.active),
    });
  }

  function studentName(id) {
    return state.students.find(item => item.id === id)?.name ||
      state.archivedStudents.find(item => item.id === id || item.ids?.includes(id))?.name ||
      'Unknown student · ' + id;
  }

  function checklistRows() {
    const saved = savedChecklist();
    const draft = state.checklistDrafts.get(checklistKey());
    const base = draft ? draft.slice() : saved ? savedStudentRows() : [];
    const seen = new Set(base.map(item => item.studentId));
    rosterEnrollments().forEach(item => {
      if (seen.has(item.studentId)) return;
      seen.add(item.studentId);
      base.push({ studentId: item.studentId, attendance: 'present', participation: 0, note: '' });
    });
    return base.sort((a, b) => studentName(a.studentId).localeCompare(studentName(b.studentId)));
  }

  function renderRosterAudit() {
    if (state.rosterAudit && state.rosterAudit.classId !== state.selectedClassId) state.rosterAudit = null;
    const report = state.rosterAudit;
    const shown = report && report.classId === state.selectedClassId;
    $('#roster-check').hidden = !shown;
    $('#roster-check-button').disabled = !state.studentsReady || state.rosterAuditBusy;
    $('#roster-check-button').textContent = state.rosterAuditBusy ? 'Checking…' : shown ? 'Recheck roster IDs' : 'Check roster IDs';
    if (!shown) return;
    const counts = { matched: 0, 'student-only': 0, 'enrollment-only': 0 };
    report.rows.forEach(item => { counts[item.status]++; });
    $('#roster-check-summary').textContent = report.groupName + ': ' + counts.matched + ' green, ' +
      counts['student-only'] + ' orange, ' + counts['enrollment-only'] + ' red · checked ' + report.checkedAt;
    const list = $('#roster-check-list');
    list.replaceChildren();
    if (!report.rows.length) {
      const empty = document.createElement('p');
      empty.className = 'student-empty';
      empty.textContent = 'No student IDs are linked to this group in the roster.';
      list.append(empty);
    }
    report.rows.forEach(item => {
      const row = document.createElement('div');
      row.className = 'roster-check-row is-' + item.status;
      const identity = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = item.name;
      const id = document.createElement('code');
      id.textContent = item.id;
      identity.append(name, id);
      const detail = document.createElement('span');
      detail.textContent = item.status === 'matched'
        ? 'Profile and enrollment match' + (item.activeEnrollmentCount ? ' · active membership' : ' · inactive membership')
        : item.status === 'student-only'
          ? 'In Students; no ClassStudents row for this group'
          : 'In ClassStudents; missing from Students' + (item.activeEnrollmentCount ? ' · active membership' : ' · inactive membership');
      row.append(identity, detail);
      list.append(row);
    });
  }

  async function checkRosterIds() {
    if (state.pending || state.rosterAuditBusy || !state.studentsReady || !state.selectedClassId) return;
    const classId = state.selectedClassId;
    onSaveLessonDraft();
    saveChecklistDraft();
    state.rosterAuditBusy = true;
    renderRosterAudit();
    try {
      const data = await onRequest('load', { token: state.token });
      onApplyDashboardData(data);
      if (state.selectedClassId !== classId) return;
      state.rosterAudit = {
        classId,
        groupName: state.classes.find(item => item.id === classId)?.name || classId,
        rows: compareStudentSheetIds(state.students, state.enrollments, classId),
        checkedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
    } catch (error) {
      if (typeof window !== 'undefined') window.CrashLog?.record(error);
      onHandleError(error);
    } finally {
      state.rosterAuditBusy = false;
      renderRosterAudit();
    }
  }

  function readChecklistForm() {
    return [...$('#student-list').querySelectorAll('.student-row')].map(row => ({
      studentId: row.dataset.studentId,
      attendance: row.dataset.attendance,
      participation: Number(row.dataset.participation),
      note: row.querySelector('.student-note').value,
    }));
  }

  function updateChecklistSaveButton() {
    const button = $('#save-checklist-button');
    if (!button) return;
    const hasRows = Boolean($('#student-list')?.querySelector('.student-row'));
    const unchanged = Boolean(savedChecklist()) && !state.checklistDrafts.has(checklistKey());
    button.disabled = state.pending || (!hasRows && !savedChecklist()) || unchanged;
    button.textContent = unchanged ? 'Checklist saved' : state.pending ? 'Saving…' : 'Save checklist';
  }

  function saveChecklistDraft() {
    if (!state.checklistBases.has(checklistKey())) state.checklistBases.set(checklistKey(), savedChecklist()?.revision || '');
    if (!state.selectedClassId || !state.studentsReady || $('#student-panel').hidden) return;
    const rows = readChecklistForm();
    const saved = savedChecklist()
      ? savedStudentRows()
      : rosterEnrollments().map(item => ({ studentId: item.studentId, attendance: 'present', participation: 0, note: '' }));
    const same = rows.length === saved.length && rows.every(item => {
      const previous = saved.find(value => value.studentId === item.studentId);
      return previous && item.attendance === previous.attendance &&
        item.participation === Number(previous.participation) && item.note === (previous.note || '');
    });
    if (same && state.savingChecklistKey !== checklistKey()) {
      state.checklistDrafts.delete(checklistKey());
      if (state.token) clearPersistedDraft(draftScopeFor({ uid: state.token }), { classId: state.selectedClassId, date: state.selectedDate }, 'checklist');
    } else {
      state.checklistDrafts.set(checklistKey(), rows);
      if (state.token) savePersistedDraft(draftScopeFor({ uid: state.token }), { classId: state.selectedClassId, date: state.selectedDate }, { checklist: { records: rows } });
    }
    $('#checklist-status').textContent = same
      ? savedChecklist() ? 'Saved ' + savedTime(savedChecklist().updatedAt) : 'Not saved yet'
      : 'Unsaved changes';
    $('#checklist-status').classList.remove('error');
    updateChecklistSaveButton();
    onUpdateTeachingSaveState();
  }

  function updateChecklistStats() {
    const records = readChecklistForm();
    const present = records.filter(item => item.attendance === 'present').length;
    const absent = records.filter(item => item.attendance === 'absent').length;
    const late = records.filter(item => item.attendance === 'late').length;
    const excused = records.filter(item => item.attendance === 'excused').length;
    const total = records.reduce((sum, item) => sum + markScore(item), 0);
    const container = $('#checklist-stats');
    container.replaceChildren();
    [
      [records.length + ' students', ''],
      [present + ' present', 'present'],
      [absent + ' absent', 'absent'],
      [late + ' late', 'late'],
      [excused + ' excused', 'excused'],
      ['Session score ' + (total > 0 ? '+' : '') + total, ''],
    ].forEach(([label, style]) => {
      const chip = document.createElement('span');
      chip.className = 'checklist-stat ' + style;
      chip.textContent = label;
      container.append(chip);
    });
    const bulkButton = $('#bulk-attendance-button');
    const markAbsent = records.length > 0 && present === records.length;
    bulkButton.dataset.attendance = markAbsent ? 'absent' : 'present';
    bulkButton.textContent = markAbsent ? '❌ Mark whole group absent' : '✅ Mark whole group present';
  }

  function filterStudentRows() {
    const query = $('#student-search').value.trim().toLocaleLowerCase();
    [...$('#student-list').querySelectorAll('.student-row')].forEach(row => {
      row.hidden = !studentName(row.dataset.studentId).toLocaleLowerCase().includes(query);
    });
  }

  function updateStudentRow(row) {
    const unavailable = !attends(row.dataset.attendance);
    row.querySelectorAll('.attendance-group .choice-button').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.value === row.dataset.attendance));
    });
    row.querySelectorAll('.participation-group .choice-button').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.value) === Number(row.dataset.participation)));
      button.disabled = unavailable;
    });
    const classTotal = state.studentRecords
      .filter(item => item.studentId === row.dataset.studentId && item.classId === state.selectedClassId)
      .reduce((sum, item) => sum + markScore(item), 0);
    const archived = state.archivedStudents.some(item => item.id === row.dataset.studentId || item.ids?.includes(row.dataset.studentId));
    row.querySelector('.student-score').textContent = markReason({
      attendance: row.dataset.attendance,
      participation: row.dataset.participation,
    }) + ' · ' + pointLabel(classTotal) + ' in this class' + (archived ? ' · Archived' : '');
  }

  function openStudentHistory(studentId) {
    saveChecklistDraft();
    state.selectedStudentId = studentId;
    const student = state.students.find(item => item.id === studentId);
    const archivedStudent = state.archivedStudents.find(item => item.id === studentId || item.ids?.includes(studentId));
    if (!student && !archivedStudent) return;
    $('#history-title').textContent = (student || archivedStudent).name + (archivedStudent ? ' · archived history' : ' · history');
    $('#rename-student-form').hidden = Boolean(archivedStudent);
    $('#rename-student-name').value = (student || archivedStudent).name;
    $('#rename-student-name').dataset.revision = String((student || archivedStudent).revision || 0);
    $('#history-error').hidden = true;
    const records = state.studentRecords.filter(item => item.studentId === studentId)
      .sort((a, b) => b.date.localeCompare(a.date));
    const currentTotal = records.filter(item => item.classId === state.selectedClassId)
      .reduce((sum, item) => sum + markScore(item), 0);
    const overallTotal = records.reduce((sum, item) => sum + markScore(item), 0);
    $('#student-totals').textContent = 'This class: ' + pointLabel(currentTotal) +
      ' · Overall: ' + pointLabel(overallTotal);
    const list = $('#student-history');
    list.replaceChildren();
    if (!records.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No saved class meetings yet.';
      list.append(empty);
    }
    records.forEach(item => {
      const entry = document.createElement('div');
      entry.className = 'history-entry';
      const title = document.createElement('strong');
      const className = state.classes.find(value => value.id === item.classId)?.name || 'Class';
      title.textContent = formatDate(item.date, { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + className;
      const reason = document.createElement('span');
      reason.textContent = markReason(item);
      entry.append(title, reason);
      if (item.note) {
        const note = document.createElement('p');
        note.textContent = item.note;
        entry.append(note);
      }
      list.append(entry);
    });
    $('#remove-student-button').hidden = Boolean(archivedStudent);
    $('#remove-student-button').disabled = !state.studentArchiveReady;
    $('#remove-student-button').title = state.studentArchiveReady ? 'Archive student' : 'Student records are not ready yet';
    $('#history-dialog').showModal();
  }

  function renderStudents() {
    const lesson = selectedLesson();
    $('#student-panel').hidden = !lesson;
    if (!lesson) return;
    renderRosterAudit();
    $('#checklist-form').hidden = !state.studentsReady;
    $('.attendance-toolbar').hidden = !state.studentsReady;
    $('#add-student-button').hidden = !state.studentsReady || lesson.archived || state.mode === 'school-teacher';
    $('#bulk-class-students-button').hidden = !state.studentsReady || lesson.archived || state.mode === 'school-teacher';
    $('#student-archive-upgrade-hint').hidden = !state.studentsReady || state.studentArchiveReady;
    if (!state.studentsReady) {
      $('#checklist-summary').textContent = 'Student records are not ready yet.';
      $('#checklist-stats').replaceChildren();
      return;
    }
    const saved = savedChecklist();
    const rows = checklistRows();
    const list = $('#student-list');
    list.replaceChildren();
    $('#checklist-summary').textContent = saved
      ? "Review or correct this meeting's saved attendance."
      : 'Current class roster. Everyone starts present with 0 points; review attendance before saving this meeting.';
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'student-empty';
      empty.textContent = lesson.archived ? 'No saved attendance for this meeting.' : 'Add a student to this group to start taking attendance.';
      list.append(empty);
    }
    rows.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'student-row';
      row.dataset.studentId = item.studentId;
      row.dataset.attendance = item.attendance;
      row.dataset.participation = String(item.participation);
      const identity = document.createElement('div');
      identity.className = 'student-identity';
      const history = document.createElement('button');
      history.type = 'button';
      history.className = 'student-name-button';
      history.textContent = studentName(item.studentId);
      history.setAttribute('aria-label', 'View history for ' + studentName(item.studentId));
      history.addEventListener('click', () => openStudentHistory(item.studentId));
      const score = document.createElement('span');
      score.className = 'student-score';
      identity.append(history, score);
      const student = state.students.find(value => value.id === item.studentId);
      if (student) {
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'student-delete-button';
        deleteButton.setAttribute('aria-label', 'Archive ' + student.name);
        deleteButton.title = state.studentArchiveReady ? 'Archive student' : 'Student records are not ready yet';
        deleteButton.disabled = !state.studentArchiveReady;
        deleteButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
        deleteButton.addEventListener('click', () => onArchiveStudent(student.id));
        identity.append(deleteButton);
      }
      const attendance = document.createElement('div');
      attendance.className = 'choice-group attendance-group';
      attendance.setAttribute('role', 'group');
      attendance.setAttribute('aria-label', 'Attendance for ' + studentName(item.studentId));
      ATTENDANCE_OPTIONS.forEach(([value, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice-button is-' + value;
        button.disabled = !state.extendedAttendanceReady && (value === 'late' || value === 'excused');
        if (button.disabled) button.title = 'Attendance records are not ready yet';
        button.dataset.value = value;
        button.textContent = label;
        button.addEventListener('click', () => {
          row.dataset.attendance = value;
          if (!attends(value)) row.dataset.participation = '0';
          updateStudentRow(row);
          saveChecklistDraft();
          updateChecklistStats();
        });
        attendance.append(button);
      });
      const participation = document.createElement('div');
      participation.className = 'choice-group participation-group';
      participation.setAttribute('role', 'group');
      participation.setAttribute('aria-label', 'Participation for ' + studentName(item.studentId));
      [['1', '+1', 'Participation'], ['0', '0', 'No change'], ['-1', '−1', 'Noise']].forEach(([value, label, meaning]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice-button' + (value === '-1' ? ' is-noise' : '');
        button.dataset.value = value;
        button.textContent = label;
        button.setAttribute('aria-label', meaning + ' ' + label + ' for ' + studentName(item.studentId));
        button.addEventListener('click', () => {
          row.dataset.participation = value;
          updateStudentRow(row);
          saveChecklistDraft();
          updateChecklistStats();
        });
        participation.append(button);
      });
      const noteButton = document.createElement('button');
      noteButton.type = 'button';
      noteButton.className = 'note-toggle';
      noteButton.textContent = item.note ? 'Edit note' : '+ Note';
      noteButton.classList.toggle('has-note', Boolean(item.note));
      noteButton.setAttribute('aria-expanded', 'true');
      const noteId = 'student-note-' + index;
      noteButton.setAttribute('aria-controls', noteId);
      const noteLabel = document.createElement('label');
      noteLabel.id = noteId;
      noteLabel.className = 'student-note-wrap';
      noteLabel.textContent = '';
      const note = document.createElement('textarea');
      note.className = 'student-note';
      note.rows = 1;
      note.maxLength = 300;
      note.placeholder = 'Add note…';
      note.setAttribute('aria-label', 'Note for ' + studentName(item.studentId));
      note.value = item.note || '';
      noteLabel.append(note);
      noteButton.addEventListener('click', () => {
        const isOpen = noteLabel.classList.toggle('is-collapsed') === false;
        noteButton.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) note.focus();
      });
      note.addEventListener('input', () => {
        noteButton.textContent = note.value ? 'Edit note' : '+ Note';
        noteButton.classList.toggle('has-note', Boolean(note.value));
        saveChecklistDraft();
      });
      row.append(identity, attendance, participation, noteLabel);
      updateStudentRow(row);
      list.append(row);
    });
    filterStudentRows();
    updateChecklistStats();
    $('#save-checklist-button').hidden = lesson.archived && !saved;
    $('#save-checklist-button').disabled = !rows.length;
    $('#bulk-attendance-button').disabled = !rows.length;
    saveChecklistDraft();
  }

  function renderAttendanceHistory() {
    const item = state.attendanceHistory[state.attendanceHistoryIndex];
    const list = $('#attendance-history-list');
    list.replaceChildren();
    $('#attendance-history-date').textContent = item
      ? formatDate(item.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      : 'No previous attendance recorded';
    $('#attendance-history-summary').textContent = item
      ? 'Saved attendance and student notes from this class. This view is read-only.'
      : 'There are no saved attendance checklists before this class yet.';
    $('#attendance-history-older').disabled = !item || state.attendanceHistoryIndex >= state.attendanceHistory.length - 1;
    $('#attendance-history-newer').disabled = !item || state.attendanceHistoryIndex === 0;
    if (!item) return;
    const records = state.studentRecords.filter(record => record.classId === item.classId && record.date === item.date)
      .sort((a, b) => studentName(a.studentId).localeCompare(studentName(b.studentId)));
    if (!records.length) {
      const empty = document.createElement('p');
      empty.className = 'previous-notes-empty';
      empty.textContent = 'No student details were saved for this class.';
      list.append(empty);
      return;
    }
    records.forEach(record => {
      const row = document.createElement('article');
      row.className = 'attendance-history-row is-' + record.attendance;
      const name = document.createElement('strong');
      name.textContent = record.studentName || studentName(record.studentId);
      const attendance = document.createElement('span');
      attendance.textContent = attendanceLabel(record.attendance);
      const participation = document.createElement('span');
      const points = Number(record.participation);
      participation.textContent = !attends(record.attendance) ? '—' : points > 0 ? '+1' : points < 0 ? '−1 (Noise)' : '0';
      const note = document.createElement('p');
      note.textContent = record.note || 'No note';
      row.append(name, attendance, participation, note);
      list.append(row);
    });
  }

  function openAttendanceHistory() {
    state.attendanceHistory = state.checklists
      .filter(item => item.classId === state.selectedClassId && item.date < state.selectedDate)
      .sort((a, b) => b.date.localeCompare(a.date));
    state.attendanceHistoryIndex = 0;
    renderAttendanceHistory();
    $('#attendance-history-dialog').showModal();
  }

  function bindAttendanceEvents() {
    $('#student-search').addEventListener('input', filterStudentRows);
    $('#previous-attendance-button').addEventListener('click', openAttendanceHistory);
    $('#attendance-history-older').addEventListener('click', () => {
      if (state.attendanceHistoryIndex < state.attendanceHistory.length - 1) state.attendanceHistoryIndex++;
      renderAttendanceHistory();
    });
    $('#attendance-history-newer').addEventListener('click', () => {
      if (state.attendanceHistoryIndex > 0) state.attendanceHistoryIndex--;
      renderAttendanceHistory();
    });
    $('#close-attendance-history').addEventListener('click', () => $('#attendance-history-dialog').close());
    $('#bulk-attendance-button').addEventListener('click', event => {
      const attendance = event.currentTarget.dataset.attendance === 'absent' ? 'absent' : 'present';
      [...$('#student-list').querySelectorAll('.student-row')].forEach(row => {
        row.dataset.attendance = attendance;
        if (attendance === 'absent') row.dataset.participation = '0';
        updateStudentRow(row);
      });
      saveChecklistDraft();
      updateChecklistStats();
    });
    $('#roster-check-button').addEventListener('click', checkRosterIds);
    $('#roster-check-close').addEventListener('click', () => {
      state.rosterAudit = null;
      renderRosterAudit();
    });
    $('#add-student-button').addEventListener('click', () => {
      saveChecklistDraft();
      const choice = $('#student-choice');
      choice.replaceChildren();
      const create = document.createElement('option');
      create.value = 'new';
      create.textContent = 'Create a new student';
      choice.append(create);
      const listed = new Set(checklistRows().map(item => item.studentId));
      state.students.filter(item => !listed.has(item.id))
        .sort((a, b) => a.name.localeCompare(b.name)).forEach(item => {
          const option = document.createElement('option');
          option.value = item.id;
          option.textContent = item.name + ' · ' + (item.officialGroupId || 'Unknown group');
          choice.append(option);
        });
      $('#student-form').reset();
      $('#new-student-fields').hidden = false;
      $('#view-student-profile').hidden = true;
      $('#save-student-button').textContent = 'Add to official group';
      $('#student-error').hidden = true;
      $('#student-dialog').showModal();
      $('#student-name').focus();
    });
    $('#student-choice').addEventListener('change', () => {
      const existing = $('#student-choice').value !== 'new';
      $('#new-student-fields').hidden = existing;
      $('#view-student-profile').hidden = !existing;
      const selected = state.students.find(item => item.id === $('#student-choice').value);
      $('#save-student-button').textContent = !existing ? 'Add to official group'
        : selected?.officialGroupId === state.selectedClassId ? 'Add to group' : 'Tag for this meeting';
    });
    $('#view-student-profile').addEventListener('click', () => {
      const id = $('#student-choice').value;
      if (id === 'new') return;
      $('#student-dialog').close();
      openStudentHistory(id);
    });
    $('#close-student-dialog').addEventListener('click', () => $('#student-dialog').close());
    $('#cancel-student-dialog').addEventListener('click', () => $('#student-dialog').close());
    $('#student-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (state.pending) return;
      const newStudent = $('#student-choice').value === 'new';
      const name = $('#student-name').value.trim();
      if (newStudent && !name) {
        $('#student-error').textContent = "Enter the student's name.";
        $('#student-error').hidden = false;
        return;
      }
      state.pending = true;
      $('#save-student-button').disabled = true;
      $('#student-error').hidden = true;
      try {
        if (newStudent) {
          const saved = await onRequest('saveStudent', { token: state.token, student: { name, classId: state.selectedClassId } });
          onUpsert(state.students, item => item.id === saved.student.id, saved.student);
          onApplyEnrollment(saved.enrollment);
        } else {
          const studentId = $('#student-choice').value;
          const student = state.students.find(item => item.id === studentId);
          if (!student) throw new Error('Student no longer exists. Reload the dashboard.');
          if (student.officialGroupId === state.selectedClassId) {
            const saved = await onRequest('setEnrollment', {
              token: state.token, classId: state.selectedClassId,
              studentId, active: true,
            });
            onApplyEnrollment(saved);
          } else {
            saveChecklistDraft();
            const rows = checklistRows();
            if (!rows.some(item => item.studentId === studentId)) rows.push({ studentId, attendance: 'present', participation: 0, note: '' });
            state.checklistDrafts.set(checklistKey(), rows);
          }
        }
        $('#student-dialog').close();
        onFinishWrite(newStudent ? 'Student added to official group.' : 'Student added to this meeting. Save the checklist to record attendance.');
      } catch (error) {
        if (typeof window !== 'undefined') window.CrashLog?.record(error);
        if (isSessionError(error)) {
          $('#student-dialog').close();
          onHandleError(error);
        } else {
          $('#student-error').textContent = error.message;
          $('#student-error').hidden = false;
        }
      } finally {
        state.pending = false;
        $('#save-student-button').disabled = false;
      }
    });
    $('#close-history-dialog').addEventListener('click', () => $('#history-dialog').close());
    $('#rename-student-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (state.pending || !state.selectedStudentId) return;
      state.pending = true;
      $('#history-error').hidden = true;
      try {
        const saved = await onRequest('saveStudent', {
          token: state.token,
          student: { id: state.selectedStudentId, name: $('#rename-student-name').value.trim() },
        });
        onUpsert(state.students, item => item.id === saved.student.id, saved.student);
        $('#rename-student-name').dataset.revision = String(saved.student.revision);
        onFinishWrite('Student renamed.');
        $('#history-title').textContent = studentName(state.selectedStudentId) + ' · history';
      } catch (error) {
        if (typeof window !== 'undefined') window.CrashLog?.record(error);
        if (isSessionError(error)) {
          $('#history-dialog').close();
          onHandleError(error);
        } else {
          $('#history-error').textContent = error.message;
          $('#history-error').hidden = false;
        }
      } finally {
        state.pending = false;
      }
    });
    $('#remove-student-button').addEventListener('click', () => onArchiveStudent(state.selectedStudentId));
  }

  return {
    checklistKey,
    savedChecklist,
    savedStudentRows,
    rosterEnrollments,
    studentName,
    checklistRows,
    renderRosterAudit,
    checkRosterIds,
    readChecklistForm,
    saveChecklistDraft,
    updateChecklistSaveButton,
    updateChecklistStats,
    filterStudentRows,
    updateStudentRow,
    renderStudents,
    openStudentHistory,
    openAttendanceHistory,
    renderAttendanceHistory,
    bindAttendanceEvents,
  };
}
