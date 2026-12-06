// Journal (.xls) review, teacher matching, and transactional student import for School-Managed Mode.
import { key } from '../src/data-model.js';
import {
  rosterNameKey, foldedNameKey, normalizeFilename, resolveJournalSubject,
  validateSourceName, validateDisplayName,
} from '../src/journal-import.js';
import {
  HttpError, requireThat, identifier, textField, sha256Hex, academicYearField,
  requireHeadteacher, subjectKey, SUBJECT_MAP,
} from './school-policy.mjs';

const values = obj => Object.values(obj || {});

async function matchJournalTeacher(service, ctx, { teacherName, classId, subject, group, updates, now }) {
  if (!teacherName) return null;
  const normTeacher = name => foldedNameKey(String(name || '').normalize('NFKC'));
  const targetName = normTeacher(teacherName);
  const targetSubKey = subjectKey(subject);
  const [members, allAssignments] = await Promise.all([
    service.adapter.get(`${ctx.root}/members`),
    service.adapter.get(`${ctx.root}/assignments`),
  ]);
  const candidates = values(members).filter(m =>
    m && m.role === 'teacher' && m.status === 'active' && m.approved === true &&
    normTeacher(m.name) === targetName &&
    subjectKey(m.subject) === targetSubKey
  );
  if (candidates.length === 0) {
    const recId = service.uuid();
    updates[`${ctx.root}/teacherRecommendations/${recId}`] = {
      id: recId,
      teacherName,
      classId,
      subject,
      group,
      createdAt: now,
      createdBy: service.uid,
    };
    return 'recommended';
  }
  if (candidates.length > 1) return 'ambiguous';
  const teacher = candidates[0];
  const aid = `${teacher.uid}_${key(classId)}`;
  const activeAssignments = values(allAssignments).filter(a => a && a.active && a.id !== aid);
  const scopeConflict = activeAssignments.find(a =>
    a.classId === classId && subjectKey(a.subject) === targetSubKey && (
      a.group === null || group === null || a.group === 'both' || group === 'both' || a.group === group
    )
  );
  if (scopeConflict) return 'scope-conflict';
  const existing = (allAssignments || {})[aid] || null;
  if (existing && existing.active && subjectKey(existing.subject) === targetSubKey && existing.group === group) {
    return 'already-assigned';
  }
  const [gradeStr, letter] = classId.split('_');
  const className = `${gradeStr} ${letter}`;
  updates[`${ctx.root}/assignments/${aid}`] = {
    id: aid,
    teacherUid: teacher.uid,
    teacherName: teacher.name,
    classId,
    classKey: key(classId),
    className,
    subject,
    group,
    weekday: existing?.weekday || 1,
    start: existing?.start || '08:00',
    end: existing?.end || '08:45',
    room: existing?.room || '',
    meetings: existing?.meetings || {},
    active: true,
    revision: (existing?.revision || 0) + 1,
    updatedAt: now,
  };
  return 'assigned';
}

