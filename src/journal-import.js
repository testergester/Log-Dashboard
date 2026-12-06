// Client-side & shared parser, Uzbek Latin transliterator, dual-name review model,
// and batch validator for official binary Excel (.xls) "Журнал предмета" subject journal exports.
// Implements docs/STUDENT_JOURNAL_IMPORT.md using locally vendored SheetJS 0.20.3.

import { SUBJECT_NAMES } from './grading-rules.js';

export const MAX_JOURNAL_FILES = 8;
export const MAX_JOURNAL_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_JOURNAL_BATCH_BYTES = 8 * 1024 * 1024;
export const MAX_JOURNAL_BATCH_STUDENTS = 250;
export const MAX_JOURNAL_STUDENTS_PER_FILE = 100;
export const MAX_NAME_LENGTH = 150;
export const MAX_FILENAME_LENGTH = 240;

const COMPOUND_SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const SHEET_NAMES = ['Журнал предмета', 'Fan jurnali', 'Фан журнали'];
const STUDENT_HEADERS = new Set([
  'фамилия и имя ученика',
  "o'quvchining ism va familiyasi",
  "o'quvchining familiyasi va ismi",
  'ўқувчининг исм ва фамилияси',
  'ўқувчининг фамилияси ва исми',
]);
const isStudentHeader = value =>
  STUDENT_HEADERS.has(clean(value).toLowerCase().replace(/['’‘ʼʻ`]/gu, "'"));
const CLASS_HEADER = /^(?:Класс|Sinf|Синф):\s*(1[01]|[1-9])\s*[-– ]\s*([A-L])\s*(?:\(\s*([12])\s*-\s*(?:gruh|guruh|гуруҳ|я\s+группа|группа)\s*\)\s*)?(20\d{2})\s*\/\s*(20\d{2})\s*(?:учебный год|o['’‘ʼʻ`]?quv yili|ўқув йили)$/iu;
const SUBJECT_HEADER = /^(?:Предмет|Fan|Фан):\s*(.+)$/iu;
const TEACHER_HEADER = /^(?:ФИО учителя|O['’‘ʼʻ`]?qituvchining\s+F\.?I\.?(?:O|Sh)\.?|Ўқитувчининг\s+Ф\.?И\.?Ш\.?):\s*(.*)$/iu;
const FILENAME_RE = /^(1[01]|[1-9])\s*[-– ]\s*([A-L])(?:\s*(?:\(\s*([12])\s*-\s*(?:gruh|guruh)\s*\)|[-–]\s*([12])\s*-\s*(?:gruh|guruh)))?(?:[-–_\s].*\.xls|\.xls)$/iu;
const MAX_ROWS = 160;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const FILENAME_CONTROL = /[/\\\u0000-\u001f]/u;
const CYRILLIC_RE = /\p{Script=Cyrillic}/u;

const LATIN_MAP = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ё: 'yo', ж: 'j', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'oʻ', қ: 'q', ғ: 'gʻ', ҳ: 'h',
};
const YE_AFTER = new Set('аеёиоуыэюяўйъьaeiouy');

const GROUPED_SUBJECT_IDS = new Set([
  'english',
  'uzbek-language',
  'ict',
  'computer-science',
  'physical-education',
  'handcraft',
]);

const SUBJECT_BY_LOWER = new Map(
  SUBJECT_NAMES.map(name => [name.toLowerCase(), name]),
);

const clean = v => (typeof v === 'string' ? v.trim().replace(/\s+/gu, ' ') : '');

export const toSubjectId = name =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const hasCyrillic = text => CYRILLIC_RE.test(String(text || ''));

/**
 * Exact Termbook roster matching key: NFC, trimmed, collapsed internal whitespace, lowercased.
 */
export const rosterNameKey = name =>
  String(name || '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

/**
 * Apostrophe/grave-folded key for flagging possible matches against existing active students.
 */
export const foldedNameKey = name =>
  rosterNameKey(name).replace(/['’‘ʼʻ`]/gu, "'");

/**
 * Normalized filename key (Unicode NFKC + lowercase) used for duplicate/conflict detection.
 */
export const normalizeFilename = filename =>
  String(filename || '').normalize('NFKC').toLowerCase();

/**
 * Deterministic Uzbek Cyrillic & Russian -> Uzbek Latin transliteration
 * (2 December 2026 profile: sh, ch, oʻ [U+02BB], gʻ, ʼ [U+02BC]).
 * Preserves already-Latin words, mixed-script Latin letters, capitalization, hyphens, and initials.
 */
export function suggestUzbekLatin(name) {
  return String(name || '').replace(/\p{L}[\p{L}\p{M}]*/gu, word => {
    if (!CYRILLIC_RE.test(word)) return word;
    const letters = [...word.normalize('NFC')];
    const lower = letters.map(letter => letter.toLowerCase());
    const allCaps = word === word.toUpperCase() && letters.length > 1;
    return letters.map((letter, index) => {
      const key = lower[index];
      let rendered;
      if (key === 'е') {
        rendered = index === 0 || YE_AFTER.has(lower[index - 1]) ? 'ye' : 'e';
      } else if (key === 'ъ') {
        rendered = ['е', 'ё', 'ю', 'я'].includes(lower[index + 1]) ? '' : 'ʼ';
      } else if (Object.hasOwn(LATIN_MAP, key)) {
        rendered = LATIN_MAP[key];
      } else {
        return letter;
      }
      if (letter === key || !rendered) return rendered;
      return allCaps ? rendered.toUpperCase() : rendered[0].toUpperCase() + rendered.slice(1);
    }).join('');
  });
}

export function validateSourceName(name) {
  const cleaned = clean(name);
  if (!cleaned) return 'Original student name is empty.';
  if (cleaned.length > MAX_NAME_LENGTH) return `Original student name exceeds ${MAX_NAME_LENGTH} characters.`;
  if (CONTROL_CHARS.test(cleaned)) return 'Original student name contains invalid control characters.';
  return '';
}

export function validateDisplayName(name) {
  const cleaned = clean(name);
  if (!cleaned) return 'Enter a shown Uzbek Latin name.';
  if (cleaned.length > MAX_NAME_LENGTH) return `Name must be at most ${MAX_NAME_LENGTH} characters.`;
  if (CONTROL_CHARS.test(cleaned)) return 'Name contains invalid control characters.';
  if (hasCyrillic(cleaned)) return 'Convert or replace remaining Cyrillic letters before saving.';
  return '';
}

export function extractJournalDate(filename) {
  const base = String(filename || '')
    .replace(/\.xls$/iu, '')
    .replace(/\s*\(\d+\)\s*$/u, '')
    .trim();
  const dmyEnd = base.match(/(?:^|[^0-9])(0?[1-9]|[12]\d|3[01])[._-](0?[1-9]|1[0-2])[._-](20\d{2})$/u);
  const ymdEnd = !dmyEnd && base.match(/(?:^|[^0-9])(20\d{2})[._-](0?[1-9]|1[0-2])[._-](0?[1-9]|[12]\d|3[01])$/u);
  const dmyAny = !dmyEnd && !ymdEnd && base.match(/(?:^|[^0-9])(0?[1-9]|[12]\d|3[01])[._-](0?[1-9]|1[0-2])[._-](20\d{2})(?:$|[^0-9])/u);
  const ymdAny = !dmyEnd && !ymdEnd && !dmyAny && base.match(/(?:^|[^0-9])(20\d{2})[._-](0?[1-9]|1[0-2])[._-](0?[1-9]|[12]\d|3[01])(?:$|[^0-9])/u);
  const dmy = dmyEnd || dmyAny;
  const ymd = ymdEnd || ymdAny;
  const year = dmy ? Number(dmy[3]) : ymd ? Number(ymd[1]) : 0;
  const month = dmy ? Number(dmy[2]) : ymd ? Number(ymd[2]) : 0;
  const day = dmy ? Number(dmy[1]) : ymd ? Number(ymd[3]) : 0;
  if (!year) return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const check = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

export function parseJournalFilename(filename) {
  const raw = String(filename || '');
  if (!raw || raw.length > MAX_FILENAME_LENGTH) {
    throw new Error(`Filename must be 1–${MAX_FILENAME_LENGTH} characters.`);
  }
  if (FILENAME_CONTROL.test(raw)) {
    throw new Error('Filename cannot contain slashes, backslashes, or control characters.');
  }
  if (!/\.xls$/iu.test(raw)) {
    throw new Error('Choose a .xls subject journal export.');
  }
  const match = raw.match(FILENAME_RE);
  if (!match) {
    throw new Error('Filename must start with grade 1–11 and Latin letter A–L (for example, 5-D-Ingliz tili.xls).');
  }
  const grade = Number(match[1]);
  const letter = match[2].toUpperCase();
  const groupRaw = match[3] || match[4] || null;
  return {
    filename: raw,
    normalizedFilename: normalizeFilename(raw),
    grade,
    letter,
    classId: `${grade}_${letter}`,
    className: `${grade} ${letter}`,
    group: groupRaw ? Number(groupRaw) : null,
  };
}

export function resolveJournalSubject(rawSubject, group = null) {
  const cleaned = clean(rawSubject);
  if (!cleaned) {
    throw new Error('Subject is missing in cell A3.');
  }
  const mapped = cleaned.toLowerCase() === 'ingliz tili' ? 'English' : cleaned;
  const canonical = SUBJECT_BY_LOWER.get(mapped.toLowerCase());
  if (!canonical) {
    throw new Error(`Subject "${cleaned}" is not in the supported subject catalog.`);
  }
  const subjectId = toSubjectId(canonical);
  if (group !== null && group !== undefined) {
    if ((group !== 1 && group !== 2) || !GROUPED_SUBJECT_IDS.has(subjectId)) {
      throw new Error(`Subject "${canonical}" does not support Group 1 / Group 2 splits.`);
    }
  }
  return {
    subject: canonical,
    subjectId,
    acceptsGroup: GROUPED_SUBJECT_IDS.has(subjectId),
  };
}

export async function sha256HexBytes(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', arr);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

let xlsxPromise = null;

export function loadSheetJs() {
  if (!xlsxPromise) {
    xlsxPromise = new Promise((resolve, reject) => {
      if (globalThis.XLSX?.read) return resolve(globalThis.XLSX);
      const script = document.createElement('script');
      script.src = './vendor/sheetjs-0.20.3.min.js';
      script.onload = () => (globalThis.XLSX?.read ? resolve(globalThis.XLSX) : reject(new Error('Excel reader could not start.')));
      script.onerror = () => reject(new Error('Could not load Excel reader.'));
      document.head.append(script);
    }).catch(err => { xlsxPromise = null; throw err; });
  }
  return xlsxPromise;
}

/**
 * Synchronous binary .xls parser following Termbook's Журнал предмета format rules.
 */
export function parseJournalXls(bytes, filename, xlsx) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (arr.length < 8 || !COMPOUND_SIG.every((b, i) => arr[i] === b)) {
    throw new Error('Choose an original binary .xls subject journal export.');
  }
  const fileMeta = parseJournalFilename(filename);

  let sheet;
  try {
    const book = xlsx.read(arr, {
      type: 'array',
      sheetRows: MAX_ROWS,
      cellHTML: false,
      cellText: false,
    });
    const sheetNames = Object.keys(book.Sheets || {});
    const matchedSheetName =
      SHEET_NAMES.find(n => book.Sheets?.[n]?.['!ref']) ||
      sheetNames.find(n => {
        const s = book.Sheets?.[n];
        return s?.['!ref'] && CLASS_HEADER.test(clean(s.A2?.v));
      });
    sheet = matchedSheetName ? book.Sheets[matchedSheetName] : null;
  } catch {
    throw new Error('This .xls file could not be read. Download a fresh subject journal export.');
  }
  if (!sheet?.['!ref']) {
    throw new Error('The .xls file is missing the subject journal worksheet (Журнал предмета / Fan jurnali).');
  }

  const lastRow = xlsx.utils.decode_range(sheet['!fullref'] || sheet['!ref']).e.r + 1;
  if (lastRow >= MAX_ROWS) {
    throw new Error('Journal has too many rows (must end before row 160).');
  }

  const classMatch = clean(sheet.A2?.v).match(CLASS_HEADER);
  if (!classMatch || Number(classMatch[5]) !== Number(classMatch[4]) + 1) {
    throw new Error('Could not read class name and academic year from cell A2.');
  }
  const grade = Number(classMatch[1]);
  const letter = classMatch[2].toUpperCase();
  const classId = `${grade}_${letter}`;
  const className = `${grade} ${letter}`;
  const groupNumber = classMatch[3] ? Number(classMatch[3]) : null;
  const yearId = `${classMatch[4]}-${classMatch[5]}`;

  if (fileMeta.classId !== classId) {
    throw new Error(`Filename class (${fileMeta.className}) does not match journal header (${className}).`);
  }
  if (fileMeta.group !== null && fileMeta.group !== groupNumber) {
    throw new Error(`Filename group (${fileMeta.group}) does not match journal header (${groupNumber ?? 'whole class'}).`);
  }

  const subjectMatch = clean(sheet.A3?.v).match(SUBJECT_HEADER);
  const rawSubject = subjectMatch ? clean(subjectMatch[1]) : '';
  if (!rawSubject) {
    throw new Error('Missing subject in cell A3 (expected "Предмет: ..." or "Fan: ...").');
  }
  const resolvedSubject = resolveJournalSubject(rawSubject, groupNumber);

  // Optional A5: ФИО учителя: <name> / o‘qituvchining FIO: <name>
  let teacherName = null;
  const a5 = sheet.A5;
  if (a5 && !a5.f && typeof a5.v === 'string') {
    const tMatch = clean(a5.v).match(TEACHER_HEADER);
    if (tMatch) {
      const candidate = clean(tMatch[1]);
      if (candidate) {
        if (candidate.length > MAX_NAME_LENGTH || CONTROL_CHARS.test(candidate)) {
          throw new Error(`Teacher name in A5 must be at most ${MAX_NAME_LENGTH} characters without control characters.`);
        }
        teacherName = candidate;
      }
    }
  }

  // B1–B20: find "Фамилия и имя ученика" or "O‘quvchining ism va familiyasi"
  let headerRow = 0;
  for (let r = 1; r <= Math.min(lastRow, 20); r++) {
    if (isStudentHeader(sheet['B' + r]?.v)) {
      headerRow = r;
      break;
    }
  }
  if (!headerRow) {
    throw new Error('Missing student name header ("Фамилия и имя ученика" or "O‘quvchining ism va familiyasi") in B1–B20.');
  }

  const names = [];
  let expectedIndex = 1;
  for (let r = headerRow + 1; r <= lastRow; r++) {
    const rawIdx = sheet['A' + r]?.v;
    const idxText = rawIdx === undefined || rawIdx === null ? '' : String(rawIdx).trim();
    if (!/^\d+(?:\.0+)?$/u.test(idxText)) continue;
    const num = Number(idxText);
    if (num !== expectedIndex) {
      throw new Error(`Expected student #${expectedIndex} on row ${r}, found #${num}.`);
    }
    const cell = sheet['B' + r];
    const name = typeof cell?.v === 'string' ? clean(cell.v) : '';
    if (!name || cell?.f) {
      throw new Error(`Check student name on row ${r}.`);
    }
    if (name.length > MAX_NAME_LENGTH || CONTROL_CHARS.test(name)) {
      throw new Error(`Student name on row ${r} is invalid or exceeds ${MAX_NAME_LENGTH} characters.`);
    }
    names.push(name);
    expectedIndex += 1;
    if (names.length > MAX_JOURNAL_STUDENTS_PER_FILE) {
      throw new Error(`Import up to ${MAX_JOURNAL_STUDENTS_PER_FILE} students per journal file.`);
    }
  }
  if (!names.length) {
    throw new Error('No numbered students found in this journal.');
  }

  return {
    filename: fileMeta.filename,
    normalizedFilename: fileMeta.normalizedFilename,
    exportDate: extractJournalDate(fileMeta.filename),
    classId,
    className,
    grade,
    letter,
    group: groupNumber,
    yearId,
    academicYear: yearId,
    subject: resolvedSubject.subject,
    rawSubject,
    subjectId: resolvedSubject.subjectId,
    teacherName,
    names,
  };
}

/**
 * Async browser/Node helper: reads a File/Blob or { bytes, name }, parses the journal,
 * computes the SHA-256 digest of the original bytes, and prepares dual-name review entries.
 */
export async function readJournalXls(file, xlsxImpl = null) {
  const name = String(file?.name || '');
  const bytes = file instanceof Uint8Array
    ? file
    : new Uint8Array(typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : file.bytes);
  if (bytes.byteLength > MAX_JOURNAL_FILE_BYTES) {
    throw new Error(`"${name || 'File'}" exceeds the 2 MiB per-file limit.`);
  }
  const xlsx = xlsxImpl || await loadSheetJs();
  const parsed = parseJournalXls(bytes, name, xlsx);
  const digest = await sha256HexBytes(bytes);
  return {
    ...parsed,
    size: bytes.byteLength,
    digest,
    entries: prepareJournalEntries(parsed.names),
  };
}

/**
 * Creates dual-name entries for every parsed student row:
 * - sourceName: immutable official parsed name from the Excel file (Cyrillic or Uzbek Latin)
 * - displayName: editable Uzbek Latin shown name (transliterated if Cyrillic, duplicated copy if already Latin)
 */
export function prepareJournalEntries(names = []) {
  return names.map((rawName, idx) => {
    const sourceName = clean(rawName);
    const suggestedName = suggestUzbekLatin(sourceName);
    const converted = sourceName !== suggestedName;
    return {
      rowIndex: idx + 1,
      sourceName,
      suggestedName,
      displayName: suggestedName,
      converted,
      included: true,
    };
  });
}

/**
 * Evaluates dual-name entries against existing active students in the destination class:
 * - Exact match compares rosterNameKey(sourceName) against existing student's sourceName (or name fallback)
 * - Possible match compares apostrophe-folded keys of displayName / suggested transliteration
 * - Repeated names checks both sourceName and displayName among included rows in the same file
 */
export function analyzeJournalEntries(entries = [], existingActiveStudents = []) {
  const existingBySourceKey = new Map();
  const existingByFoldedKey = new Map();

  for (const s of existingActiveStudents) {
    if (!s || s.active === false) continue;
    const storedSource = clean(s.sourceName || s.name);
    const storedDisplay = clean(s.name || s.displayName || s.sourceName);
    if (!storedSource) continue;

    const srcKey = rosterNameKey(storedSource);
    if (!existingBySourceKey.has(srcKey)) existingBySourceKey.set(srcKey, s);

    const foldedCandidates = new Set([
      foldedNameKey(storedDisplay),
      foldedNameKey(suggestUzbekLatin(storedSource)),
    ]);
    for (const fk of foldedCandidates) {
      if (!fk) continue;
      if (!existingByFoldedKey.has(fk)) existingByFoldedKey.set(fk, []);
      existingByFoldedKey.get(fk).push(s);
    }
  }

  // Count occurrences among included rows
  const displayCounts = new Map();
  const sourceCounts = new Map();
  for (const entry of entries) {
    if (!entry.included) continue;
    const dk = rosterNameKey(entry.displayName);
    const sk = rosterNameKey(entry.sourceName);
    if (dk) displayCounts.set(dk, (displayCounts.get(dk) || 0) + 1);
    if (sk) sourceCounts.set(sk, (sourceCounts.get(sk) || 0) + 1);
  }

  let readyCount = 0;
  let skippedExistingCount = 0;
  let excludedCount = 0;
  let errorCount = 0;
  let convertedCount = 0;
  let possibleMatchCount = 0;
  let repeatedDisplayCount = 0;
  let repeatedSourceCount = 0;

  const analyzed = entries.map(entry => {
    const displayName = clean(entry.displayName);
    const sourceName = clean(entry.sourceName);
    if (entry.converted) convertedCount += 1;

    if (!entry.included) {
      excludedCount += 1;
      return {
        ...entry,
        status: 'excluded',
        error: '',
        exactMatch: null,
        possibleMatches: [],
        repeatedDisplay: false,
        repeatedSource: false,
      };
    }

    const error = validateSourceName(sourceName) || validateDisplayName(displayName);
    const srcKey = rosterNameKey(sourceName);
    const dispKey = rosterNameKey(displayName);
    const exactMatch = existingBySourceKey.get(srcKey) || null;
    const repeatedDisplay = (displayCounts.get(dispKey) || 0) > 1;
    const repeatedSource = (sourceCounts.get(srcKey) || 0) > 1;
    if (repeatedDisplay) repeatedDisplayCount += 1;
    if (repeatedSource) repeatedSourceCount += 1;

    let possibleMatches = [];
    if (!exactMatch && dispKey) {
      const fk = foldedNameKey(displayName);
      possibleMatches = existingByFoldedKey.get(fk) || [];
    }

    if (error) {
      errorCount += 1;
      return {
        ...entry,
        status: 'error',
        error,
        exactMatch,
        possibleMatches,
        repeatedDisplay,
        repeatedSource,
      };
    }

    if (exactMatch) {
      skippedExistingCount += 1;
      return {
        ...entry,
        status: 'existing',
        error: '',
        exactMatch,
        possibleMatches: [],
        repeatedDisplay,
        repeatedSource,
      };
    }

    if (possibleMatches.length) possibleMatchCount += 1;
    readyCount += 1;
    return {
      ...entry,
      status: possibleMatches.length ? 'possible-match' : 'ready',
      error: '',
      exactMatch: null,
      possibleMatches,
      repeatedDisplay,
      repeatedSource,
    };
  });

  const includedEntries = analyzed.filter(e => e.included);
  const hasRepeatedNames = repeatedDisplayCount > 0 || repeatedSourceCount > 0;

  return {
    entries: analyzed,
    includedCount: includedEntries.length,
    readyCount,
    skippedExistingCount,
    excludedCount,
    errorCount,
    convertedCount,
    possibleMatchCount,
    hasRepeatedNames,
    repeatedDisplayCount,
    repeatedSourceCount,
    noRowsSelected: includedEntries.length === 0,
  };
}

/**
 * Batch-level pre-check across selected .xls files before server review:
 * - Up to 8 files, 2 MiB per file, 8 MiB overall
 * - Normalizes filenames with NFKC + lowercase
 * - Blocks different digests sharing the same normalized filename
 * - Keeps first of identical-digest duplicates and blocks later copies
 * - Rejects batch > 250 candidate student entries
 */
export function validateJournalBatch(items = []) {
  if (!Array.isArray(items) || !items.length) {
    return { ok: false, batchError: 'Select at least one .xls file.', items: [] };
  }
  if (items.length > MAX_JOURNAL_FILES) {
    return { ok: false, batchError: `Select at most ${MAX_JOURNAL_FILES} .xls files at a time.`, items: [] };
  }

  let totalBytes = 0;
  for (const item of items) {
    totalBytes += Number(item.size || 0);
  }
  if (totalBytes > MAX_JOURNAL_BATCH_BYTES) {
    return { ok: false, batchError: 'Total selected file size exceeds the 8 MiB limit.', items: [] };
  }

  // Group valid parsed files by normalized filename to detect conflicting digests
  const digestsByFilename = new Map();
  for (const item of items) {
    if (item.parseError || !item.parsed) continue;
    const nf = item.parsed.normalizedFilename || normalizeFilename(item.parsed.filename);
    if (!digestsByFilename.has(nf)) digestsByFilename.set(nf, new Set());
    digestsByFilename.get(nf).add(item.parsed.digest);
  }

  const seenDigests = new Set();
  let totalCandidates = 0;
  const checked = items.map(item => {
    if (item.parseError || !item.parsed) {
      return { ...item, blocked: true, blockReason: item.parseError || 'Could not parse file.' };
    }
    const nf = item.parsed.normalizedFilename || normalizeFilename(item.parsed.filename);
    const digests = digestsByFilename.get(nf);
    if (digests && digests.size > 1) {
      return {
        ...item,
        blocked: true,
        blockReason: 'Another selected file has the same filename with different contents.',
      };
    }
    if (seenDigests.has(item.parsed.digest)) {
      return {
        ...item,
        blocked: true,
        blockReason: 'Duplicate of an earlier file in this selection.',
      };
    }
    seenDigests.add(item.parsed.digest);
    totalCandidates += item.parsed.names.length;
    return { ...item, blocked: false, blockReason: '' };
  });

  if (totalCandidates > MAX_JOURNAL_BATCH_STUDENTS) {
    return {
      ok: false,
      batchError: `This selection contains ${totalCandidates} students, exceeding the ${MAX_JOURNAL_BATCH_STUDENTS}-student batch limit.`,
      items: checked.map(it => (it.blocked ? it : { ...it, blocked: true, blockReason: 'Batch exceeds 250 students.' })),
    };
  }

  return { ok: true, batchError: '', totalCandidates, items: checked };
}

/**
 * Matches a parsed journal class (e.g. classId "11_A", className "11 A") to an active class
 * in Independent Teacher Mode (tolerant of "11-A", "11 A", "11_A", "11A").
 */
export function findMatchingClassId(parsed, activeClasses = []) {
  if (!parsed || !activeClasses.length) return '';
  const compact = s => String(s || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const targetId = compact(parsed.classId);
  const targetName = compact(parsed.className);
  const exactId = activeClasses.find(c => compact(c.id) === targetId);
  if (exactId) return exactId.id;
  const matches = activeClasses.filter(c => compact(c.name) === targetName || compact(c.id) === targetName);
  return matches.length === 1 ? matches[0].id : '';
}
