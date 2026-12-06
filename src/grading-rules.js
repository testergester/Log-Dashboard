// Pure grading and PEDTECH calculation engine shared by client, server, and PDF exports.
// Follows Termbook's exact decimal arithmetic (missing marks never become zero).

export const SUBJECT_NAMES = Object.freeze([
  'English', 'Mathematics', 'Science', 'Biology', 'Chemistry', 'Physics',
  'History', 'Geography', 'Uzbek language', 'Uzbek literature', 'Russian language',
  'Literature', 'Computer science', 'Physical education', 'Art', 'Music',
  'Technology', 'ICT', 'Handcraft',
]);

export const SPLIT_SUBJECTS = new Set([
  'English', 'Uzbek', 'Uzbek language', 'ICT', 'Computer science',
  'Physical education', 'PE', 'Handcraft',
]);

export const STANDARD_SKILLS = Object.freeze([
  'Reading', 'Writing', 'Listening', 'Grammar', 'Vocabulary', 'Speaking',
]);

export const DEFAULT_GRADING_POLICY = Object.freeze({
  mode: 'termbook', // 'termbook' | 'flexible'
  termsCount: 4,
  foMax: 10,
  sorTotalMax: 50,
  sochTotalMax: 40,
  totalMax: 100,
  gradeCutoffs: Object.freeze({ 5: 86, 4: 66, 3: 30 }),
  partsMin: 3,
  partsMax: 5,
  allowTeacherAssessmentDefs: true,
});

export const DEFAULT_BELL_SCHEDULE = Object.freeze({
  dayStart: '08:00',
  afternoonStart: '13:00',
  periodMinutes: 45,
  breakMinutes: 5,
  periodsPerShift: 6,
});

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function clockToMin(t) {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
}

function minToClock(m) {
  const clamped = ((m % (24 * 60)) + 24 * 60) % (24 * 60);
  return String(Math.floor(clamped / 60)).padStart(2, '0') + ':' + String(clamped % 60).padStart(2, '0');
}

export function computeAfternoonStart({
  dayStart = DEFAULT_BELL_SCHEDULE.dayStart,
  periodMinutes = DEFAULT_BELL_SCHEDULE.periodMinutes,
  breakMinutes = DEFAULT_BELL_SCHEDULE.breakMinutes,
  periodsPerShift = DEFAULT_BELL_SCHEDULE.periodsPerShift,
} = {}) {
  const start = HHMM_RE.test(String(dayStart || '')) ? String(dayStart) : DEFAULT_BELL_SCHEDULE.dayStart;
  const pMin = Number.isInteger(Number(periodMinutes)) && Number(periodMinutes) >= 15 && Number(periodMinutes) <= 180
    ? Number(periodMinutes) : DEFAULT_BELL_SCHEDULE.periodMinutes;
  const bMin = Number.isInteger(Number(breakMinutes)) && Number(breakMinutes) >= 0 && Number(breakMinutes) <= 60
    ? Number(breakMinutes) : DEFAULT_BELL_SCHEDULE.breakMinutes;
  const count = Number.isInteger(Number(periodsPerShift)) && Number(periodsPerShift) >= 1 && Number(periodsPerShift) <= 10
    ? Number(periodsPerShift) : DEFAULT_BELL_SCHEDULE.periodsPerShift;
  return minToClock(clockToMin(start) + count * (pMin + bMin));
}

export function normalizeBellSchedule(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const dayStart = HHMM_RE.test(String(src.dayStart || '')) ? String(src.dayStart) : DEFAULT_BELL_SCHEDULE.dayStart;
  const periodMinutes = Number.isInteger(Number(src.periodMinutes)) && Number(src.periodMinutes) >= 15 && Number(src.periodMinutes) <= 180
    ? Number(src.periodMinutes) : DEFAULT_BELL_SCHEDULE.periodMinutes;
  const breakMinutes = Number.isInteger(Number(src.breakMinutes)) && Number(src.breakMinutes) >= 0 && Number(src.breakMinutes) <= 60
    ? Number(src.breakMinutes) : DEFAULT_BELL_SCHEDULE.breakMinutes;
  const periodsPerShift = Number.isInteger(Number(src.periodsPerShift)) && Number(src.periodsPerShift) >= 1 && Number(src.periodsPerShift) <= 10
    ? Number(src.periodsPerShift) : DEFAULT_BELL_SCHEDULE.periodsPerShift;
  const afternoonStart = HHMM_RE.test(String(src.afternoonStart || ''))
    ? String(src.afternoonStart)
    : computeAfternoonStart({ dayStart, periodMinutes, breakMinutes, periodsPerShift });
  return { dayStart, afternoonStart, periodMinutes, breakMinutes, periodsPerShift };
}

