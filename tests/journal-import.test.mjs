import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  suggestUzbekLatin,
  hasCyrillic,
  parseJournalFilename,
  parseJournalXls,
  readJournalXls,
  prepareJournalEntries,
  analyzeJournalEntries,
  validateJournalBatch,
  resolveJournalSubject,
} from '../src/journal-import.js';
import { mutation, key } from '../src/data-model.js';
import { SchoolService } from '../server/school-service.mjs';

let cachedXlsx = null;
async function loadVendorXlsx() {
  if (!cachedXlsx) {
    const code = await readFile(new URL('../public/vendor/sheetjs-0.20.3.min.js', import.meta.url), 'utf8');
    const sandbox = { window: {}, globalThis: {} };
    sandbox.self = sandbox;
    vm.runInNewContext(code, sandbox);
    cachedXlsx = sandbox.XLSX || sandbox.window.XLSX;
  }
  return cachedXlsx;
}

function buildBiff8Journal(xlsx, { a2, a3, a5 = null, headerRow = 9, headerLabel = 'Фамилия и имя ученика', sheetName = 'Журнал предмета', students = [], extraRows = [] }) {
  const aoa = [];
  const setCell = (r, c, val) => {
    while (aoa.length <= r) aoa.push([]);
    aoa[r][c] = val;
  };
  setCell(1, 0, a2);
  setCell(2, 0, a3);
  if (a5 !== null) setCell(4, 0, a5);
  setCell(headerRow - 1, 1, headerLabel);
  students.forEach((st, idx) => {
    const r = headerRow + 1 + idx; // 1-based row headerRow + 2
    setCell(r, 0, st.index ?? (idx + 1));
    setCell(r, 1, st.name);
  });
  for (const er of extraRows) {
    setCell(er.r, er.c, er.val);
  }
  const ws = xlsx.utils.aoa_to_sheet(aoa);
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, ws, sheetName);
  const out = xlsx.write(wb, { bookType: 'biff8', type: 'array' });
  return new Uint8Array(out);
}

function createMemoryAdapter() {
  const tree = {};
  const authUsers = new Map();
  let seq = 0;
  let clock = 1_700_000_000_000;

  function getPath(path) {
    const parts = path.split('/').filter(Boolean);
    let cur = tree;
    for (const p of parts) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[p];
    }
    return cur === undefined ? null : structuredClone(cur);
  }
  function setPath(path, val) {
    const parts = path.split('/').filter(Boolean);
    let cur = tree;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    if (val === null) delete cur[parts.at(-1)];
    else cur[parts.at(-1)] = structuredClone(val);
  }

  return {
    now: () => ++clock,
    advance: ms => { clock += ms; },
    uuid: () => `u-${++seq}`,
    async get(path) { return getPath(path); },
    async set(path, val) { setPath(path, val); },
    async update(map) { for (const [k, v] of Object.entries(map)) setPath(k, v); },
    async createAuthUser({ email, password, displayName }) {
      const uid = `teacher-${++seq}`;
      authUsers.set(email, { uid, password, displayName });
      return uid;
    },
    async updateAuthPassword(uid, password) {
      for (const u of authUsers.values()) if (u.uid === uid) u.password = password;
    },
    async verifyPassword(email, password) {
      const u = authUsers.get(email);
      return u && u.password === password ? u.uid : null;
    },
    async createCustomToken(uid, claims) {
      return JSON.stringify({ uid, ...claims });
    },
  };
}

