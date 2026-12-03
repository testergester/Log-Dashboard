import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { TeachingAnalysis } from '../src/analysis-model.js';
import { createTermbookPdf } from '../src/pdf-export.js';
import { parseJournalXls } from '../src/journal-import.js';
import { quarterCalculation, quarterSummary } from '../src/grading-rules.js';

test('TeachingAnalysis computes 2x2 Attendance x Mastery matrix, skill heatmap, and quarter summary', () => {
  const data = {
    students: [
      { id: 's1', name: 'Ali (Attendance Barrier)', officialGroupId: '5D' },
      { id: 's2', name: 'Bek (Skill Gap)', officialGroupId: '5D' },
      { id: 's3', name: 'Camila (Quality)', officialGroupId: '5D' },
      { id: 's4', name: 'Diyor (Boundary Watch)', officialGroupId: '5D' },
    ],
    enrollments: [
      { classId: '5D', studentId: 's1', joinedOn: '2026-09-01', leftOn: '', active: true },
      { classId: '5D', studentId: 's2', joinedOn: '2026-09-01', leftOn: '', active: true },
      { classId: '5D', studentId: 's3', joinedOn: '2026-09-01', leftOn: '', active: true },
      { classId: '5D', studentId: 's4', joinedOn: '2026-09-01', leftOn: '', active: true },
    ],
    studentRecords: [
      // s1: 0% attendance (2 absent)
      { classId: '5D', date: '2026-10-01', studentId: 's1', attendance: 'absent', participation: 0, note: '' },
      { classId: '5D', date: '2026-10-02', studentId: 's1', attendance: 'absent', participation: 0, note: '' },
      // s2, s3, s4: 100% attendance
      { classId: '5D', date: '2026-10-01', studentId: 's2', attendance: 'present', participation: 1, note: '' },
      { classId: '5D', date: '2026-10-01', studentId: 's3', attendance: 'present', participation: 1, note: '' },
      { classId: '5D', date: '2026-10-01', studentId: 's4', attendance: 'present', participation: 0, note: '' },
    ],
    gradingSettings: { mode: 'termbook', currentTerm: 1, foMax: 10, sorTotalMax: 50, sochTotalMax: 40 },
    assessments: [
      {
        id: 'a1', classId: '5D', term: 1, type: 'СОР', name: 'СОР 1', active: true,
        parts: [{ name: 'P1', skill: 'Reading', max: 25 }, { name: 'P2', skill: 'Speaking', max: 15 }, { name: 'P3', skill: 'Grammar', max: 10 }],
        marks: {
          s1: [10, 5, 5],   // total 20
          s2: [18, 5, 6],   // Speaking 5/15 = 33% (<60% skill gap)
          s3: [24, 14, 9],  // total 47
          s4: [21, 13, 8],  // total 42
        },
      },
      {
        id: 'a2', classId: '5D', term: 1, type: 'СОЧ', name: 'СОЧ 1', active: true,
        parts: [{ name: 'P1', skill: 'Reading', max: 20 }, { name: 'P2', skill: 'Speaking', max: 10 }, { name: 'P3', skill: 'Grammar', max: 10 }],
        marks: {
          s1: [10, 5, 5],   // +20 + 5 FO = 45 -> Grade 3
          s2: [15, 4, 6],   // +25 + 6 FO = 60 -> Grade 3
          s3: [19, 9, 9],   // +37 + 9 FO = 93 -> Grade 5
          s4: [17, 9, 8],   // +34 + 8 FO = 84 -> Grade 4 (2 pts to Grade 5!)
        },
      },
    ],
    termFormative: [{ classId: '5D', term: 1, scores: { s1: 5, s2: 6, s3: 9, s4: 8 } }],
    checklists: [],
    logs: [],
  };

  const out = TeachingAnalysis.build(data, { groups: ['5D'], term: 1 });
  assert.equal(out.quarterSummary.assessed, 4);
  assert.equal(out.quadrants.attendanceBarrier, 1);
  assert.equal(out.quadrants.skillGap, 1);
  assert.equal(out.quadrants.boundaryWatch, 1);
  assert.equal(out.quadrants.quality, 1);
  assert.equal(out.skills[0].skill, 'Speaking'); // weakest skill sorted first

  const byId = Object.fromEntries(out.students.map(s => [s.id, TeachingAnalysis.signal(s)]));
  assert.equal(byId.s1.code, 'attendance-barrier');
  assert.equal(byId.s2.code, 'skill-gap');
  assert.equal(byId.s3.code, 'quality');
  assert.equal(byId.s4.code, 'boundary-watch');
});