export async function reviewSchoolJournalImport(service, data = {}) {
  const ctx = await service.context();
  requireHeadteacher(ctx.member);
  const settings = (await service.adapter.get(`${ctx.root}/settings`)) || {};
  const selectedYear = settings.academicYear || '2026-2027';
  const yearId = academicYearField(data.yearId || selectedYear);
  requireThat(yearId === selectedYear, `Journal academic year (${yearId}) does not match selected year (${selectedYear}).`, 400);

  const files = Array.isArray(data.files) ? data.files : [];
  requireThat(files.length >= 1 && files.length <= 8, 'Review 1–8 journal files at a time.', 400);

  const [allClasses, allStudents, receipts, filenames] = await Promise.all([
    service.adapter.get(`${ctx.root}/classes`),
    service.adapter.get(`${ctx.root}/students`),
    service.adapter.get(`${ctx.root}/journalImportReceipts/${yearId}`),
    service.adapter.get(`${ctx.root}/journalImportFilenames/${yearId}`),
  ]);

  const results = [];
  for (const f of files) {
    const filename = textField(f.filename, 240, true, 'filename');
    const classId = identifier(f.classId, 'class ID');
    requireThat(/^(1[01]|[1-9])_[A-L]$/.test(classId), 'Invalid journal class ID.', 400);
    const digest = String(f.digest || '').trim().toLowerCase();
    requireThat(/^[0-9a-f]{64}$/.test(digest), 'Invalid file SHA-256 digest.', 400);
    const group = f.group === null || f.group === undefined || f.group === '' ? null : Number(f.group);
    const subjectLabel = f.subject || SUBJECT_MAP[f.subjectId] || '';
    try {
      resolveJournalSubject(subjectLabel, group);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    const teacherName = f.teacherName ? textField(f.teacherName, 150, false, 'teacher name') : null;

    const klass = (allClasses || {})[key(classId)] || null;
    const classStatus = !klass ? 'missing' : (klass.active !== false ? 'active' : 'inactive');
    const receipt = (receipts || {})[digest] || null;
    const alreadyImported = Boolean(receipt);
    const fnKey = await sha256Hex(normalizeFilename(filename));
    const fnHistory = (filenames || {})[fnKey] || null;
    const previousDigest = fnHistory && fnHistory.lastDigest && fnHistory.lastDigest !== digest ? fnHistory.lastDigest : null;
    const teacherPending = Boolean(
      receipt && !receipt.teacherName && teacherName && receipt.actorUid === service.uid && classStatus === 'active'
    );

    const existingStudents = values(allStudents)
      .filter(s => s && s.active !== false && s.officialGroupId === classId)
      .map(s => ({
        id: s.id,
        name: s.name,
        sourceName: s.sourceName || s.name,
        groups: s.groups || {},
      }));

    results.push({
      filename,
      classId,
      digest,
      classStatus,
      alreadyImported,
      previousDigest,
      teacherPending,
      existingStudents,
    });
  }
  return { yearId, files: results };
}

export async function importSchoolJournalStudents(service, data = {}) {
  const ctx = await service.context();
  requireHeadteacher(ctx.member);
  const settings = (await service.adapter.get(`${ctx.root}/settings`)) || {};
  const selectedYear = settings.academicYear || '2026-2027';
  const yearId = academicYearField(data.yearId || selectedYear);
  requireThat(yearId === selectedYear, `Journal academic year (${yearId}) does not match selected year (${selectedYear}).`, 400);

  const requestId = identifier(data.requestId, 'request ID');
  const filename = textField(data.filename, 240, true, 'filename');
  requireThat(!/[/\\\u0000-\u001f]/.test(filename), 'Invalid filename.', 400);
  const classId = identifier(data.classId, 'class ID');
  const classMatch = /^(1[01]|[1-9])_([A-L])$/.exec(classId);
  requireThat(Boolean(classMatch), 'Invalid journal class ID.', 400);
  const grade = Number(classMatch[1]);
  const letter = classMatch[2];
  const displayClassName = `${grade} ${letter}`;

  const group = data.group === null || data.group === undefined || data.group === '' ? null : Number(data.group);
  const subjectLabel = data.subject || SUBJECT_MAP[data.subjectId] || '';
  let resolvedSubject;
  try {
    resolvedSubject = resolveJournalSubject(subjectLabel, group);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  const { subject, subjectId } = resolvedSubject;

  const digest = String(data.digest || '').trim().toLowerCase();
  requireThat(/^[0-9a-f]{64}$/.test(digest), 'Invalid file SHA-256 digest.', 400);
  const teacherName = data.teacherName ? textField(data.teacherName, 150, false, 'teacher name') : null;

  let entries;
  if (Array.isArray(data.students)) {
    entries = data.students.map(item => ({
      sourceName: String(item?.sourceName ?? '').trim().replace(/\s+/gu, ' '),
      displayName: String(item?.displayName ?? item?.name ?? '').trim().replace(/\s+/gu, ' '),
    }));
  } else if (typeof data.names === 'string') {
    entries = data.names.split(/\r?\n/).map(n => n.trim().replace(/\s+/gu, ' ')).filter(Boolean)
      .map(n => ({ sourceName: n, displayName: n }));
  } else {
    throw new HttpError(400, 'Provide 1–100 student entries to import.');
  }
  requireThat(entries.length >= 1 && entries.length <= 100, 'Import 1–100 students per journal file.', 400);
  for (const entry of entries) {
    const srcErr = validateSourceName(entry.sourceName);
    if (srcErr) throw new HttpError(400, srcErr);
    const dispErr = Array.isArray(data.students)
      ? validateDisplayName(entry.displayName)
      : validateSourceName(entry.displayName);
    if (dispErr) throw new HttpError(400, dispErr);
  }

  const filenameKey = await sha256Hex(normalizeFilename(filename));
  const signature = await sha256Hex(JSON.stringify({
    filenameKey,
    classId,
    subjectId,
    group,
    students: entries,
  }));

  const receiptPath = `${ctx.root}/journalImportReceipts/${yearId}/${digest}`;
  const fnHistoryPath = `${ctx.root}/journalImportFilenames/${yearId}/${filenameKey}`;
  const classPath = `${ctx.root}/classes/${key(classId)}`;
  const limitsPath = `${ctx.root}/importLimits`;

  const [receipt, fnHistory, klass, allStudents, allEnrollments, limits] = await Promise.all([
    service.adapter.get(receiptPath),
    service.adapter.get(fnHistoryPath),
    service.adapter.get(classPath),
    service.adapter.get(`${ctx.root}/students`),
    service.adapter.get(`${ctx.root}/classStudents`),
    service.adapter.get(limitsPath),
  ]);

  const now = service.now();
  const today = service.today();

  if (receipt) {
    if (
      receipt.actorUid === service.uid &&
      receipt.requestId === requestId &&
      (receipt.teacherName || null) === teacherName &&
      receipt.signature === signature
    ) {
      return { ...receipt.result, idempotentRetry: true };
    }
    if (
      !receipt.teacherName &&
      teacherName &&
      receipt.actorUid === service.uid &&
      receipt.signature === signature
    ) {
      requireThat(Boolean(klass && klass.active !== false), 'Destination class must be active for teacher update.', 409);
      const updates = {};
      const teacherStatus = await matchJournalTeacher(service, ctx, { teacherName, classId, subject, group, updates, now });
      const replayResult = {
        teacherOnly: true,
        count: 0,
        skipped: entries.length,
        createdClass: false,
        teacherStatus,
      };
      updates[receiptPath] = {
        ...receipt,
        teacherName,
        teacherStatus,
        updatedAt: now,
      };
      const auditId = service.uuid();
      updates[`${ctx.root}/auditEvents/${auditId}`] = {
        id: auditId,
        actorUid: service.uid,
        action: 'students.importJournal.teacherOnly',
        path: receiptPath,
        before: { teacherName: null },
        after: { teacherName, teacherStatus },
        createdAt: now,
      };
      await service.adapter.update(updates);
      return replayResult;
    }
    throw new HttpError(409, 'This journal file has already been imported.', 'already-imported');
  }

  if (fnHistory && fnHistory.lastDigest && fnHistory.lastDigest !== digest) {
    requireThat(
      data.confirmExistingFilename === true && data.previousDigest === fnHistory.lastDigest,
      'This filename was previously imported with different bytes. Refresh review and confirm.',
      409,
      'filename-changed',
    );
  }

  const seenSourceInFile = new Set();
  const seenDisplayInFile = new Set();
  let hasRepeatedInFile = false;
  for (const entry of entries) {
    const sk = rosterNameKey(entry.sourceName);
    const dk = rosterNameKey(entry.displayName);
    if (seenSourceInFile.has(sk) || seenDisplayInFile.has(dk)) {
      hasRepeatedInFile = true;
      break;
    }
    seenSourceInFile.add(sk);
    seenDisplayInFile.add(dk);
  }
  if (hasRepeatedInFile) {
    requireThat(data.confirmRepeatedNames === true, 'Confirm repeated student names before importing.', 400, 'repeated-names');
  }

  if (klass && klass.active === false) {
    throw new HttpError(409, 'Destination class is inactive.', 'class-inactive');
  }
  if (klass && klass.active !== false) {
    requireThat(data.confirmExistingClass === true, 'Destination class already exists. Confirm adding students to it.', 409, 'existing-class');
  }

  const classEnrollments = values(allEnrollments).filter(e => e && e.classId === classId);
  if (classEnrollments.length >= 300) {
    throw new HttpError(413, 'Existing class exceeds the 300 enrollment record limit.', 'roster-too-large');
  }

  const prevLim = limits || {};
  const in60s = prevLim.minWindowStart && (now - prevLim.minWindowStart) < 60_000;
  const minFiles = (in60s ? prevLim.minFiles : 0) + 1;
  const minNames = (in60s ? prevLim.minNames : 0) + entries.length;
  requireThat(minFiles <= 16 && minNames <= 400, 'Import rate limit reached (max 16 files / 400 names per minute). Wait a minute and try again.', 429, 'rate-limit-minute');

  const in24h = prevLim.dayWindowStart && (now - prevLim.dayWindowStart) < 86_400_000;
  const dayFiles = (in24h ? prevLim.dayFiles : 0) + 1;
  const dayNames = (in24h ? prevLim.dayNames : 0) + entries.length;
  requireThat(dayFiles <= 100 && dayNames <= 1500, 'Daily import limit reached (max 100 files / 1,500 names per 24 hours).', 429, 'rate-limit-day');

  const activeStudentIdsInClass = new Set(
    classEnrollments
      .filter(e => e.active !== false && (!e.academicYear || e.academicYear === yearId))
      .map(e => e.studentId)
  );
  const existingSnapshotKeys = new Set();
  for (const s of values(allStudents)) {
    if (!s || s.active === false || s.officialGroupId !== classId) continue;
    if (classEnrollments.length && !activeStudentIdsInClass.has(s.id)) continue;
    existingSnapshotKeys.add(rosterNameKey(s.sourceName || s.name));
  }

  const updates = {};
  let createdClass = false;
  if (!klass) {
    createdClass = true;
    updates[classPath] = {
      id: classId,
      name: displayClassName,
      grade,
      letter,
      subject,
      split: group !== null,
      active: true,
      revision: 1,
      updatedAt: now,
    };
  }

  let count = 0;
  let skipped = 0;
  for (const entry of entries) {
    const srcKey = rosterNameKey(entry.sourceName);
    if (existingSnapshotKeys.has(srcKey)) {
      skipped += 1;
      continue;
    }
    const id = `ST-${classId}-${service.uuid().replaceAll('-', '').slice(0, 8)}`;
    const sk = key(id);
    const groups = group !== null ? { [subjectId]: group } : {};
    const student = {
      id,
      name: entry.displayName,
      sourceName: entry.sourceName,
      officialGroupId: classId,
      classKey: key(classId),
      groups,
      active: true,
      revision: 1,
      updatedAt: now,
    };
    const eid = service.uuid();
    const enrollment = {
      id: eid,
      classId,
      classKey: key(classId),
      academicYear: yearId,
      studentId: id,
      studentKey: sk,
      joinedOn: today,
      leftOn: '',
      active: true,
      revision: 1,
      updatedAt: now,
    };
    const histId = service.uuid();
    updates[`${ctx.root}/students/${sk}`] = student;
    updates[`${ctx.root}/classStudents/${eid}`] = enrollment;
    updates[`${ctx.root}/enrollmentHistory/${histId}`] = {
      id: histId,
      enrollmentId: eid,
      studentId: id,
      classId,
      academicYear: yearId,
      action: 'journal-import',
      joinedOn: today,
      createdAt: now,
      actorUid: service.uid,
    };
    count += 1;
  }

  const teacherStatus = await matchJournalTeacher(service, ctx, { teacherName, classId, subject, group, updates, now });

  const result = {
    count,
    skipped,
    createdClass,
    ...(teacherStatus ? { teacherStatus } : {}),
  };

  updates[receiptPath] = {
    digest,
    filename,
    filenameKey,
    classId,
    subjectId,
    subject,
    group,
    yearId,
    actorUid: service.uid,
    requestId,
    signature,
    teacherName,
    teacherStatus: teacherStatus || null,
    result,
    createdAt: now,
    updatedAt: now,
  };

  updates[fnHistoryPath] = {
    filenameKey,
    filename,
    lastDigest: digest,
    yearId,
    updatedAt: now,
  };

  updates[limitsPath] = {
    minWindowStart: in60s ? prevLim.minWindowStart : now,
    minFiles,
    minNames,
    dayWindowStart: in24h ? prevLim.dayWindowStart : now,
    dayFiles,
    dayNames,
    updatedAt: now,
  };

  const auditId = service.uuid();
  updates[`${ctx.root}/auditEvents/${auditId}`] = {
    id: auditId,
    actorUid: service.uid,
    action: 'students.importJournal',
    path: `${ctx.root}/students`,
    before: null,
    after: { classId, yearId, subject, group, filename, digest, count, skipped, createdClass, teacherStatus },
    createdAt: now,
  };

  await service.adapter.update(updates);
  return result;
}