test('suggestUzbekLatin matches all 9 spec examples and 14 real 11-A sample names', () => {
  const specCases = [
    ['Иванов Сергей', 'Ivanov Sergey'],
    ['Петрова Ольга', 'Petrova Olga'],
    ['Елена Юрьевна', 'Yelena Yuryevna'],
    ['Қодиров Шавкат', 'Qodirov Shavkat'],
    ['Ўринова Ғунча', 'Oʻrinova Gʻuncha'],
    ['Саъдулла Ҳакимов', 'Saʼdulla Hakimov'],
    ['Qodirov Азиза', 'Qodirov Aziza'],
    ['SHARIPOVA Азиза', 'SHARIPOVA Aziza'],
    ['Qodirov Shavkat', 'Qodirov Shavkat'],
  ];
  for (const [input, expected] of specCases) {
    assert.equal(suggestUzbekLatin(input), expected, `Failed for ${input}`);
  }

  const realSampleNames = [
    'Абдужаббарова Хусниебону',
    'Абдусаламова Рухшона',
    'Абдусаматова Моҳигул',
    'Абдусаматова Муслима',
    'Боходиржонов Достонбек',
    'Иброхимов Нурбек',
    'Исмаилов Мирзохид',
    'Кахраманова Сожида',
    'Махмуджонова Хуснида',
    'Набижонова Нигора',
    'Одилбоева Фотима',
    'Собиржонова Нигора',
    'Эргашова Мадинабону',
    'Эркиналиева Одина',
  ];
  for (const name of realSampleNames) {
    const out = suggestUzbekLatin(name);
    assert.ok(out.length > 0 && out.length <= 150);
    assert.equal(hasCyrillic(out), false, `Remaining Cyrillic in ${out}`);
  }
  assert.equal(suggestUzbekLatin('Абдусаматова Моҳигул'), 'Abdusamatova Mohigul');
  assert.equal(suggestUzbekLatin('Эргашова Мадинабону'), 'Ergashova Madinabonu');
});

test('parseJournalFilename enforces Termbook filename rules', () => {
  assert.deepEqual(parseJournalFilename('5-D-Ingliz tili-18.11.2026.xls'), {
    filename: '5-D-Ingliz tili-18.11.2026.xls',
    normalizedFilename: '5-d-ingliz tili-18.11.2026.xls',
    grade: 5,
    letter: 'D',
    classId: '5_D',
    className: '5 D',
    group: null,
  });
  assert.equal(parseJournalFilename('5-D (2-gruh)-English.xls').group, 2);
  assert.equal(parseJournalFilename('5-D-2-guruh-English.xls').group, 2);
  assert.equal(parseJournalFilename('11-A (1-guruh)-Ingliz tili.XLS').classId, '11_A');

  assert.throws(() => parseJournalFilename('5-D-English.xlsx'), /\.xls/i);
  assert.throws(() => parseJournalFilename('dir/5-D-English.xls'), /slashes/i);
  assert.throws(() => parseJournalFilename('12-A-English.xls'), /grade 1–11/i);
  assert.throws(() => parseJournalFilename('5-M-English.xls'), /grade 1–11/i);
  assert.throws(() => parseJournalFilename('a'.repeat(241) + '.xls'), /240/);
});

