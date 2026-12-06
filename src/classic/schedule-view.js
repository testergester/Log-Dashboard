// Day and Week schedule rendering for the Classic teaching dashboard.
import { buildBellPeriods } from '../grading-rules.js';
import {
  WEEKDAYS, activityBadge, addDays, dateAtUTC, formatDate, minutes, mondayOf,
  timeNowInTashkent, todayInTashkent, weekday,
} from './date-time.js';

export function createScheduleView({ $, state, onSaveDrafts, onChangeDate, onRender }) {
  function logFor(id, date) {
    return state.logs.find(log => log.classId === id && log.date === date);
  }

  function activeClassesOn(date) {
    const day = weekday(date);
    return state.classes.filter(item => item.active).flatMap(item =>
      (item.meetings || [{ weekday: item.weekday, start: item.start, end: item.end, room: item.room }])
        .filter(meeting => Number(meeting.weekday) === day)
        .map(meeting => ({ ...item, weekday: day, start: meeting.start, end: meeting.end, room: meeting.room }))
    );
  }

  function lessonsOn(date) {
    const active = activeClassesOn(date).map(item => ({ ...item, date, archived: false }));
    const activeIds = new Set(active.map(item => item.id));
    const historicalIds = new Set([
      ...state.logs.filter(log => log.date === date).map(log => log.classId),
      ...state.checklists.filter(item => item.date === date).map(item => item.classId),
    ]);
    const historical = [...historicalIds].filter(id => !activeIds.has(id)).map(id => {
      const log = logFor(id, date);
      const original = state.classes.find(item => item.id === id);
      return {
        id,
        name: log?.className || original?.name || 'Class',
        subject: log?.subject || original?.subject || '',
        start: log?.start || original?.start || '00:00',
        end: log?.end || original?.end || '00:00',
        room: log?.room || original?.room || '',
        date,
        archived: true,
      };
    });
    return [...active, ...historical].sort((a, b) =>
      minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end) || String(a.name).localeCompare(String(b.name)));
  }

  function statusFor(item, date) {
    const log = logFor(item.id, date);
    if (log) return [log.lessonStatus || 'Done', 'logged status-' + String(log.lessonStatus || 'Done').toLowerCase()];
    if (state.checklists.some(value => value.classId === item.id && value.date === date)) return ['Checklist saved', 'logged'];
    if (date !== todayInTashkent()) return [item.archived ? 'Archived' : 'Scheduled', ''];
    const now = timeNowInTashkent();
    if (now >= minutes(item.start) && now < minutes(item.end)) return ['In progress', 'current'];
    if (now < minutes(item.start)) {
      const upcoming = lessonsOn(date).filter(value => !value.archived && minutes(value.start) > now);
      if (upcoming[0] && upcoming[0].id === item.id) return ['Up next', 'next'];
    }
    return [item.archived ? 'Archived' : now >= minutes(item.end) ? 'Finished' : 'Scheduled', ''];
  }

  function filteredLessons(date) {
    return lessonsOn(date).filter(item => !state.groupFilter || item.id === state.groupFilter);
  }

  function isMultiSlotActivity(item) {
    if (item.activityType === 'eca' || item.activityType === 'master_class') return true;
    const label = `${item.name || ''} ${item.subject || ''}`.toLowerCase();
    return /\beca\b|extra[\s-]?curricular|master[\s-]?class|\bmc\b/.test(label);
  }

  function coveredBellSlots(item, bellSlots) {
    const s = minutes(item.start);
    const e = minutes(item.end);
    return bellSlots.filter(p => s <= minutes(p.start) && e >= minutes(p.end));
  }

  function lessonsInSlot(lessons, period) {
    const pStart = minutes(period.start);
    const pEnd = minutes(period.end);
    return lessons.filter(item => {
      if (item.start === period.start && item.end === period.end) return true;
      if (period.number && isMultiSlotActivity(item)) {
        return minutes(item.start) <= pStart && minutes(item.end) >= pEnd;
      }
      return false;
    });
  }

  function schoolPeriods(dates) {
    const { schedule, morning, afternoon } = buildBellPeriods(state.gradingSettings || {});
    const noteText = `${schedule.dayStart} start · ${schedule.periodMinutes} min lessons · ${schedule.breakMinutes} min breaks`;
    const dayNote = document.querySelector('.school-day-note');
    if (dayNote) dayNote.textContent = `${schedule.periodMinutes} min lessons · ${schedule.breakMinutes} min breaks`;
    const weekNote = document.querySelector('.week-preview-heading p');
    if (weekNote) weekNote.textContent = noteText;
    const allBellSlots = [...morning, ...afternoon];
    const periods = new Map(morning.map(p => [p.start + '|' + p.end, { start: p.start, end: p.end, number: p.number, shift: 'morning' }]));
    dates.forEach(date => lessonsOn(date).forEach(item => {
      const k = item.start + '|' + item.end;
      if (periods.has(k)) return;
      const exactAfternoon = afternoon.find(p => p.start === item.start && p.end === item.end);
      if (exactAfternoon) {
        periods.set(k, { start: exactAfternoon.start, end: exactAfternoon.end, number: exactAfternoon.number, shift: 'afternoon' });
        return;
      }
      if (isMultiSlotActivity(item)) {
        const covered = coveredBellSlots(item, allBellSlots);
        if (covered.length) {
          covered.forEach(p => {
            const pk = p.start + '|' + p.end;
            if (!periods.has(pk)) periods.set(pk, { start: p.start, end: p.end, number: p.number, shift: p.shift });
          });
          return;
        }
      }
      periods.set(k, { start: item.start, end: item.end, number: null, shift: null });
    }));
    return [...periods.values()].sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end));
  }

  function periodLabel(period) {
    if (!period.number) return 'Other';
    return period.shift === 'afternoon' ? '2nd shift · Lesson ' + period.number : 'Lesson ' + period.number;
  }

  function groupHuesFor(classes) {
    return new Map([...new Set(classes.filter(item => item.active).map(item => String(item.id)))].sort()
      .map((id, index) => [id, ((210 + index * 137.508) % 360).toFixed(1)]));
  }

  function classCard(item, date, hue) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'schedule-card' + (item.activityType && item.activityType !== 'regular' ? ' is-activity-' + item.activityType : '');
    button.style.setProperty('--group-hue', hue || '210');
    const selected = state.selectedClassId === item.id && state.selectedDate === date;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    const time = document.createElement('span');
    time.className = 'schedule-time';
    time.textContent = item.start;
    const end = document.createElement('small');
    end.textContent = item.end;
    time.append(end);
    const main = document.createElement('span');
    main.className = 'schedule-main';
    const name = document.createElement('strong');
    name.textContent = item.name;
    const badge = activityBadge(item.activityType);
    if (badge) name.append(' ', badge);
    const detail = document.createElement('span');
    detail.textContent = [item.subject, item.room && 'Room ' + item.room].filter(Boolean).join(' · ');
    main.append(name, detail);
    const [label, className] = statusFor(item, date);
    const status = document.createElement('span');
    status.className = 'status-pill ' + className;
    status.textContent = label;
    button.append(time, main, status);
    button.addEventListener('click', () => {
      if (state.pending || state.savingAll) return;
      onSaveDrafts();
      if (state.selectedClassId !== item.id) $('#student-search').value = '';
      state.selectedDate = date;
      state.selectedClassId = item.id;
      onRender();
      if (typeof matchMedia !== 'undefined' && matchMedia('(max-width: 700px)').matches) $('#group-view').scrollIntoView({ block: 'start' });
    });
    return button;
  }

  function renderWeekStrip() {
    const strip = $('#week-strip');
    strip.replaceChildren();
    const monday = mondayOf(state.selectedDate);
    for (let offset = 0; offset < 7; offset++) {
      const date = addDays(monday, offset);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'week-day';
      if (date === state.selectedDate) button.setAttribute('aria-current', 'date');
      const name = document.createElement('span');
      name.className = 'day-name';
      name.textContent = WEEKDAYS[offset].slice(0, 3);
      const number = document.createElement('span');
      number.className = 'day-number';
      number.textContent = dateAtUTC(date).getUTCDate();
      const count = document.createElement('span');
      count.className = 'day-count';
      const total = lessonsOn(date).length;
      count.textContent = total + (total === 1 ? ' class' : ' classes');
      button.append(name, number, count);
      button.addEventListener('click', () => onChangeDate(date));
      strip.append(button);
    }
  }

  function renderSchedule() {
    const list = $('#schedule-list');
    list.replaceChildren();
    const date = state.selectedDate;
    const lessons = filteredLessons(date);
    const groupHues = groupHuesFor(state.classes);
    $('#schedule-kicker').textContent = 'DAILY TIMETABLE';
    $('#schedule-title').textContent = 'Day plan';
    $('#class-count').textContent = lessons.length + (lessons.length === 1 ? ' class' : ' classes');
    schoolPeriods([date]).forEach(period => {
      const slot = document.createElement('section');
      slot.className = 'day-period';
      const heading = document.createElement('h3');
      heading.textContent = periodLabel(period) + ' · ' + period.start + '–' + period.end;
      slot.append(heading);
      const items = lessonsInSlot(lessons, period);
      items.forEach(item => slot.append(classCard(item, date, groupHues.get(String(item.id)))));
      if (!items.length) {
        const empty = document.createElement('p');
        empty.className = 'period-empty';
        empty.textContent = state.groupFilter ? 'No lesson for this group' : 'No lesson';
        slot.append(empty);
      }
      list.append(slot);
    });
  }

  function renderClassFilters() {
    const container = $('#class-filters');
    if (!container) return;
    container.replaceChildren();
    const groups = [...new Map(state.classes.filter(item => item.active).map(item => [item.id, item])).values()];
    const groupHues = groupHuesFor(state.classes);
    if (!groups.some(item => item.id === state.groupFilter)) state.groupFilter = '';
    [{ id: '', name: 'All groups' }, ...groups].forEach(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'class-filter' + (item.id ? ' group-filter' : '');
      if (item.id) button.style.setProperty('--group-hue', groupHues.get(String(item.id)) || '210');
      button.textContent = item.name;
      button.setAttribute('aria-pressed', String(state.groupFilter === item.id));
      button.disabled = state.pending || state.savingAll;
      button.addEventListener('click', () => {
        if (state.pending || state.savingAll) return;
        onSaveDrafts();
        state.groupFilter = item.id;
        const available = filteredLessons(state.selectedDate);
        if (item.id && available.length) state.selectedClassId = available[0].id;
        $('#student-search').value = '';
        onRender();
      });
      container.append(button);
    });
    const week = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(state.selectedDate), i));
    const lessons = week.reduce((sum, date) => sum + activeClassesOn(date).length, 0);
    $('#workspace-summary').textContent = lessons + ' lessons this week · ' + groups.length + ' groups';
  }

  function weekGridHeading(text, className) {
    const heading = document.createElement('div');
    heading.className = 'week-grid-heading ' + className;
    heading.setAttribute('role', 'columnheader');
    heading.textContent = text;
    return heading;
  }

  function weekClassButton(item, date, hue) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'week-class-button';
    button.style.setProperty('--group-hue', hue || '210');
    button.classList.toggle('is-selected', state.selectedClassId === item.id && state.selectedDate === date);
    button.setAttribute('aria-label', item.name + ', ' + formatDate(date, { weekday: 'long' }) + ', ' + item.start + '–' + item.end);
    const name = document.createElement('strong');
    name.textContent = item.name;
    const detail = document.createElement('span');
    detail.textContent = [item.subject, item.room && 'Room ' + item.room].filter(Boolean).join(' · ');
    const time = document.createElement('span');
    time.textContent = item.start + '–' + item.end;
    button.append(name, detail, time);
    button.addEventListener('click', () => {
      if (state.pending || state.savingAll) return;
      onSaveDrafts();
      state.selectedDate = date;
      state.selectedClassId = item.id;
      $('#student-search').value = '';
      closeWeekPreview();
      onRender();
      if (typeof matchMedia !== 'undefined' && matchMedia('(max-width: 700px)').matches) $('#group-view').scrollIntoView({ block: 'start' });
    });
    return button;
  }

  function renderWeekGrid(container, dates) {
    const groupHues = groupHuesFor(state.classes);
    const orderedPeriods = schoolPeriods(dates);
    const grid = document.createElement('div');
    grid.className = 'week-grid';
    grid.setAttribute('role', 'table');
    grid.setAttribute('aria-label', 'Weekly lesson periods');

    const headerRow = document.createElement('div');
    headerRow.className = 'week-grid-row';
    headerRow.setAttribute('role', 'row');
    headerRow.append(weekGridHeading('Lesson / time', 'time-heading start-heading'));
    const today = todayInTashkent();
    dates.forEach(date => {
      const heading = weekGridHeading(formatDate(date, { weekday: 'long', month: 'short', day: 'numeric' }), 'day-heading');
      heading.classList.toggle('is-today', date === today);
      headerRow.append(heading);
    });
    grid.append(headerRow);

    orderedPeriods.forEach(period => {
      const row = document.createElement('div');
      row.className = 'week-grid-row';
      row.setAttribute('role', 'row');
      const start = document.createElement('div');
      start.className = 'week-time start-time';
      start.setAttribute('role', 'rowheader');
      start.textContent = periodLabel(period);
      const time = document.createElement('span');
      time.textContent = period.start + '–' + period.end;
      start.append(time);
      row.append(start);
      dates.forEach(date => {
        const items = lessonsInSlot(filteredLessons(date), period)
          .sort((left, right) => String(left.name).localeCompare(String(right.name)));
        const cell = document.createElement('div');
        cell.className = 'week-grid-cell';
        cell.setAttribute('role', 'cell');
        cell.classList.toggle('is-today', date === today);
        if (items.length) {
          cell.classList.add('is-occupied');
          items.forEach(item => cell.append(weekClassButton(item, date, groupHues.get(String(item.id)))));
        } else {
          const free = document.createElement('span');
          free.className = 'week-empty';
          free.textContent = state.groupFilter ? 'No lesson for this group' : 'No lesson';
          cell.append(free);
        }
        row.append(cell);
      });
      grid.append(row);
    });
    container.append(grid);
  }

  let weekCloseTimer;
  function syncWeekControls() {
    const open = state.view === 'week';
    $('#week-preview').hidden = !open;
    $('#week-view-button').setAttribute('aria-expanded', String(open));
    $('#week-view-button').setAttribute('aria-pressed', String(open));
    $('#day-view-button').setAttribute('aria-pressed', String(!open));
    $('#previous-date').setAttribute('aria-label', open ? 'Previous week' : 'Previous day');
    $('#next-date').setAttribute('aria-label', open ? 'Next week' : 'Next day');
  }

  function renderWeekPreview() {
    const monday = mondayOf(state.selectedDate);
    const dates = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
    const visibleDates = dates.filter((date, index) => index < 5 || lessonsOn(date).length);
    $('#week-preview-title').textContent = 'Week plan · ' + formatDate(monday, { month: 'short', day: 'numeric' }) + '–' + formatDate(visibleDates.at(-1), { month: 'short', day: 'numeric' });
    $('#week-preview-grid').replaceChildren();
    renderWeekGrid($('#week-preview-grid'), visibleDates);
  }

  function positionWeekPreview() {
    const panel = $('#week-preview');
    if (window.innerWidth <= 700) {
      ['top', 'left', 'width', 'height', 'max-height', 'transform'].forEach(property => panel.style.removeProperty(property));
      return;
    }
    const button = $('#week-view-button').getBoundingClientRect();
    const beside = window.innerWidth - button.right - 28 >= 720;
    const top = beside ? 70 : Math.min(button.bottom + 8, window.innerHeight - 180);
    panel.style.top = Math.max(12, top) + 'px';
    panel.style.maxHeight = (window.innerHeight - Math.max(12, top) - 12) + 'px';
    panel.style.left = beside ? (button.right + 12) + 'px' : '12px';
    panel.style.width = beside ? Math.min(1120, window.innerWidth - button.right - 24) + 'px' : 'calc(100vw - 24px)';
    panel.style.transform = 'none';
  }

  function openWeekPreview() {
    clearTimeout(weekCloseTimer);
    state.view = 'week';
    syncWeekControls();
    positionWeekPreview();
    renderWeekPreview();
  }

  function closeWeekPreview(restoreFocus = false) {
    clearTimeout(weekCloseTimer);
    state.view = 'day';
    syncWeekControls();
    if (restoreFocus) $('#week-view-button').focus();
  }

  function leaveWeekPreview(event) {
    if (event.pointerType === 'touch') return;
    weekCloseTimer = setTimeout(() => closeWeekPreview(), 220);
  }

  function bindWeekPreviewEvents() {
    $('#day-view-button').addEventListener('click', () => closeWeekPreview());
    $('#week-view-button').addEventListener('click', event => {
      openWeekPreview();
      if (event.detail === 0) $('#close-week-preview').focus();
    });
    $('#week-view-button').addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' && window.innerWidth > 700) openWeekPreview();
    });
    $('#week-view-button').addEventListener('pointerleave', leaveWeekPreview);
    $('#week-preview').addEventListener('pointerenter', () => clearTimeout(weekCloseTimer));
    $('#week-preview').addEventListener('pointerleave', leaveWeekPreview);
    $('#close-week-preview').addEventListener('click', () => closeWeekPreview(true));
    $('#week-view-button').addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        openWeekPreview();
        $('#close-week-preview').focus();
      }
    });
    document.addEventListener?.('pointerdown', event => {
      if (state.view === 'week' && !$('#week-preview').contains(event.target) && !$('#week-view-button').contains(event.target)) closeWeekPreview();
    });
    document.addEventListener?.('keydown', event => {
      if (event.key === 'Escape' && state.view === 'week') { event.preventDefault(); closeWeekPreview(true); }
    });
    document.addEventListener?.('focusin', event => {
      if (state.view === 'week' && !$('#week-preview').contains(event.target) && !$('#week-view-button').contains(event.target)) closeWeekPreview();
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        if (state.view === 'week') positionWeekPreview();
      });
    }
  }

  return {
    logFor,
    activeClassesOn,
    lessonsOn,
    statusFor,
    filteredLessons,
    renderWeekStrip,
    renderSchedule,
    renderClassFilters,
    renderWeekGrid,
    renderWeekPreview,
    closeWeekPreview,
    bindWeekPreviewEvents,
  };
}
