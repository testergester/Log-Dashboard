// Add/Edit class dialog DOM management and form handlers for the Classic teaching dashboard.
import { WEEKDAYS, addDays, minutes, mondayOf, weekday } from './date-time.js';

export function createClassDialog({
  $,
  state,
  onRequest,
  onUpsert,
  onFinishWrite,
  onHandleError,
  isSessionError,
}) {
  let nextMeetingFieldId = 0;

  function updateAddClassMeetingButton() {
    $('#add-class-meeting').disabled = !state.meetingScheduleReady || $('#additional-class-meetings').children.length >= 27;
    $('#meeting-upgrade-hint').hidden = state.meetingScheduleReady;
  }

  function updateGroupIdFields() {
    const useRandomId = $('#random-group-id').checked;
    $('#custom-group-id-wrap').hidden = useRandomId;
    $('#custom-group-id').required = !useRandomId;
    if (useRandomId) $('#custom-group-id').value = '';
    else $('#custom-group-id').focus();
  }

  function appendClassMeeting(meeting = {}) {
    if ($('#additional-class-meetings').children.length >= 27) return;
    const fieldId = ++nextMeetingFieldId;
    const card = document.createElement('div');
    card.className = 'additional-meeting';
    card.innerHTML =
      '<div class="additional-meeting-heading"><strong>Another slot</strong><button type="button" class="button button-text remove-meeting">Remove</button></div>' +
      '<div class="form-row"><div><label for="meeting-day-' + fieldId + '">Weekday</label><select id="meeting-day-' + fieldId + '" class="meeting-weekday" required>' +
      WEEKDAYS.map((day, index) => '<option value="' + (index + 1) + '">' + day + '</option>').join('') +
      '</select></div><div><label for="meeting-room-' + fieldId + '">Room (optional)</label><input id="meeting-room-' + fieldId + '" class="meeting-room" maxlength="120" placeholder="e.g. 201"></div></div>' +
      '<div class="form-row"><div><label for="meeting-start-' + fieldId + '">Starts</label><input id="meeting-start-' + fieldId + '" class="meeting-start" type="time" required></div>' +
      '<div><label for="meeting-end-' + fieldId + '">Ends</label><input id="meeting-end-' + fieldId + '" class="meeting-end" type="time" required></div></div>';
    const used = new Set([
      Number($('#class-weekday').value),
      ...[...$('#additional-class-meetings').querySelectorAll('.meeting-weekday')].map(input => Number(input.value)),
    ]);
    card.querySelector('.meeting-weekday').value = String(
      meeting.weekday || [1, 2, 3, 4, 5, 6, 7].find(day => !used.has(day)) || 1
    );
    card.querySelector('.meeting-start').value = meeting.start || '';
    card.querySelector('.meeting-end').value = meeting.end || '';
    card.querySelector('.meeting-room').value = meeting.room || '';
    card.querySelector('.remove-meeting').addEventListener('click', () => {
      card.remove();
      updateAddClassMeetingButton();
    });
    $('#additional-class-meetings').append(card);
    updateAddClassMeetingButton();
  }

  function openClassDialog(item, defaults = {}) {
    if (state.pending || state.savingAll) return;
    $('#class-form').reset();
    $('#additional-class-meetings').replaceChildren();
    $('#class-error').hidden = true;
    $('#class-id').value = item?.id || '';
    $('#class-id').dataset.revision = String(item?.revision || 0);
    $('#group-id-fields').hidden = Boolean(item);
    $('#class-dialog-title').textContent = item ? 'Edit class' : 'Add class';
    $('#archive-class-button').hidden = !item;
    if (item) {
      $('#class-name').value = item.name;
      $('#class-subject').value = item.subject;
      if ($('#class-activity-type')) $('#class-activity-type').value = item.activityType || 'regular';
      $('#class-weekday').value = String(item.weekday);
      $('#class-start').value = item.start;
      $('#class-end').value = item.end;
      $('#class-room').value = item.room || '';
      (item.meetings || []).slice(1).forEach(meeting => appendClassMeeting(meeting));
    } else {
      $('#random-group-id').checked = true;
      updateGroupIdFields();
      $('#class-weekday').value = String(defaults.weekday || weekday(state.selectedDate));
      $('#class-start').value = defaults.start || '';
      $('#class-end').value = defaults.end || '';
    }
    updateAddClassMeetingButton();
    $('#class-dialog').showModal();
    $('#class-name').focus();
  }

  function additionalClassMeetings() {
    return [...$('#additional-class-meetings').children].map(card => ({
      weekday: Number(card.querySelector('.meeting-weekday').value),
      start: card.querySelector('.meeting-start').value,
      end: card.querySelector('.meeting-end').value,
      room: card.querySelector('.meeting-room').value.trim(),
    }));
  }

  function bindClassDialogEvents() {
    $('#add-class-button').addEventListener('click', () => openClassDialog(null));
    $('#edit-class-button').addEventListener('click', () => {
      const item = state.classes.find(value => value.id === state.selectedClassId && value.active);
      if (item) openClassDialog(item);
    });
    $('#close-dialog').addEventListener('click', () => $('#class-dialog').close());
    $('#cancel-class-button').addEventListener('click', () => $('#class-dialog').close());
    $('#random-group-id').addEventListener('change', updateGroupIdFields);
    $('#add-class-meeting').addEventListener('click', () => appendClassMeeting());
    $('#class-dialog').addEventListener('click', event => {
      if (event.target === $('#class-dialog')) $('#class-dialog').close();
    });

    $('#class-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (state.pending) return;
      const item = {
        id: $('#class-id').value || undefined,
        requestedId: !$('#class-id').value && !$('#random-group-id').checked
          ? $('#custom-group-id').value.trim() : undefined,
        name: $('#class-name').value.trim(),
        subject: $('#class-subject').value.trim(),
        activityType: $('#class-activity-type')?.value || 'regular',
        weekday: Number($('#class-weekday').value),
        start: $('#class-start').value,
        end: $('#class-end').value,
        room: $('#class-room').value.trim(),
        meetings: additionalClassMeetings(),
      };
      if (!item.id && !$('#random-group-id').checked && !item.requestedId) {
        $('#class-error').textContent = 'Enter a custom group ID or choose random ID generation.';
        $('#class-error').hidden = false;
        return;
      }
      if (item.requestedId && !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/.test(item.requestedId)) {
        $('#class-error').textContent = 'Group ID must start with a letter or number and use only letters, numbers, spaces, dots, underscores, or hyphens.';
        $('#class-error').hidden = false;
        return;
      }
      const allMeetings = [{ weekday: item.weekday, start: item.start, end: item.end, room: item.room }, ...item.meetings];
      if (allMeetings.some(meeting => meeting.start >= meeting.end)) {
        $('#class-error').textContent = 'End time must be after start time for every meeting.';
        $('#class-error').hidden = false;
        return;
      }
      const hasSelfOverlap = allMeetings.some((a, i) => allMeetings.some((b, j) =>
        j > i && Number(a.weekday) === Number(b.weekday) && minutes(a.start) < minutes(b.end) && minutes(a.end) > minutes(b.start)
      ));
      if (hasSelfOverlap) {
        $('#class-error').textContent = 'Two meetings for this class overlap on the same weekday.';
        $('#class-error').hidden = false;
        return;
      }
      const conflict = state.classes.filter(existing => existing.active && existing.id !== item.id)
        .flatMap(existing => (existing.meetings || [existing]).map(meeting => ({ name: existing.name, ...meeting })))
        .find(existing => allMeetings.some(meeting => Number(existing.weekday) === meeting.weekday &&
          minutes(meeting.start) < minutes(existing.end) && minutes(meeting.end) > minutes(existing.start)));
      if (conflict) {
        $('#class-error').textContent = 'A meeting overlaps with ' + conflict.name + ' (' +
          conflict.start + '–' + conflict.end + ') on ' + WEEKDAYS[Number(conflict.weekday) - 1] + '.';
        $('#class-error').hidden = false;
        return;
      }
      state.pending = true;
      $('#save-class-button').disabled = true;
      $('#save-class-button').textContent = 'Saving…';
      $('#class-error').hidden = true;
      try {
        const saved = await onRequest('saveClass', { token: state.token, class: item });
        $('#class-dialog').close();
        state.selectedClassId = saved.id;
        if (!saved.meetings.some(meeting => Number(meeting.weekday) === weekday(state.selectedDate))) {
          state.selectedDate = addDays(mondayOf(state.selectedDate), Number(item.weekday) - 1);
        }
        onUpsert(state.classes, existing => existing.id === saved.id, saved);
        onFinishWrite('Class saved.');
      } catch (error) {
        if (typeof window !== 'undefined') window.CrashLog?.record(error);
        if (isSessionError(error)) {
          $('#class-dialog').close();
          onHandleError(error);
        } else {
          $('#class-error').textContent = error.message;
          $('#class-error').hidden = false;
        }
      } finally {
        state.pending = false;
        $('#save-class-button').disabled = false;
        $('#save-class-button').textContent = 'Save class';
      }
    });

    $('#archive-class-button').addEventListener('click', async () => {
      const id = $('#class-id').value;
      if (!id || state.pending) return;
      if (!confirm('Archive this class? Its saved lesson logs will remain available on their dates.')) return;
      state.pending = true;
      $('#archive-class-button').disabled = true;
      try {
        const saved = await onRequest('archiveClass', { token: state.token, classId: id });
        $('#class-dialog').close();
        state.selectedClassId = '';
        const archived = state.classes.find(item => item.id === saved.id);
        if (archived) Object.assign(archived, { active: false, updatedAt: saved.updatedAt });
        onFinishWrite('Class archived.');
      } catch (error) {
        if (typeof window !== 'undefined') window.CrashLog?.record(error);
        if (isSessionError(error)) {
          $('#class-dialog').close();
          onHandleError(error);
        } else {
          $('#class-error').textContent = error.message;
          $('#class-error').hidden = false;
        }
      } finally {
        state.pending = false;
        $('#archive-class-button').disabled = false;
      }
    });
  }

  return {
    openClassDialog,
    appendClassMeeting,
    updateAddClassMeetingButton,
    additionalClassMeetings,
    updateGroupIdFields,
    bindClassDialogEvents,
  };
}