test('readJournalXls parses real binary BIFF8 .xls exports with dual names and SHA-256 digest', async () => {
  const xlsx = await loadVendorXlsx();
  const sampleStudents = [
    { name: 'Абдужаббарова Хусниебону' },
    { name: 'Абдусаматова Моҳигул' },
    { name: 'Qodirov Shavkat' },
  ];
  const bytes = buildBiff8Journal(xlsx, {
    a2: 'Класс: 11-A (1-guruh) 2026/2027 учебный год',
    a3: 'Предмет: Ingliz tili',
    a5: 'ФИО учителя: Umarali Rashid o`g`li Sobirov',
    headerRow: 9,
    students: sampleStudents,
  });

  const parsed = await readJournalXls({ name: '11-A (1-guruh)-Ingliz tili-18.11.2026.xls', bytes }, xlsx);
  assert.equal(parsed.classId, '11_A');
  assert.equal(parsed.className, '11 A');
  assert.equal(parsed.group, 1);
  assert.equal(parsed.yearId, '2026-2027');
  assert.equal(parsed.subject, 'English');
  assert.equal(parsed.subjectId, 'english');
  assert.equal(parsed.teacherName, 'Umarali Rashid o`g`li Sobirov');
  assert.match(parsed.digest, /^[0-9a-f]{64}$/);
  assert.equal(parsed.entries.length, 3);

  // Cyrillic row -> dual names (original Cyrillic + Uzbek Latin suggestion)
  assert.equal(parsed.entries[0].sourceName, 'Абдужаббарова Хусниебону');
  assert.equal(parsed.entries[0].displayName, 'Abdujabbarova Xusniyebonu');
  assert.equal(parsed.entries[0].converted, true);

  // Uzbek Latin row -> duplicate original + shown name
  assert.equal(parsed.entries[2].sourceName, 'Qodirov Shavkat');
  assert.equal(parsed.entries[2].displayName, 'Qodirov Shavkat');
  assert.equal(parsed.entries[2].converted, false);

  // Filename class mismatch rejects
  await assert.rejects(
    () => readJournalXls({ name: '10-A (1-guruh)-Ingliz tili.xls', bytes }, xlsx),
    /does not match journal header/i,
  );

  // Gap in numbering (1 -> 3) rejects and identifies row
  const gappedBytes = buildBiff8Journal(xlsx, {
    a2: 'Класс: 5-D (2-guruh) 2026/2027 учебный год',
    a3: 'Предмет: Ingliz tili',
    students: [{ index: '01', name: 'Иванов Сергей' }, { index: 3, name: 'Петрова Ольга' }],
  });
  assert.throws(() => parseJournalXls(gappedBytes, '5-D-English.xls', xlsx), /Expected student #2 on row 12/i);

  // Non-split subject with group rejects
  assert.throws(() => resolveJournalSubject('Mathematics', 1), /does not support Group 1 \/ Group 2/i);
});

test('readJournalXls parses Uzbek-language Fan jurnali exports (Sinf / Fan / o‘qituvchining FIO)', async () => {
  const xlsx = await loadVendorXlsx();
  const bytes = buildBiff8Journal(xlsx, {
    sheetName: 'Fan jurnali',
    a2: 'Sinf: 8-E (2-guruh) 2026/2027 o‘quv yili',
    a3: 'Fan: Ingliz tili',
    a5: 'o‘qituvchining FIO: Saida Tursinaliyevna Tuxtanova',
    headerRow: 9,
    headerLabel: 'O‘quvchining ism va familiyasi',
    students: [
      { name: 'Zakirjonova Mubina' },
      { name: 'Валижонова Мадинахон' },
      { name: 'Тошкенбоев Оғабек' },
    ],
  });
  const parsed = await readJournalXls({ name: '8-E (2-guruh)-Ingliz tili-03_12_2026.xls', bytes }, xlsx);
  assert.equal(parsed.classId, '8_E');
  assert.equal(parsed.className, '8 E');
  assert.equal(parsed.group, 2);
  assert.equal(parsed.yearId, '2026-2027');
  assert.equal(parsed.exportDate, '2026-12-03');
  assert.equal(parsed.subject, 'English');
  assert.equal(parsed.teacherName, 'Saida Tursinaliyevna Tuxtanova');
  assert.equal(parsed.entries.length, 3);
  assert.equal(parsed.entries[0].displayName, 'Zakirjonova Mubina');
  assert.equal(parsed.entries[1].displayName, 'Valijonova Madinaxon');
  assert.equal(parsed.entries[2].displayName, 'Toshkenboyev Ogʻabek');
});

test('dual-name analysis skips renamed students by original sourceName and flags possible matches', () => {
  const entries = prepareJournalEntries([
    'Абдужаббарова Хусниебону',
    'Qodirov Shavkat',
    'Ўринова Ғунча',
    'Петрова Ольга',
  ]);
  const existing = [
    // Previously imported Cyrillic student whose shown name was corrected by teacher
    { id: 's1', name: 'Abdujabbarova Husniyabonu', sourceName: 'Абдужаббарова Хусниебону', active: true },
    // Previously imported Uzbek Latin student whose shown name was corrected
    { id: 's2', name: 'Qodirov Shavkatjon', sourceName: 'Qodirov Shavkat', active: true },
    // Legacy student with straight apostrophe (possible match for Oʻrinova Gʻuncha)
    { id: 's3', name: "O'rinova G'uncha", active: true },
  ];

  const analysis = analyzeJournalEntries(entries, existing);
  assert.equal(analysis.entries[0].status, 'existing');
  assert.equal(analysis.entries[1].status, 'existing');
  assert.equal(analysis.entries[2].status, 'possible-match');
  assert.equal(analysis.entries[2].possibleMatches[0].id, 's3');
  assert.equal(analysis.entries[3].status, 'ready');
  assert.equal(analysis.skippedExistingCount, 2);
  assert.equal(analysis.possibleMatchCount, 1);
  assert.equal(analysis.readyCount, 2);

  // Remaining Cyrillic in displayName fails validation
  entries[3].displayName = 'Petrova Ольга';
  const withCyr = analyzeJournalEntries(entries, existing);
  assert.equal(withCyr.entries[3].status, 'error');
  assert.match(withCyr.entries[3].error, /Cyrillic/i);
});

test('validateJournalBatch enforces file count, duplicate digest, conflicting filename, and 250-student limits', () => {
  const mk = (filename, digest, count = 2) => ({
    filename,
    size: 1024,
    parsed: { filename, normalizedFilename: filename.normalize('NFKC').toLowerCase(), digest, names: Array.from({ length: count }, (_, i) => `S${i}`) },
    parseError: '',
  });

  // Same digest keeps first, blocks second
  const dupDigest = validateJournalBatch([mk('5-A-English.xls', 'a'.repeat(64)), mk('5-A-copy.xls', 'a'.repeat(64))]);
  assert.equal(dupDigest.ok, true);
  assert.equal(dupDigest.items[0].blocked, false);
  assert.equal(dupDigest.items[1].blocked, true);

  // Same normalized filename with different digests blocks both
  const conflict = validateJournalBatch([mk('5-A-English.xls', 'a'.repeat(64)), mk('5-a-english.xls', 'b'.repeat(64))]);
  assert.equal(conflict.items[0].blocked, true);
  assert.equal(conflict.items[1].blocked, true);

  // > 250 students rejected
  const tooMany = validateJournalBatch([
    mk('5-A-English.xls', '1'.repeat(64), 100),
    mk('5-B-English.xls', '2'.repeat(64), 100),
    mk('5-C-English.xls', '3'.repeat(64), 60),
  ]);
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.batchError, /250/);
});

