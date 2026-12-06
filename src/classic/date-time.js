// Pure date, time, and label helpers for the Classic teaching dashboard.

export const TZ = 'Asia/Tashkent';
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const STANDARD_LESSON_TYPES = ['Lesson', 'Quiz', 'Exam', 'СОР', 'СОЧ'];
export const STANDARD_LESSON_STATUSES = ['Done', 'Skipped', 'Late', 'Cancelled'];
export const ATTENDANCE_OPTIONS = [['present', 'Present'], ['absent', 'Absent'], ['late', 'Late'], ['excused', 'Excused']];
export const LESSON_DETAIL_FIELDS = ['unit', 'lessonTitle', 'nextClassNotes'];
export const ACTIVITY_LABELS = { regular: '', eca: 'ECA', master_class: 'Master class', fakultativ: 'Fakultativ' };

export const attends = status => status === 'present' || status === 'late';
export const attendanceLabel = status => ATTENDANCE_OPTIONS.find(([value]) => value === status)?.[1] || status;

export function todayInTashkent() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const byType = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

export function dateAtUTC(date) {
  return new Date(`${date}T12:00:00Z`);
}

export function addDays(date, count) {
  const next = dateAtUTC(date);
  next.setUTCDate(next.getUTCDate() + count);
  return next.toISOString().slice(0, 10);
}

export function weekday(date) {
  const day = dateAtUTC(date).getUTCDay();
  return day === 0 ? 7 : day;
}

export function mondayOf(date) {
  return addDays(date, 1 - weekday(date));
}

export function formatDate(date, options) {
  return new Intl.DateTimeFormat('en', { timeZone: 'UTC', ...options }).format(dateAtUTC(date));
}

export function timeNowInTashkent() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  return Number(parts.find(part => part.type === 'hour').value) * 60 +
    Number(parts.find(part => part.type === 'minute').value);
}

export function minutes(time) {
  const [hour, minute] = String(time || '00:00').split(':').map(Number);
  return hour * 60 + minute;
}

export function canonicalTime(value) {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!match) return String(value || '').trim();
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = String(match[3] || '').toUpperCase();
  if (minute > 59 || (!meridiem && hour > 23) || (meridiem && (hour < 1 || hour > 12))) return String(value || '').trim();
  if (meridiem) hour = hour % 12 + (meridiem === 'PM' ? 12 : 0);
  return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

export function savedTime(value) {
  return typeof value === 'number'
    ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }).format(value)
    : value || '';
}

export function activityBadge(type) {
  const label = ACTIVITY_LABELS[type];
  if (!label) return null;
  const span = document.createElement('span');
  span.className = `activity-badge is-${type}`;
  span.textContent = label;
  return span;
}

export function markScore(item) {
  if (item.attendance === 'absent') return -1;
  if (item.attendance === 'excused') return 0;
  return Number(item.participation) || 0;
}

export function markReason(item) {
  if (item.attendance === 'absent') return 'Absent −1';
  if (item.attendance === 'excused') return 'Excused 0';
  if (Number(item.participation) === 1) return attendanceLabel(item.attendance) + ' · Participation +1';
  if (Number(item.participation) === -1) return attendanceLabel(item.attendance) + ' · Noise −1';
  return attendanceLabel(item.attendance) + ' 0';
}

export function pointLabel(value) {
  return value + (Math.abs(value) === 1 ? ' point' : ' points');
}