export function buildBellPeriods(schedule = DEFAULT_BELL_SCHEDULE) {
  const s = normalizeBellSchedule(schedule);
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const toClock = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const stride = s.periodMinutes + s.breakMinutes;
  const buildShift = (startStr, shift) => {
    const base = toMin(startStr);
    const out = [];
    for (let i = 0; i < s.periodsPerShift; i++) {
      const startM = base + i * stride;
      const endM = startM + s.periodMinutes;
      if (endM >= 24 * 60) break;
      out.push({ number: i + 1, shift, start: toClock(startM), end: toClock(endM) });
    }
    return out;
  };
  return {
    schedule: s,
    morning: buildShift(s.dayStart, 'morning'),
    afternoon: buildShift(s.afternoonStart, 'afternoon'),
  };
}

export function isNumericScore(value, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

export function normalizePolicy(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const mode = src.mode === 'flexible' ? 'flexible' : 'termbook';
  const termsCount = Number.isInteger(Number(src.termsCount)) && Number(src.termsCount) >= 1 && Number(src.termsCount) <= 6
    ? Number(src.termsCount) : DEFAULT_GRADING_POLICY.termsCount;
  const foMax = Number.isFinite(Number(src.foMax)) && Number(src.foMax) >= 0 && Number(src.foMax) <= 100
    ? Number(src.foMax) : DEFAULT_GRADING_POLICY.foMax;
  const sorTotalMax = Number.isFinite(Number(src.sorTotalMax)) && Number(src.sorTotalMax) > 0 && Number(src.sorTotalMax) <= 200
    ? Number(src.sorTotalMax) : DEFAULT_GRADING_POLICY.sorTotalMax;
  const sochTotalMax = Number.isFinite(Number(src.sochTotalMax)) && Number(src.sochTotalMax) > 0 && Number(src.sochTotalMax) <= 200
    ? Number(src.sochTotalMax) : DEFAULT_GRADING_POLICY.sochTotalMax;
  const partsMin = Number.isInteger(Number(src.partsMin)) && Number(src.partsMin) >= 1 && Number(src.partsMin) <= 5
    ? Number(src.partsMin) : DEFAULT_GRADING_POLICY.partsMin;
  const partsMax = Number.isInteger(Number(src.partsMax)) && Number(src.partsMax) >= partsMin && Number(src.partsMax) <= 10
    ? Number(src.partsMax) : Math.max(partsMin, DEFAULT_GRADING_POLICY.partsMax);
  const rawCutoffs = src.gradeCutoffs && typeof src.gradeCutoffs === 'object' ? src.gradeCutoffs : {};
  const c5 = Number(rawCutoffs[5] ?? rawCutoffs['5'] ?? DEFAULT_GRADING_POLICY.gradeCutoffs[5]);
  const c4 = Number(rawCutoffs[4] ?? rawCutoffs['4'] ?? DEFAULT_GRADING_POLICY.gradeCutoffs[4]);
  const c3 = Number(rawCutoffs[3] ?? rawCutoffs['3'] ?? DEFAULT_GRADING_POLICY.gradeCutoffs[3]);
  const validCutoffs = Number.isFinite(c5) && Number.isFinite(c4) && Number.isFinite(c3) && c5 > c4 && c4 > c3 && c3 > 0;
  const gradeCutoffs = validCutoffs
    ? { 5: c5, 4: c4, 3: c3 }
    : { ...DEFAULT_GRADING_POLICY.gradeCutoffs };
  const totalMax = mode === 'termbook' ? decimalSum([foMax, sorTotalMax, sochTotalMax]).raw : 100;
  return {
    mode,
    termsCount,
    foMax,
    sorTotalMax,
    sochTotalMax,
    totalMax,
    gradeCutoffs,
    partsMin,
    partsMax,
    allowTeacherAssessmentDefs: src.allowTeacherAssessmentDefs !== false,
  };
}

/**
 * Exact decimal sum using BigInt scaling to avoid floating-point drift across grade boundaries.
 * Floor-rounds the final sum once (e.g., 85.9 -> rounded: 85).
 */
export function decimalSum(values) {
  if (!values.length) return { raw: 0, rounded: 0 };
  const terms = values.map(value => {
    const str = String(value).trim().toLowerCase();
    const neg = str.startsWith('-');
    const clean = neg ? str.slice(1) : str;
    const [mantissa, exponent = '0'] = clean.split('e');
    const [whole, fraction = ''] = mantissa.split('.');
    const rawDigits = BigInt((whole || '0') + fraction);
    return {
      digits: neg ? -rawDigits : rawDigits,
      scale: fraction.length - Number(exponent),
    };
  });
  const scale = Math.max(0, ...terms.map(t => t.scale));
  const digits = terms.reduce((sum, t) => {
    const shift = scale - t.scale;
    return sum + (shift >= 0 ? t.digits * (10n ** BigInt(shift)) : t.digits / (10n ** BigInt(-shift)));
  }, 0n);
  const divisor = 10n ** BigInt(scale);
  const raw = Number(digits) / (10 ** scale);
  const rounded = Number(digits / divisor);
  return { raw, rounded };
}

export function gradeForScore(score, policy = DEFAULT_GRADING_POLICY) {
  const p = normalizePolicy(policy);
  if (score >= p.gradeCutoffs[5]) return 5;
  if (score >= p.gradeCutoffs[4]) return 4;
  if (score >= p.gradeCutoffs[3]) return 3;
  return 2;
}

export function assessmentMax(assessment) {
  const parts = Array.isArray(assessment?.parts) ? assessment.parts : [];
  return decimalSum(parts.map(p => Number(p.max) || 0)).raw;
}

export function assessmentResult(assessment, studentId) {
  const parts = Array.isArray(assessment?.parts) ? assessment.parts : [];
  const marks = assessment?.marks?.[studentId] || [];
  const max = assessmentMax(assessment);
  const complete = parts.length > 0 && parts.every((p, i) => isNumericScore(marks[i], Number(p.max)));
  const total = complete
    ? decimalSum(parts.map((_, i) => marks[i])).raw
    : decimalSum(parts.map((p, i) => (isNumericScore(marks[i], Number(p.max)) ? marks[i] : 0))).raw;
  return {
    complete,
    total,
    max,
    percentage: complete && max > 0 ? (total / max) * 100 : null,
  };
}

/**
 * Calculates a student's quarter total and grade (2-5) under either Termbook strict rules
 * (ФО + СОР + СОЧ = totalMax) or Independent Flexible mode.
 */
export function quarterCalculation({ assessments = [], formative = {}, term, studentId, policy = DEFAULT_GRADING_POLICY }) {
  const p = normalizePolicy(policy);
  const list = (assessments || []).filter(a => Number(a.term) === Number(term) && a.active !== false);

  if (p.mode === 'flexible') {
    if (!list.length) {
      return { complete: false, reason: 'No assessments configured for this term.' };
    }
    const fo = formative?.[studentId];
    const useFo = p.foMax > 0 && isNumericScore(fo, p.foMax);
    let earned = 0;
    let possible = 0;
    for (const a of list) {
      const res = assessmentResult(a, studentId);
      if (!res.complete) return { complete: false, reason: 'Assessment marks are incomplete.' };
      earned = decimalSum([earned, res.total]).raw;
      possible = decimalSum([possible, res.max]).raw;
    }
    if (useFo) {
      earned = decimalSum([earned, fo]).raw;
      possible = decimalSum([possible, p.foMax]).raw;
    }
    if (possible <= 0) return { complete: false, reason: 'Assessment maxima must be positive.' };
    const pct = (earned / possible) * 100;
    const rounded = Math.floor(pct + 1e-12);
    return { complete: true, raw: Number(pct.toFixed(2)), rounded, totalMax: 100, grade: gradeForScore(rounded, p) };
  }

  // Official Termbook strict mode (default: ФО 10 + СОР 50 + СОЧ 40 = 100)
  const cor = list.filter(a => a.type === 'СОР');
  const coch = list.filter(a => a.type === 'СОЧ');
  const sumMax = items => decimalSum(items.flatMap(a => (a.parts || []).map(pt => Number(pt.max) || 0))).raw;
  const corMax = sumMax(cor);
  const cochMax = sumMax(coch);

  if (corMax !== p.sorTotalMax || cochMax !== p.sochTotalMax || list.some(a => !['СОР', 'СОЧ'].includes(a.type))) {
    return {
      complete: false,
      reason: `Quarter needs СОР maximums totalling ${p.sorTotalMax} and СОЧ maximums totalling ${p.sochTotalMax}.`,
    };
  }

  const fo = formative?.[studentId];
  if (p.foMax > 0 && !isNumericScore(fo, p.foMax)) {
    return { complete: false, reason: 'ФО mark is missing.' };
  }

  const scores = [];
  for (const a of list) {
    const parts = a.parts || [];
    for (let i = 0; i < parts.length; i++) {
      const value = a.marks?.[studentId]?.[i];
      if (!isNumericScore(value, Number(parts[i].max))) {
        return { complete: false, reason: 'Assessment marks are incomplete.' };
      }
      scores.push(value);
    }
  }

  const allValues = p.foMax > 0 ? [fo, ...scores] : scores;
  const { raw, rounded } = decimalSum(allValues);
  const normalizedForGrade = p.totalMax === 100 ? rounded : Math.floor((raw / p.totalMax) * 100 + 1e-12);
  return {
    complete: true,
    raw,
    rounded,
    totalMax: p.totalMax,
    grade: gradeForScore(normalizedForGrade, p),
  };
}

export function quarterSummary(results = []) {
  const completed = results.filter(r => r && r.complete);
  const counts = { 2: 0, 3: 0, 4: 0, 5: 0 };
  const n = completed.length;
  completed.forEach(r => { if (counts[r.grade] !== undefined) counts[r.grade]++; });
  return {
    assessed: n,
    pending: results.length - n,
    counts,
    quality: n ? ((counts[4] + counts[5]) / n) * 100 : null,
    pass: n ? ((counts[3] + counts[4] + counts[5]) / n) * 100 : null,
    average: n ? completed.reduce((s, r) => s + r.grade, 0) / n : null,
  };
}

/**
 * PEDTECH: Aggregates completed part scores by skill tag across assessments.
 * When studentId is provided, returns that student's skill mastery; otherwise class-wide.
 */
export function skillBreakdown(assessments = [], studentId = null) {
  const map = new Map();
  for (const a of assessments) {
    if (a.active === false) continue;
    const parts = a.parts || [];
    const studentIds = studentId ? [studentId] : Object.keys(a.marks || {});
    for (const sid of studentIds) {
      const marks = a.marks?.[sid];
      if (!Array.isArray(marks)) continue;
      parts.forEach((part, idx) => {
        const skill = String(part.skill || part.name || '').trim();
        const max = Number(part.max);
        const val = marks[idx];
        if (!skill || !isNumericScore(val, max) || max <= 0) return;
        const entry = map.get(skill) || { skill, earned: 0, max: 0, count: 0 };
        entry.earned = decimalSum([entry.earned, val]).raw;
        entry.max = decimalSum([entry.max, max]).raw;
        entry.count += 1;
        map.set(skill, entry);
      });
    }
  }
  return [...map.values()]
    .map(e => ({ ...e, percentage: e.max > 0 ? (e.earned / e.max) * 100 : null }))
    .sort((a, b) => (a.percentage ?? 101) - (b.percentage ?? 101) || a.skill.localeCompare(b.skill));
}

/**
 * PEDTECH: Evidence-backed ФО (0..foMax) advisor derived from DashFirebase daily records.
 * Transparent and non-binding — teacher always confirms or overrides the final ФО mark.
 */
export function foAdvisor({ attendanceRate = null, positiveCount = 0, negativeCount = 0, expectedCount = 0, foMax = 10 }) {
  if (!expectedCount || attendanceRate === null || foMax <= 0) {
    return { suggested: null, summary: 'No daily records yet' };
  }
  // Baseline from attendance (up to 70% of foMax) + engagement ratio (up to 30% of foMax)
  const attComponent = Math.min(1, Math.max(0, attendanceRate / 100)) * 0.7;
  const netEngagement = (positiveCount - negativeCount) / Math.max(1, expectedCount);
  // Neutral engagement (0) maps to 0.18; strong positive (+0.5+) reaches 0.30; negative drops toward 0
  const engComponent = Math.min(0.3, Math.max(0, 0.18 + netEngagement * 0.24));
  const raw = Math.min(foMax, Math.max(0, (attComponent + engComponent) * foMax));
  const suggested = Math.round(raw * 2) / 2; // round to nearest 0.5
  return {
    suggested,
    summary: `${Math.round(attendanceRate)}% att · +${positiveCount}/−${negativeCount} → ~${suggested}/${foMax}`,
  };
}

/**
 * PEDTECH: Flags students who are within `window` points of a grade boundary.
 */
export function boundaryProximity(roundedScore, policy = DEFAULT_GRADING_POLICY, window = 4) {
  if (typeof roundedScore !== 'number' || !Number.isFinite(roundedScore)) return null;
  const p = normalizePolicy(policy);
  for (const [grade, cutoff] of [[5, p.gradeCutoffs[5]], [4, p.gradeCutoffs[4]], [3, p.gradeCutoffs[3]]]) {
    const gap = cutoff - roundedScore;
    if (gap > 0 && gap <= window) {
      return { nextGrade: grade, cutoff, gap, label: `${gap} pt${gap === 1 ? '' : 's'} to Grade ${grade}` };
    }
  }
  return null;
}