test('Independent Teacher data-model stores dual names, preserves sourceName on rename/archive, and prevents re-upload overlap', () => {
  let seq = 0;
  const ctx = { uuid: () => `id-${++seq}`, today: '2026-12-02', timestamp: 1000 };
  const db = {};
  const apply = (action, fields) => {
    const out = mutation(db, action, fields, ctx);
    for (const [path, val] of Object.entries(out.changes)) {
      const [sec, id] = path.split('/');
      db[sec] ??= {};
      if (val === null) delete db[sec][id];
      else db[sec][id] = val;
    }
    return out.result;
  };

  apply('saveClass', { class: { requestedId: '11_A', name: '11 A', subject: 'English', weekday: 1, start: '08:00', end: '08:45', room: '101' } });
  apply('importStudents', {
    students: [
      { name: 'Abdujabbarova Xusniyebonu', sourceName: 'Абдужаббарова Хусниебону', classId: '11_A' },
      { name: 'Qodirov Shavkat', sourceName: 'Qodirov Shavkat', classId: '11_A' },
    ],
  });

  const all = Object.values(db.students);
  assert.equal(all.length, 2);
  const s1 = all.find(s => s.sourceName === 'Абдужаббарова Хусниебону');
  const s2 = all.find(s => s.sourceName === 'Qodirov Shavkat');
  assert.equal(s1.name, 'Abdujabbarova Xusniyebonu');
  assert.equal(s2.name, 'Qodirov Shavkat');

  // Student asks to correct their shown name -> sourceName stays untouched
  apply('saveStudent', { student: { id: s1.id, name: 'Abdujabbarova Husniyabonu' } });
  apply('saveStudent', { student: { id: s2.id, name: 'Qodirov Shavkatjon' } });
  assert.equal(db.students[key(s1.id)].name, 'Abdujabbarova Husniyabonu');
  assert.equal(db.students[key(s1.id)].sourceName, 'Абдужаббарова Хусниебону');
  assert.equal(db.students[key(s2.id)].name, 'Qodirov Shavkatjon');
  assert.equal(db.students[key(s2.id)].sourceName, 'Qodirov Shavkat');

  // Re-uploading the official Excel names later skips both renamed students and adds only the new one
  apply('importStudents', {
    students: [
      { name: 'Abdujabbarova Xusniyebonu', sourceName: 'Абдужаббарова Хусниебону', classId: '11_A' },
      { name: 'Qodirov Shavkat', sourceName: 'Qodirov Shavkat', classId: '11_A' },
      { name: 'Ergashova Madinabonu', sourceName: 'Эргашова Мадинабону', classId: '11_A' },
    ],
  });
  assert.equal(Object.values(db.students).length, 3);
  assert.equal(db.students[key(s1.id)].name, 'Abdujabbarova Husniyabonu'); // edited shown name preserved!

  // Archive and restore preserves sourceName
  apply('archiveStudent', { studentId: s1.id });
  assert.equal(db.archivedStudents[key(s1.id)].sourceName, 'Абдужаббарова Хусниебону');
  apply('restoreStudent', { studentId: s1.id });
  assert.equal(db.students[key(s1.id)].sourceName, 'Абдужаббарова Хусниебону');
});

