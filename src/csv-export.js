// Pure RFC-4180 CSV builders with Excel formula-injection protection and UTF-8 BOM support.

const FORMULA_START = /^[=@\t\r]/;
const NON_NUMERIC_SIGN = /^[+-](?!\d+(?:\.\d+)?$)/;

/**
 * Escapes one CSV cell per RFC-4180 and neutralizes spreadsheet formula injection
 * while keeping signed numbers (e.g. "-2", "+3") numeric.
 */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (FORMULA_START.test(text) || NON_NUMERIC_SIGN.test(text)) {
    text = "'" + text;
  }
  if (/[",\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

export function buildAnalysisSummaryCsv({ students = [], classById = new Map(), term = 1 } = {}) {
  const headers = [
    'Student',
    'Group',
    'Archived',
    'Status',
    'Attended',
    'Expected',
    'Present',
    'Late',
    'Absent',
    'Excused',
    'Attendance %',
    'Participation Points',
    `Term ${term} Total`,
    `Term ${term} Grade`,
  ];
  const rows = students.map((s) => {
    const classId = s.primaryClassId || s.records?.[0]?.classId || '';
    const groupName = classById instanceof Map ? (classById.get(classId)?.name || classId) : (classById?.[classId]?.name || classId);
    return [
      s.name || '',
      groupName,
      s.archived ? 'Yes' : 'No',
      s.sig?.label || '',
      s.attended ?? 0,
      s.expected ?? 0,
      s.present ?? 0,
      s.late ?? 0,
      s.absent ?? 0,
      s.excused ?? 0,
      s.attendance != null ? Math.round(s.attendance) : '',
      s.points ?? 0,
      s.quarter?.complete ? s.quarter.rounded : '',
      s.quarter?.complete ? s.quarter.grade : '',
    ];
  });
  return toCsv(headers, rows);
}

export function buildAnalysisRecordsCsv({ records = [], classById = new Map(), studentById = new Map() } = {}) {
  const headers = [
    'Date',
    'Session',
    'Group',
    'Subject',
    'Student',
    'Attendance',
    'Participation',
    'Note',
  ];
  const getClass = (id) => (classById instanceof Map ? classById.get(id) : classById?.[id]);
  const getStudent = (id) => (studentById instanceof Map ? studentById.get(id) : studentById?.[id]);
  const sorted = [...records].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || '')) ||
    String(a.sessionKey || '').localeCompare(String(b.sessionKey || '')) ||
    String(a.studentName || '').localeCompare(String(b.studentName || '')),
  );
  const rows = sorted.map((r) => {
    const cls = getClass(r.classId);
    const stu = getStudent(r.studentId);
    return [
      r.date || '',
      r.sessionKey || '1',
      cls?.name || r.classId || '',
      cls?.subject || '',
      stu?.name || r.studentName || r.studentId || '',
      r.attendance || '',
      r.participation ?? 0,
      r.note || '',
    ];
  });
  return toCsv(headers, rows);
}

export function buildAuditLogCsv(events = []) {
  const headers = [
    'Time (ISO)',
    'Actor',
    'Role',
    'Action',
    'Entity',
    'Target',
    'Summary',
    'Details',
  ];
  const rows = events.map((e) => [
    e.createdAt ? new Date(e.createdAt).toISOString() : (e.time || ''),
    e.actorName || e.actorUid || '',
    e.actorRole || 'teacher',
    e.action || '',
    e.entity || '',
    e.targetId || e.path || '',
    e.summary || '',
    e.diff || (e.before || e.after ? JSON.stringify({ before: e.before ?? null, after: e.after ?? null }) : ''),
  ]);
  return toCsv(headers, rows);
}

export function downloadCsv(csvText, filename) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'export.csv';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
