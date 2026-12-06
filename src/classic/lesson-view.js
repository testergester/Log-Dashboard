// Lesson editor form, draft persistence, and previous notes list for the Classic dashboard.
import { clearDraft as clearPersistedDraft, draftScopeFor, saveDraft as savePersistedDraft } from '../draft-store.js';
import {
  LESSON_DETAIL_FIELDS, STANDARD_LESSON_STATUSES, STANDARD_LESSON_TYPES,
  formatDate, savedTime,
} from './date-time.js';
import { LESSON_NOTES_HTML_START, readLessonNotes as readNotesFromElement, sanitizeLessonNotes, showLessonNotes } from './notes-html.js';

export function createLessonView({
  $,
  state,
  lessonsOn,
  logFor,
  onUpdateTeachingSaveState,
  onRequest,
  onUpsert,
  onFinishWrite,
}) {
  let editingRecord = null;
  let archivingRecord = false;
  function draftKey() {
    return state.selectedClassId + '|' + state.selectedDate;
  }

  function readLessonNotes() {
    return readNotesFromElement($('#lesson-notes'));
  }

  function readLessonDetails() {
    return Object.fromEntries(LESSON_DETAIL_FIELDS.map(key => [key, $('#lesson-' + key).value.trim()]));
  }

  function lessonTypeValue() {
    const selected = document.querySelector('input[name="lesson-type"]:checked')?.value || 'Lesson';
    return selected === '__custom' ? $('#custom-lesson-type').value : selected;
  }

  function showCustomLessonType(show) {
    $('#custom-lesson-type-wrap').hidden = !show;
  }

  function lessonStatusValue() {
    const selected = document.querySelector('input[name="lesson-record-status"]:checked')?.value || 'Done';
    return selected === '__custom' ? ($('#custom-lesson-status')?.value || '') : selected;
  }

  function showCustomLessonStatus(show) {
    const wrap = $('#custom-lesson-status-wrap');
    if (wrap) wrap.hidden = !show;
  }

  function saveDraft() {
    if (!state.draftBases.has(draftKey())) state.draftBases.set(draftKey(), logFor(state.selectedClassId, state.selectedDate)?.revision || 0);
    if (!state.selectedClassId || $('#lesson-form').hidden) return;
    const notes = readLessonNotes();
    const rating = document.querySelector('input[name="rating"]:checked')?.value || '';
    const lessonType = lessonTypeValue();
    const lessonStatus = lessonStatusValue();
    const saved = logFor(state.selectedClassId, state.selectedDate);
    const details = readLessonDetails();
    if (
      state.savingLessonKey === draftKey() ||
      notes !== (saved?.notes || '') ||
      rating !== String(saved?.rating || '') ||
      lessonType !== (saved?.lessonType || 'Lesson') ||
      lessonStatus !== (saved?.lessonStatus || 'Done') ||
      LESSON_DETAIL_FIELDS.some(key => details[key] !== (saved?.[key] || ''))
    ) {
      const payload = { notes, rating, lessonType, lessonStatus, ...details };
      state.drafts.set(draftKey(), payload);
      if (state.token) savePersistedDraft(draftScopeFor({ uid: state.token }), { classId: state.selectedClassId, date: state.selectedDate }, { lesson: payload });
    } else {
      state.drafts.delete(draftKey());
      if (state.token) clearPersistedDraft(draftScopeFor({ uid: state.token }), { classId: state.selectedClassId, date: state.selectedDate }, 'lesson');
    }
    onUpdateTeachingSaveState();
  }

  function renderLesson() {
    const item = lessonsOn(state.selectedDate).find(value => value.id === state.selectedClassId);
    $('#lesson-empty').hidden = Boolean(item);
    $('#lesson-form').hidden = !item;
    $('#edit-class-button').hidden = !item || item.archived || state.mode === 'school-teacher';
    if (!item) {
      $('#lesson-title').textContent = 'Select a class';
      return;
    }
    const saved = logFor(item.id, state.selectedDate);
    const draft = state.drafts.get(draftKey());
    $('#lesson-title').textContent = formatDate(state.selectedDate, { weekday: 'long', month: 'short', day: 'numeric' });
    $('#lesson-class-name').textContent = item.name;
    $('#lesson-class-detail').textContent = [item.subject, item.start + '–' + item.end, item.room && 'Room ' + item.room].filter(Boolean).join(' · ');
    showLessonNotes($('#lesson-notes'), draft ? draft.notes : saved?.notes || '');
    LESSON_DETAIL_FIELDS.forEach(key => { $('#lesson-' + key).value = (draft || saved)?.[key] || ''; });
    $('#record-features-hint').hidden = state.lessonDetailsReady && state.extendedAttendanceReady;
    const lessonType = draft ? draft.lessonType : saved?.lessonType || 'Lesson';
    const standardType = STANDARD_LESSON_TYPES.includes(lessonType);
    document.querySelectorAll('input[name="lesson-type"]').forEach(input => {
      input.checked = input.value === (standardType ? lessonType : '__custom');
    });
    $('#custom-lesson-type').value = standardType ? '' : lessonType;
    showCustomLessonType(!standardType);
    const lessonStatus = draft ? draft.lessonStatus : saved?.lessonStatus || 'Done';
    const standardStatus = STANDARD_LESSON_STATUSES.includes(lessonStatus);
    document.querySelectorAll('input[name="lesson-record-status"]').forEach(input => {
      input.checked = input.value === (standardStatus ? lessonStatus : '__custom');
    });
    if ($('#custom-lesson-status')) $('#custom-lesson-status').value = standardStatus ? '' : lessonStatus;
    showCustomLessonStatus(!standardStatus);
    document.querySelectorAll('input[name="rating"]').forEach(input => {
      input.checked = input.value === String(draft ? draft.rating : saved?.rating || '');
    });
    $('#lesson-status').classList.remove('error');
    $('#lesson-status').textContent = draft ? 'Unsaved changes' : saved ? 'Saved ' + savedTime(saved.updatedAt) : 'Not saved yet';
    $('#save-lesson-button').disabled = Boolean(item.archived && !saved);
  }

  function appendLessonDetails(entry, item) {
    [['unit', 'Unit'], ['lessonTitle', 'Lesson title'], ['nextClassNotes', 'Next class']].forEach(([key, label]) => {
      if (!item[key]) return;
      const detail = document.createElement('p');
      detail.className = 'lesson-record-detail';
      const title = document.createElement('strong');
      title.textContent = label + ': ';
      detail.append(title, document.createTextNode(item[key]));
      entry.append(detail);
    });
  }

  function renderPreviousNotes() {
    const list = $('#previous-notes-list');
    list.replaceChildren();
    if (!state.selectedClassId) return;
    const previous = state.logs.filter(item => item.classId === state.selectedClassId && item.date < state.selectedDate)
      .sort((a, b) => a.date.localeCompare(b.date));
    $('#previous-records-hint').textContent = previous.length
      ? previous.length + (previous.length === 1 ? ' saved lesson' : ' saved lessons') + ' · Latest: ' +
        formatDate(previous[previous.length - 1].date, { weekday: 'short', month: 'short', day: 'numeric' })
      : 'No saved lessons yet';
    if (!previous.length) {
      const empty = document.createElement('p');
      empty.className = 'previous-notes-empty';
      empty.textContent = 'No earlier records for this group yet.';
      list.append(empty);
      return;
    }
    previous.forEach(item => {
      const entry = document.createElement('article');
      entry.className = 'previous-note';
      const date = document.createElement('span');
      date.className = 'previous-note-date';
      date.textContent = formatDate(item.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      const notes = document.createElement('div');
      notes.className = 'lesson-notes-content';
      showLessonNotes(notes, item.notes || 'No notes added.');
      entry.append(date, notes);
      appendLessonDetails(entry, item);
      const details = document.createElement('small');
      details.textContent = (item.lessonType || 'Lesson') + ' · ' + (item.lessonStatus || 'Done');
      entry.append(details);
      if (item.rating) {
        const rating = document.createElement('small');
        rating.textContent = 'Class rating: ' + item.rating + '/5';
        entry.append(rating);
      }
      const actions = document.createElement('div');
      actions.className = 'record-actions';
      ['Edit', 'Delete'].forEach(label => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'record-icon-button ' + (label === 'Edit' ? 'record-edit-button' : 'record-delete-button');
        button.setAttribute('aria-label', label + ' lesson record for ' + item.date);
        button.title = label + ' lesson record';
        button.innerHTML = label === 'Edit'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15v5Z"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
        button.addEventListener('click', () => openRecordDialog(item, label === 'Delete'));
        actions.append(button);
      });
      entry.append(actions);
      list.append(entry);
    });
    list.scrollTop = list.scrollHeight;
  }

  function updateNotesFormatting() {
    const selection = window.getSelection();
    if (!selection?.anchorNode || !$('#lesson-notes').contains(selection.anchorNode)) return;
    document.querySelectorAll('[data-notes-command="bold"], [data-notes-command="italic"]').forEach(button => {
      button.setAttribute('aria-pressed', String(document.queryCommandState(button.dataset.notesCommand)));
    });
  }

  function openRecordDialog(item, archive) {
    if (state.pending) return;
    editingRecord = { ...item };
    archivingRecord = archive;
    $('#record-title').textContent = archive ? 'Delete lesson record' : 'Edit lesson record';
    $('#record-info').textContent = item.className + ' · ' + formatDate(item.date, { year: 'numeric', month: 'short', day: 'numeric' });
    $('#record-edit-fields').hidden = archive;
    $('#record-archive-fields').hidden = !archive;
    $('#record-reason').required = archive;
    $('#record-reason').value = '';
    $('#record-error').textContent = '';
    $('#record-confirm').textContent = archive ? 'Confirm deletion' : 'Save changes';
    ['className', 'subject', 'start', 'end', 'room', 'lessonType', 'lessonStatus', 'rating', ...LESSON_DETAIL_FIELDS].forEach(key => {
      $('#record-' + key).value = item[key] || (key === 'lessonType' ? 'Lesson' : key === 'lessonStatus' ? 'Done' : '');
    });
    showLessonNotes($('#record-notes'), item.notes || '');
    $('#record-dialog').showModal();
  }

  function bindLessonEvents() {
    $('#lesson-notes').addEventListener('input', () => {
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
      $('#lesson-status').classList.remove('error');
    });
    LESSON_DETAIL_FIELDS.forEach(key => $('#lesson-' + key).addEventListener('input', () => {
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
    }));
    $('#lesson-notes').addEventListener('paste', event => {
      event.preventDefault();
      document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
    });
    document.querySelectorAll('[data-notes-command]').forEach(button => {
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => {
        $('#lesson-notes').focus();
        const command = button.dataset.notesCommand === 'removeList'
          ? document.queryCommandState('insertOrderedList') ? 'insertOrderedList'
            : document.queryCommandState('insertUnorderedList') ? 'insertUnorderedList' : null
          : button.dataset.notesCommand;
        if (command) {
          document.execCommand('styleWithCSS', false, false);
          document.execCommand(command, false);
        }
        updateNotesFormatting();
        saveDraft();
        $('#lesson-status').textContent = 'Unsaved changes';
        $('#lesson-status').classList.remove('error');
      });
    });
    document.addEventListener?.('selectionchange', updateNotesFormatting);
    document.querySelectorAll('input[name="rating"]').forEach(input => input.addEventListener('change', () => {
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
      $('#lesson-status').classList.remove('error');
    }));
    document.querySelectorAll('input[name="lesson-type"]').forEach(input => input.addEventListener('change', () => {
      showCustomLessonType(input.value === '__custom');
      if (input.value === '__custom') $('#custom-lesson-type').focus();
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
      $('#lesson-status').classList.remove('error');
    }));
    $('#custom-lesson-type').addEventListener('input', () => {
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
      $('#lesson-status').classList.remove('error');
    });
    document.querySelectorAll('input[name="lesson-record-status"]').forEach(input => input.addEventListener('change', () => {
      showCustomLessonStatus(input.value === '__custom');
      if (input.value === '__custom') $('#custom-lesson-status')?.focus();
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
      $('#lesson-status').classList.remove('error');
    }));
    $('#custom-lesson-status')?.addEventListener('input', () => {
      saveDraft();
      $('#lesson-status').textContent = 'Unsaved changes';
      $('#lesson-status').classList.remove('error');
    });
    $('#record-cancel').addEventListener('click', () => { if (!state.pending) $('#record-dialog').close(); });
    $('#record-dialog').addEventListener('cancel', event => { if (state.pending) event.preventDefault(); });
    $('#record-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (state.pending || !editingRecord) return;
      const item = editingRecord;
      const reason = $('#record-reason').value.trim();
      if (archivingRecord && !reason) { $('#record-error').textContent = 'Explain why before confirming.'; return; }
      const record = { ...item };
      ['className', 'subject', 'start', 'end', 'room', 'lessonType', 'lessonStatus', 'rating', ...LESSON_DETAIL_FIELDS].forEach(key => { record[key] = $('#record-' + key).value; });
      if (!archivingRecord && !state.lessonDetailsReady && LESSON_DETAIL_FIELDS.some(key => record[key])) {
        $('#record-error').textContent = 'Lesson records are not ready yet.';
        return;
      }
      const safe = sanitizeLessonNotes($('#record-notes'));
      record.notes = LESSON_NOTES_HTML_START + safe.innerHTML + '</div>';
      state.pending = true;
      $('#record-confirm').disabled = true;
      try {
        if (archivingRecord) {
          await onRequest('archiveLog', { token: state.token, classId: item.classId, date: item.date, reason });
          state.logs = state.logs.filter(log => !(log.classId === item.classId && log.date === item.date));
          state.drafts.delete(item.classId + '|' + item.date);
        } else {
          const saved = await onRequest('editLog', { token: state.token, log: record });
          onUpsert(state.logs, log => log.classId === saved.classId && log.date === saved.date, saved);
        }
        $('#record-dialog').close();
        onFinishWrite(archivingRecord ? 'Lesson moved to ArchivedLessonLogs.' : 'Lesson record updated.');
      } catch (error) {
        if (typeof window !== 'undefined') window.CrashLog?.record(error);
        $('#record-error').textContent = error.message;
      } finally {
        state.pending = false;
        $('#record-confirm').disabled = false;
      }
    });
  }

  return {
    draftKey,
    readLessonNotes,
    saveDraft,
    readLessonDetails,
    lessonTypeValue,
    showCustomLessonType,
    lessonStatusValue,
    showCustomLessonStatus,
    renderLesson,
    renderPreviousNotes,
    appendLessonDetails,
    updateNotesFormatting,
    getEditingRecord: () => editingRecord,
    bindLessonEvents,
  };
}