test('importJournal automatically creates missing class with free slot, students with dual names, and Group 1/2 subgroups', () => {
  let seq = 0;
  const ctx = { uuid: () => `j-${++seq}`, today: '2026-12-02', timestamp: 2000 };
  const db = {};
  const apply = (action, fields) => {
    const out = mutation(db, action, fields, ctx);
    for (const [path, val] of Object.entries(out.changes)) {
      const [sec, id] = path.split('/');
      db[sec] ??= {};
      if (val === null) delete db[sec][id];
      else db[sec][id] = val;
    }
    return out.result;
  };

  // Occupy Mon 08:00-08:45 with an existing class to verify automatic non-overlapping slot selection
  apply('saveClass', { class: { requestedId: 'existing', name: 'Existing', subject: 'Math', weekday: 1, start: '08:00', end: '08:45', room: '101' } });

  // First .xls file for brand-new class 5_D (Group 1) -> creates class 5 D + Group 1 students
  const r1 = apply('importJournal', {
    classId: '5_D',
    className: '5 D',
    subject: 'English',
    subjectId: 'english',
    group: 1,
    createClassIfMissing: true,
    students: [
      { sourceName: 'Абдужаббарова Хусниебону', name: 'Abdujabbarova Xusniyebonu' },
      { sourceName: 'Qodirov Shavkat', name: 'Qodirov Shavkat' },
    ],
  });
  assert.equal(r1.createdClass, true);
  assert.equal(r1.classId, '5_D');
  assert.equal(r1.count, 2);
  assert.equal(r1.skipped, 0);
  const cls = db.timetable[key('5_D')];
  assert.equal(cls.name, '5 D');
  assert.equal(cls.subject, 'English');
  assert.equal(cls.active, true);
  // Slot must not collide with Mon 08:00-08:45
  assert.notEqual(`${cls.weekday}:${cls.start}`, '1:08:00');

  const g1Students = Object.values(db.students).filter(s => s.officialGroupId === '5_D');
  assert.equal(g1Students.length, 2);
  assert.deepEqual(g1Students[0].subjectGroups, { english: 1 });
  assert.deepEqual(g1Students[1].subjectGroups, { english: 1 });

  // Rename one student -> both sourceName and subjectGroups stay intact
  const s1 = g1Students.find(s => s.sourceName === 'Абдужаббарова Хусниебону');
  apply('saveStudent', { student: { id: s1.id, name: 'Abdujabbarova Husniyabonu' } });
  assert.equal(db.students[key(s1.id)].sourceName, 'Абдужаббарова Хусниебону');
  assert.deepEqual(db.students[key(s1.id)].subjectGroups, { english: 1 });

  // Second .xls file for the same class 5_D (Group 2) -> reuses class 5_D, skips renamed s1, adds Group 2 student
  const r2 = apply('importJournal', {
    classId: '5_D',
    className: '5 D',
    subject: 'English',
    subjectId: 'english',
    group: 2,
    createClassIfMissing: true,
    students: [
      { sourceName: 'Абдужаббарова Хусниебону', name: 'Abdujabbarova Xusniyebonu' },
      { sourceName: 'Эргашова Мадинабону', name: 'Ergashova Madinabonu' },
    ],
  });
  assert.equal(r2.createdClass, false);
  assert.equal(r2.count, 1);
  assert.equal(r2.skipped, 1);
  const g2Student = Object.values(db.students).find(s => s.sourceName === 'Эргашова Мадинабону');
  assert.deepEqual(g2Student.subjectGroups, { english: 2 });
  assert.equal(db.students[key(s1.id)].name, 'Abdujabbarova Husniyabonu');
  assert.deepEqual(db.students[key(s1.id)].subjectGroups, { english: 1 });
});

