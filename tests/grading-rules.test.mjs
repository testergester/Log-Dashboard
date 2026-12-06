import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GRADING_POLICY, DEFAULT_BELL_SCHEDULE, computeAfternoonStart, buildBellPeriods,
  decimalSum, assessmentResult, quarterCalculation,
  quarterSummary, skillBreakdown, foAdvisor, boundaryProximity,
} from '../src/grading-rules.js';
import { RowSave } from '../src/row-saves.js';
import { mutation, viewData } from '../src/data-model.js';

test('decimalSum avoids floating-point drift and floors once at boundaries', () => {
  assert.deepEqual(decimalSum([8, 43.5, 34.4]), { raw: 85.9, rounded: 85 });
  assert.deepEqual(decimalSum([0.1, 0.2]), { raw: 0.3, rounded: 0 });
  assert.deepEqual(decimalSum([10, 50, 40]), { raw: 100, rounded: 100 });
});

test('Termbook strict quarter calculation enforces ФО + СОР(50) + СОЧ(40) = 100 and never turns blanks to 0', () => {
  const assessments = [
    {
      id: 'a1', type: 'СОР', term: 1, active: true,
      parts: [{ id: 'p1', name: 'P1', skill: 'Reading', max: 20 }, { id: 'p2', name: 'P2', skill: 'Writing', max: 15 }, { id: 'p3', name: 'P3', skill: 'Speaking', max: 15 }],
      marks: { s1: [18, 13.5, 12], s2: [20, null, 15], s3: [0, 0, 0] },
    },
    {
      id: 'a2', type: 'СОЧ', term: 1, active: true,
      parts: [{ id: 'p1', name: 'P1', skill: 'Reading', max: 15 }, { id: 'p2', name: 'P2', skill: 'Grammar', max: 15 }, { id: 'p3', name: 'P3', skill: 'Listening', max: 10 }],
      marks: { s1: [14, 12.4, 8], s2: [15, 15, 10], s3: [0, 0, 0] },
    },
  ];
  const formative = { s1: 8, s2: 9, s3: 0 };

  // s1: 8 + 43.5 + 34.4 = 85.9 -> floored to 85 -> Grade 4
  const r1 = quarterCalculation({ assessments, formative, term: 1, studentId: 's1' });
  assert.equal(r1.complete, true);
  assert.equal(r1.raw, 85.9);
  assert.equal(r1.rounded, 85);
  assert.equal(r1.grade, 4);

  // s2: missing mark stays pending
  const r2 = quarterCalculation({ assessments, formative, term: 1, studentId: 's2' });
  assert.equal(r2.complete, false);
  assert.match(r2.reason, /incomplete/i);

  // s3: explicit zeroes count -> Grade 2
  const r3 = quarterCalculation({ assessments, formative, term: 1, studentId: 's3' });
  assert.equal(r3.complete, true);
  assert.equal(r3.rounded, 0);
  assert.equal(r3.grade, 2);

  // Summary metrics
  const sum = quarterSummary([r1, r2, r3]);
  assert.equal(sum.assessed, 2);
  assert.equal(sum.pending, 1);
  assert.equal(sum.quality, 50);
  assert.equal(sum.pass, 50);
  assert.equal(sum.average, 3);
});

test('custom policy variables and flexible mode work for Admin and Independent Teacher overrides', () => {
  const customPolicy = { ...DEFAULT_GRADING_POLICY, foMax: 20, sorTotalMax: 40, sochTotalMax: 40, gradeCutoffs: { 5: 90, 4: 70, 3: 40 } };
  const assessments = [
    { id: 's', type: 'СОР', term: 1, parts: [{ max: 20 }, { max: 10 }, { max: 10 }], marks: { st: [18, 9, 9] } },
    { id: 'c', type: 'СОЧ', term: 1, parts: [{ max: 20 }, { max: 10 }, { max: 10 }], marks: { st: [18, 9, 9] } },
  ];
  const r = quarterCalculation({ assessments, formative: { st: 18 }, term: 1, studentId: 'st', policy: customPolicy });
  assert.equal(r.complete, true);
  assert.equal(r.rounded, 90);
  assert.equal(r.grade, 5);

  const flex = quarterCalculation({
    assessments: [{ id: 'q1', type: 'Quiz', term: 1, parts: [{ max: 25 }], marks: { st: [20] } }],
    formative: {},
    term: 1,
    studentId: 'st',
    policy: { mode: 'flexible', foMax: 0 },
  });
  assert.equal(flex.complete, true);
  assert.equal(flex.rounded, 80);
  assert.equal(flex.grade, 4);
});

