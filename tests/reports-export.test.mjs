import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {csvCell, buildAnalysisSummaryCsv, buildAnalysisRecordsCsv, buildAuditLogCsv} from '../src/csv-export.js';
import {createStudentProgressPdf} from '../src/pdf-export.js';

async function loadNodePdfAssets() {
  if (!globalThis.PDFLib) vm.runInThisContext(await readFile(new URL('../public/vendor/pdf-lib.min.js', import.meta.url), 'utf8'));
  if (!globalThis.fontkit) vm.runInThisContext(await readFile(new URL('../public/vendor/fontkit.umd.min.js', import.meta.url), 'utf8'));
  const regular = new Uint8Array(await readFile(new URL('../public/fonts/LiberationSans-Regular.ttf', import.meta.url)));
  const bold = new Uint8Array(await readFile(new URL('../public/fonts/LiberationSans-Bold.ttf', import.meta.url)));
  return {library: globalThis.PDFLib, fontkit: globalThis.fontkit, regular, bold};
}

test('csvCell escapes RFC-4180 characters and neutralizes Excel formula injection while keeping negative numbers', () => {
  assert.equal(csvCell('Plain'), 'Plain');
  assert.equal(csvCell('Last, First'), '"Last, First"');
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell('+cmd|a'), "'+cmd|a");
  assert.equal(csvCell('-cmd|a'), "'-cmd|a");
  // Signed numbers stay numeric
  assert.equal(csvCell(-2), '-2');
  assert.equal(csvCell('-3.5'), '-3.5');
  assert.equal(csvCell('+5'), '+5');
});

test('buildAnalysisSummaryCsv, buildAnalysisRecordsCsv, and buildAuditLogCsv produce valid headers and rows', () => {
  const classById = new Map([['9_A', {id: '9_A', name: '9 A', subject: 'English'}]]);
  const studentById = new Map([['ST-1', {id: 'ST-1', name: 'Oʻtkir, Ali'}]]);
  const summaryCsv = buildAnalysisSummaryCsv({
    term: 2,
    classById,
    students: [{
      id: 'ST-1',
      name: 'Oʻtkir, Ali',
      primaryClassId: '9_A',
      archived: false,
      sig: {label: 'Quality · Grade 5'},
      attended: 9, expected: 10, present: 8, late: 1, absent: 1, excused: 0,
      attendance: 90,
      points: -1,
      quarter: {complete: true, rounded: 92, grade: 5},
    }],
  });
  const sLines = summaryCsv.split('\r\n');
  assert.equal(sLines.length, 2);
  assert.match(sLines[0], /Term 2 Total,Term 2 Grade/);
  assert.match(sLines[1], /"Oʻtkir, Ali",9 A,No,Quality · Grade 5,9,10,8,1,1,0,90,-1,92,5/);

  const recCsv = buildAnalysisRecordsCsv({
    classById,
    studentById,
    records: [{classId: '9_A', date: '2026-12-06', sessionKey: '1330', studentId: 'ST-1', attendance: 'present', participation: 1, note: '=1+1 note'}],
  });
  assert.match(recCsv, /2026-12-06,1330,9 A,English,"Oʻtkir, Ali",present,1,'=1\+1 note/);

  const auditCsv = buildAuditLogCsv([{
    createdAt: Date.UTC(2026, 11, 6, 10, 0, 0),
    actorName: 'Teacher A',
    actorRole: 'teacher',
    action: 'grade.mark',
    entity: 'grades',
    targetId: 'AS-1:ST-1',
    summary: 'Updated mark',
    diff: 'prev=10 next=12',
  }]);
  assert.match(auditCsv, /2026-12-06T10:00:00\.000Z,Teacher A,teacher,grade\.mark,grades/);
});

test('createStudentProgressPdf builds valid A4 PDF with Uzbek Latin, Cyrillic, grades, and optional notes toggle', async () => {
  const assets = await loadNodePdfAssets();
  const payload = {
    student: {
      id: 'ST-1',
      name: 'Gʻulomov Oʻtkir (Гуломов)',
      attended: 8, expected: 9, present: 7, late: 1, absent: 1, excused: 1,
      attendance: 88.9,
      points: 4,
    },
    className: '9 A',
    subject: 'English',
    term: 1,
    startDate: '2026-09-01',
    endDate: '2026-12-06',
    generatedDate: '2026-12-06',
    records: [
      {date: '2026-12-05', attendance: 'present', participation: 1, note: 'Excellent reading fluency'},
      {date: '2026-12-03', sessionKey: '1330', attendance: 'late', participation: 0, note: 'Arrived 5 min late'},
    ],
    assessments: [
      {id: 'AS-1', name: 'СОР 1', type: 'СОР', date: '2026-11-20', parts: [{name: 'Reading', max: 10, skill: 'Reading'}, {name: 'Writing', max: 10, skill: 'Writing'}], marks: {'ST-1': [9, 8]}},
    ],
    formativeScore: 9,
    quarter: {complete: true, rounded: 88, totalMax: 100, grade: 5},
    skills: [{skill: 'Reading', percentage: 90, count: 1}, {skill: 'Writing', percentage: 80, count: 1}],
    settings: {school: 'Specialized School #42', year: '2026-2027', teacher: 'Dilnoza Karimova', foMax: 10, totalMax: 100},
  };

  const withNotes = await createStudentProgressPdf({...payload, includeNotes: true}, assets);
  const withoutNotes = await createStudentProgressPdf({...payload, includeNotes: false}, assets);
  assert.ok(withNotes instanceof Uint8Array && withNotes.length > 1500);
  assert.ok(withoutNotes instanceof Uint8Array && withoutNotes.length > 1500);
  assert.equal(new TextDecoder().decode(withNotes.slice(0, 5)), '%PDF-');
  assert.equal(new TextDecoder().decode(withoutNotes.slice(0, 5)), '%PDF-');
});