test('createTermbookPdf builds valid A4 PDFs with bundled pdf-lib, fontkit, and LiberationSans', async () => {
  if (!globalThis.PDFLib) vm.runInThisContext(await readFile(new URL('../public/vendor/pdf-lib.min.js', import.meta.url), 'utf8'));
  if (!globalThis.fontkit) vm.runInThisContext(await readFile(new URL('../public/vendor/fontkit.umd.min.js', import.meta.url), 'utf8'));
  const assets = {
    library: globalThis.PDFLib,
    fontkit: globalThis.fontkit,
    regular: new Uint8Array(await readFile(new URL('../public/fonts/LiberationSans-Regular.ttf', import.meta.url))),
    bold: new Uint8Array(await readFile(new URL('../public/fonts/LiberationSans-Bold.ttf', import.meta.url))),
  };

  const students = [{ id: 's1', name: 'Али Каримов' }, { id: 's2', name: 'Malika Rustamova' }];
  const assessments = [
    { id: 'a1', name: 'СОР 1', type: 'СОР', term: 1, date: '2026-10-15', parts: [{ name: 'P1', skill: 'Reading', max: 20 }, { name: 'P2', skill: 'Writing', max: 15 }, { name: 'P3', skill: 'Speaking', max: 15 }], marks: { s1: [18, 14, 13], s2: [16, 12, 11] } },
    { id: 'a2', name: 'СОЧ 1', type: 'СОЧ', term: 1, date: '2026-10-28', parts: [{ name: 'P1', skill: 'Reading', max: 20 }, { name: 'P2', skill: 'Grammar', max: 10 }, { name: 'P3', skill: 'Listening', max: 10 }], marks: { s1: [18, 9, 9], s2: [15, 8, 7] } },
  ];
  const formative = { s1: 9, s2: 8 };
  const qResults = Object.fromEntries(students.map(s => [s.id, quarterCalculation({ assessments, formative, term: 1, studentId: s.id })]));

  // Whole-class Admin Quarter Report PDF with multiple responsible teachers
  const reportBytes = await createTermbookPdf({
    report: true,
    className: '5 D',
    scopeLabel: 'Whole class',
    term: 1,
    settings: { school: 'School #42', subject: 'English', year: '2026-2027', foMax: 10, totalMax: 100 },
    teachers: ['Teacher One (Group 1)', 'Teacher Two (Group 2)'],
    students,
    assessments,
    formative,
    quarterResults: qResults,
    summary: quarterSummary(Object.values(qResults)),
  }, assets);
  assert.equal(new TextDecoder().decode(reportBytes.slice(0, 5)), '%PDF-');
  assert.ok(reportBytes.length > 2000);

  // Scoped Single-Teacher Assessment PDF
  const assessBytes = await createTermbookPdf({
    report: false,
    className: '5 D',
    scopeLabel: 'Group 1',
    term: 1,
    settings: { school: 'School #42', subject: 'English', year: '2026-2027', teacher: 'Teacher One' },
    teachers: ['Teacher One'],
    students: [students[0]],
    assessments: [assessments[0]],
  }, assets);
  assert.equal(new TextDecoder().decode(assessBytes.slice(0, 5)), '%PDF-');
  assert.ok(assessBytes.length > 2000);
});

test('parseJournalXls rejects invalid files and parses Журнал предмета headers and numbered students', () => {
  assert.throws(() => parseJournalXls(new Uint8Array([1, 2, 3, 4]), 'bad.xls', {}), /binary \.xls/i);

  const validSig = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const mockXlsx = {
    read: () => ({
      Sheets: {
        'Журнал предмета': {
          '!ref': 'A1:B8',
          A2: { v: 'Класс: 5-D (1-guruh) 2026/2027 учебный год' },
          A3: { v: 'Предмет: English' },
          B5: { v: 'Фамилия и имя ученика' },
          A6: { v: 1 }, B6: { v: 'Ali Karimov' },
          A7: { v: 2 }, B7: { v: 'Malika Rustamova' },
        },
      },
    }),
    utils: { decode_range: () => ({ s: { r: 0, c: 0 }, e: { r: 7, c: 1 } }) },
  };
  const parsed = parseJournalXls(validSig, '5-D.xls', mockXlsx);
  assert.equal(parsed.className, '5 D');
  assert.equal(parsed.group, 1);
  assert.equal(parsed.academicYear, '2026-2027');
  assert.equal(parsed.subject, 'English');
  assert.deepEqual(parsed.names, ['Ali Karimov', 'Malika Rustamova']);
});