test('PEDTECH helpers compute skillBreakdown, foAdvisor, and boundaryProximity', () => {
  const skills = skillBreakdown([
    { parts: [{ name: 'P1', skill: 'Reading', max: 10 }, { name: 'P2', skill: 'Speaking', max: 10 }], marks: { s1: [9, 5] } },
  ]);
  assert.equal(skills[0].skill, 'Speaking');
  assert.equal(skills[0].percentage, 50);
  assert.equal(skills[1].skill, 'Reading');
  assert.equal(skills[1].percentage, 90);

  const adv = foAdvisor({ attendanceRate: 90, positiveCount: 4, negativeCount: 0, expectedCount: 10, foMax: 10 });
  assert.ok(adv.suggested >= 8 && adv.suggested <= 10);

  const b = boundaryProximity(84);
  assert.equal(b.nextGrade, 5);
  assert.equal(b.gap, 2);
});

test('RowSave queues concurrent edits and tracks revision cleanly', async () => {
  const calls = [];
  let rev = 1;
  const rs = new RowSave({
    scores: [5, 5],
    revision: rev,
    notify: () => {},
    save: async scores => { calls.push(scores); rev += 1; return { revision: rev }; },
  });
  rs.edit([6, 5], true);
  assert.equal(rs.dirty, true);
  await rs.flush();
  assert.equal(rs.dirty, false);
  assert.equal(rs.revision, 2);
  assert.deepEqual(calls, [[6, 5]]);
});

test('Independent Teacher data-model mutations handle grading settings, assessments, marks, and ФО', () => {
  let n = 0;
  const ctx = { uuid: () => `id-${++n}`, today: '2026-10-15', timestamp: 1234 };
  const db = {};
  const apply = (action, fields) => {
    const out = mutation(db, action, fields, ctx);
    for (const [p, v] of Object.entries(out.changes)) {
      const [s, id] = p.split('/');
      db[s] ??= {};
      if (v === null) delete db[s][id]; else db[s][id] = v;
    }
    return out.result;
  };

  apply('saveClass', { class: { requestedId: '5D', name: '5 D', subject: 'English', weekday: 1, start: '08:00', end: '08:45', room: '101' } });
  const { student } = apply('saveStudent', { student: { name: 'Ali', classId: '5D' } });
  apply('saveGradingSettings', { settings: { mode: 'termbook', currentTerm: 1, academicYear: '2026-2027', foMax: 10, sorTotalMax: 50, sochTotalMax: 40 } });
  const a = apply('saveAssessment', {
    assessment: {
      classId: '5D', term: 1, type: 'СОР', name: 'СОР 1', date: '2026-10-15',
      parts: [{ name: 'P1', skill: 'Reading', max: 20 }, { name: 'P2', skill: 'Writing', max: 15 }, { name: 'P3', skill: 'Speaking', max: 15 }],
    },
  });
  apply('saveAssessmentRow', { assessmentId: a.id, studentId: student.id, scores: [18.5, 14, 13], expectedRevision: 1 });
  apply('saveFormativeMark', { classId: '5D', term: 1, academicYear: '2026-2027', studentId: student.id, score: 9 });

  const view = viewData(db);
  assert.equal(view.assessments.length, 1);
  assert.deepEqual(view.assessments[0].marks[student.id], [18.5, 14, 13]);
  assert.equal(view.termFormative[0].scores[student.id], 9);
  assert.equal(assessmentResult(view.assessments[0], student.id).total, 45.5);

  apply('archiveAssessment', { assessmentId: a.id, reason: 'Moved to term 2' });
  assert.equal(viewData(db).assessments.length, 0);
  apply('restoreAssessment', { assessmentId: a.id });
  assert.equal(viewData(db).assessments.length, 1);
});

test('default bell schedule starts afternoon shift immediately after morning shift with no extra break', () => {
  assert.equal(DEFAULT_BELL_SCHEDULE.afternoonStart, '13:00');
  const def = buildBellPeriods();
  assert.equal(def.morning[5].start, '12:10');
  assert.equal(def.morning[5].end, '12:55');
  assert.equal(def.afternoon[0].start, '13:00');

  const noBreak = buildBellPeriods({ dayStart: '08:00', periodMinutes: 45, breakMinutes: 0, periodsPerShift: 6 });
  assert.equal(noBreak.morning[5].end, '12:30');
  assert.equal(noBreak.afternoon[0].start, '12:30');

  assert.equal(computeAfternoonStart({ dayStart: '08:30', periodMinutes: 40, breakMinutes: 10, periodsPerShift: 6 }), '13:30');

  const custom = buildBellPeriods({ dayStart: '08:00', afternoonStart: '13:30', periodMinutes: 45, breakMinutes: 5, periodsPerShift: 6 });
  assert.equal(custom.afternoon[0].start, '13:30');
});
