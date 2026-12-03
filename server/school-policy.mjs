// Server-side authorization and validation policy for School-Managed Mode.
// Adapted from Termbook's server/policy.mjs with Admin-configurable grading variables.
import { SUBJECT_NAMES, SPLIT_SUBJECTS, normalizePolicy, isNumericScore } from '../src/grading-rules.js';

export class HttpError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const subjectKey = name => String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
export const SUBJECT_MAP = Object.fromEntries(SUBJECT_NAMES.map(n => [subjectKey(n), n]));
export const SPLIT_SUBJECT_KEYS = new Set([...SPLIT_SUBJECTS].map(subjectKey));

export function requireThat(condition, message = 'You do not have permission for this action.', status = 403, code = null) {
  if (!condition) throw new HttpError(status, message, code);
}

export function identifier(value, label = 'identifier') {
  requireThat(typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(value), `Invalid ${label}.`, 400);
  return value;
}

export function textField(value, max = 150, required = true, label = 'text value') {
  const s = String(value ?? '').trim();
  requireThat((!required || s.length > 0) && s.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s), `Enter a valid ${label}.`, 400);
  return s;
}

export function passwordField(value, min = 6) {
  requireThat(typeof value === 'string' && value.length >= min && value.length <= 128, `Use a password of ${min}–128 characters.`, 400);
  return value;
}

export function usernameField(value) {
  const u = String(value ?? '').trim().toLowerCase();
  requireThat(/^[a-z0-9][a-z0-9._-]{2,39}$/.test(u), 'Username must be 3–40 lowercase letters, digits, dots, underscores, or hyphens.', 400);
  return u;
}

export function normalizeSchoolNumber(value) {
  const s = String(value ?? '').trim();
  return /^[0-9]{1,6}$/.test(s) ? String(Number(s)) : null;
}

export async function sha256Hex(input) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export async function schoolRegistryKey(city, number) {
  return sha256Hex(String(city || '').trim().normalize('NFKC').toLocaleLowerCase() + '|' + number);
}

export function academicYearField(value) {
  const s = String(value ?? '').trim();
  requireThat(/^20\d{2}-20\d{2}$/.test(s) && Number(s.slice(5)) === Number(s.slice(0, 4)) + 1, 'Use an academic year such as 2026-2027.', 400);
  return s;
}

export function activeMember(member) {
  requireThat(member?.status === 'active' && member.approved === true, 'Your school membership is pending or suspended.', 403);
}

export function requireHeadteacher(member) {
  activeMember(member);
  requireThat(member.role === 'headteacher', 'This action requires School Admin (Headteacher) access.', 403);
}

export const validTeachingGroup = (group, subject) =>
  group === null || ([1, 2, 'both'].includes(group) && SPLIT_SUBJECT_KEYS.has(subjectKey(subject)));

export const coversTeachingGroup = (scope, studentGroup) =>
  scope == null || scope === studentGroup || (scope === 'both' && [1, 2].includes(studentGroup));

export function authorizeScope(member, assignment, classId) {
  activeMember(member);
  if (member.role === 'headteacher') return;
  requireThat(
    member.role === 'teacher' && assignment?.active === true && assignment.classId === classId,
    'This class or group is not assigned to you.',
    403
  );
}

export function authorizePeriod(member, settings, term) {
  activeMember(member);
  const p = normalizePolicy(settings);
  requireThat(Number.isInteger(Number(term)) && Number(term) >= 1 && Number(term) <= p.termsCount, 'Invalid term.', 400);
  requireThat(
    member.role === 'headteacher' || Number(term) === Number(settings?.currentTerm ?? 1),
    'Only the School Admin can edit closed or past terms.',
    403
  );
}

export function validateAssessmentInput(data, settings) {
  const p = normalizePolicy(settings);
  const name = textField(data.name, 120, true, 'assessment name');
  const type = textField(data.type || 'СОР', 40, true, 'assessment type');
  if (p.mode === 'termbook') {
    requireThat(['СОР', 'СОЧ'].includes(type), 'School assessments must be СОР or СОЧ.', 400);
  }
  const term = Number(data.term ?? settings?.currentTerm ?? 1);
  requireThat(Number.isInteger(term) && term >= 1 && term <= p.termsCount, `Term must be between 1 and ${p.termsCount}.`, 400);
  const date = data.date ? textField(data.date, 10, false, 'date') : '';
  if (date) requireThat(/^\d{4}-\d{2}-\d{2}$/.test(date), 'Date must use YYYY-MM-DD.', 400);
  const rawParts = Array.isArray(data.parts) ? data.parts : [];
  requireThat(rawParts.length >= p.partsMin && rawParts.length <= p.partsMax, `Use ${p.partsMin}–${p.partsMax} assessment parts.`, 400);
  const seen = new Set();
  const parts = rawParts.map((pt, i) => {
    const id = identifier(pt.id || `part_${i + 1}`, 'part ID');
    requireThat(!seen.has(id), 'Duplicate part ID.', 400);
    seen.add(id);
    const max = Number(pt.max);
    requireThat(Number.isFinite(max) && max > 0 && max <= 200, 'Part maximum must be between 0 and 200.', 400);
    return {
      id,
      name: textField(pt.name || `Part ${i + 1}`, 80, true, 'part name'),
      skill: textField(pt.skill ?? '', 80, false, 'skill'),
      max,
    };
  });
  return { name, type, term, date, parts };
}

export function validateScoreArray(scores, parts) {
  requireThat(Array.isArray(scores) && scores.length <= parts.length, 'Invalid scores list.', 400);
  const out = {};
  scores.forEach((v, idx) => {
    if (v === null || v === '' || v === undefined) return;
    const num = Number(v);
    requireThat(isNumericScore(num, Number(parts[idx].max)), `Mark for ${parts[idx].name} must be between 0 and ${parts[idx].max}.`, 400);
    out[String(idx)] = num;
  });
  return out;
}