test('SchoolService reviewJournalImport & importJournalStudents handle dual names, rename dedup, idempotency, teacher replay, and limits', async () => {
  const adapter = createMemoryAdapter();
  const admin = new SchoolService(adapter, { uid: 'admin-1', name: 'Principal Ali', email: 'ali@school.uz', signInProvider: 'google.com' });
  await admin.registerSchool({ city: 'Tashkent', schoolNumber: '42', name: 'School 42', teacherName: 'Principal Ali', academicYear: '2026-2027' });
  await admin.createTeacher({ name: 'Umarali Rashid o`g`li Sobirov', username: 'u.sobirov', subject: 'English', password: 'Password123' });

  const digest1 = '1'.repeat(64);
  const digest2 = '2'.repeat(64);

  // 1. Review before first import -> classStatus missing
  const rev1 = await admin.reviewJournalImport({
    yearId: '2026-2027',
    files: [{ filename: '5-D (2-guruh)-Ingliz tili.xls', classId: '5_D', subject: 'Ingliz tili', subjectId: 'english', group: 2, digest: digest1, teacherName: null }],
  });
  assert.equal(rev1.files[0].classStatus, 'missing');
  assert.equal(rev1.files[0].alreadyImported, false);

  // 2. First import creates class 5_D, 2 students with dual names & groups: { english: 2 }
  const req1 = 'req-1';
  const students1 = [
    { sourceName: 'Абдужаббарова Хусниебону', displayName: 'Abdujabbarova Xusniyebonu' },
    { sourceName: 'Qodirov Shavkat', displayName: 'Qodirov Shavkat' },
  ];
  const res1 = await admin.importJournalStudents({
    yearId: '2026-2027',
    requestId: req1,
    filename: '5-D (2-guruh)-Ingliz tili.xls',
    classId: '5_D',
    subject: 'Ingliz tili',
    subjectId: 'english',
    group: 2,
    digest: digest1,
    teacherName: null,
    students: students1,
    confirmRepeatedNames: false,
    confirmExistingClass: false,
  });
  assert.equal(res1.createdClass, true);
  assert.equal(res1.count, 2);
  assert.equal(res1.skipped, 0);

  // 3. Idempotent retry with same requestId & signature returns same result
  const retry1 = await admin.importJournalStudents({
    yearId: '2026-2027',
    requestId: req1,
    filename: '5-D (2-guruh)-Ingliz tili.xls',
    classId: '5_D',
    subject: 'Ingliz tili',
    subjectId: 'english',
    group: 2,
    digest: digest1,
    teacherName: null,
    students: students1,
    confirmRepeatedNames: false,
    confirmExistingClass: false,
  });
  assert.equal(retry1.idempotentRetry, true);
  assert.equal(retry1.count, 2);

  // 4. Teacher-only replay on same digest adds teacher metadata & assigns matching teacher without charging budget
  const replay = await admin.importJournalStudents({
    yearId: '2026-2027',
    requestId: 'req-teacher-replay',
    filename: '5-D (2-guruh)-Ingliz tili.xls',
    classId: '5_D',
    subject: 'Ingliz tili',
    subjectId: 'english',
    group: 2,
    digest: digest1,
    teacherName: 'Umarali Rashid oʻgʻli Sobirov', // modifier apostrophe folds to match grave accent!
    students: students1,
    confirmRepeatedNames: false,
    confirmExistingClass: true,
  });
  assert.equal(replay.teacherOnly, true);
  assert.equal(replay.count, 0);
  assert.equal(replay.skipped, 2);
  assert.equal(replay.teacherStatus, 'assigned');

  // 5. Headteacher renames first student's shown name -> sourceName stays intact
  const snap1 = await admin.snapshot();
  const s1 = snap1.students.find(s => s.sourceName === 'Абдужаббарова Хусниебону');
  assert.deepEqual(s1.groups, { english: 2 });
  await admin.renameStudent({ studentId: s1.id, name: 'Abdujabbarova Husniyabonu' });

  // 6. Re-upload same filename with updated bytes (digest2) containing renamed student + 1 new student
  const rev2 = await admin.reviewJournalImport({
    yearId: '2026-2027',
    files: [{ filename: '5-D (2-guruh)-Ingliz tili.xls', classId: '5_D', subject: 'English', subjectId: 'english', group: 2, digest: digest2, teacherName: null }],
  });
  assert.equal(rev2.files[0].classStatus, 'active');
  assert.equal(rev2.files[0].previousDigest, digest1);

  // Without confirmExistingFilename -> rejected (409)
  await assert.rejects(() => admin.importJournalStudents({
    yearId: '2026-2027',
    requestId: 'req-2-fail',
    filename: '5-D (2-guruh)-Ingliz tili.xls',
    classId: '5_D',
    subject: 'English',
    subjectId: 'english',
    group: 2,
    digest: digest2,
    students: [
      { sourceName: 'Абдужаббарова Хусниебону', displayName: 'Abdujabbarova Xusniyebonu' },
      { sourceName: 'Эргашова Мадинабону', displayName: 'Ergashova Madinabonu' },
    ],
    confirmExistingClass: true,
  }), /previously imported with different bytes/i);

  // With confirmExistingFilename & previousDigest -> skips renamed student by sourceName, adds only new student!
  const res2 = await admin.importJournalStudents({
    yearId: '2026-2027',
    requestId: 'req-2-ok',
    filename: '5-D (2-guruh)-Ingliz tili.xls',
    classId: '5_D',
    subject: 'English',
    subjectId: 'english',
    group: 2,
    digest: digest2,
    students: [
      { sourceName: 'Абдужаббарова Хусниебону', displayName: 'Abdujabbarova Xusniyebonu' },
      { sourceName: 'Эргашова Мадинабону', displayName: 'Ergashova Madinabonu' },
    ],
    confirmExistingClass: true,
    confirmExistingFilename: true,
    previousDigest: digest1,
  });
  assert.equal(res2.count, 1);
  assert.equal(res2.skipped, 1);
  assert.equal(res2.createdClass, false);

  const snap2 = await admin.snapshot();
  assert.equal(snap2.students.length, 3);
  const s1After = snap2.students.find(s => s.id === s1.id);
  assert.equal(s1After.name, 'Abdujabbarova Husniyabonu');
  assert.equal(s1After.sourceName, 'Абдужаббарова Хусниебону');

  // 7. Confirmed in-file namesakes both created when absent from snapshot
  const digest3 = '3'.repeat(64);
  const res3 = await admin.importJournalStudents({
    yearId: '2026-2027',
    requestId: 'req-3-namesakes',
    filename: '6-A-English.xls',
    classId: '6_A',
    subject: 'English',
    subjectId: 'english',
    group: null,
    digest: digest3,
    students: [
      { sourceName: 'Иванов Сергей', displayName: 'Ivanov Sergey' },
      { sourceName: 'Иванов Сергей', displayName: 'Ivanov Sergey' },
    ],
    confirmRepeatedNames: true,
  });
  assert.equal(res3.count, 2);
  assert.equal(res3.skipped, 0);

  // 8. 300-row existing-class enrollment cap returns HTTP 413
  const root = `schools/${snap2.school.id}`;
  const seeded = {};
  for (let i = 0; i < 300; i++) {
    seeded[`${root}/classStudents/e-cap-${i}`] = { id: `e-cap-${i}`, classId: '6_A', active: false, studentId: `s-cap-${i}` };
  }
  await adapter.update(seeded);
  await assert.rejects(
    () => admin.importJournalStudents({
      yearId: '2026-2027',
      requestId: 'req-4-cap',
      filename: '6-A-English-v2.xls',
      classId: '6_A',
      subject: 'English',
      subjectId: 'english',
      group: null,
      digest: '4'.repeat(64),
      students: [{ sourceName: 'New Student', displayName: 'New Student' }],
      confirmExistingClass: true,
    }),
    err => err.status === 413,
  );

  // 9. Rate limit (>16 files per 60s window) returns HTTP 429
  await adapter.set(`${root}/importLimits`, {
    minWindowStart: adapter.now(),
    minFiles: 16,
    minNames: 20,
    dayWindowStart: adapter.now(),
    dayFiles: 16,
    dayNames: 20,
  });
  await assert.rejects(
    () => admin.importJournalStudents({
      yearId: '2026-2027',
      requestId: 'req-5-limit',
      filename: '7-A-English.xls',
      classId: '7_A',
      subject: 'English',
      subjectId: 'english',
      group: null,
      digest: '5'.repeat(64),
      students: [{ sourceName: 'Rate Limited', displayName: 'Rate Limited' }],
    }),
    err => err.status === 429,
  );
});
