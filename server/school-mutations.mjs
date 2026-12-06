// Scoped teaching mutations for School-Managed Mode (logs, checklists, assessments, marks, ФО).
import { DEFAULT_GRADING_POLICY, isNumericScore } from '../src/grading-rules.js';
import { key, meetingKey, normalizeSessionKey, termKey } from '../src/data-model.js';
import {
  HttpError, requireThat, identifier, textField,
  coversTeachingGroup, authorizeScope, authorizePeriod,
  validateAssessmentInput, validateScoreArray, subjectKey,
} from './school-policy.mjs';

const values = obj => Object.values(obj || {});

export function unpackAssessment(a, allowedStudentIds = null) {
  const parts = Array.isArray(a.parts)
    ? a.parts
    : Object.entries(a.parts || {}).sort((x, y) => Number(x[0]) - Number(y[0])).map(([, p]) => p);
  const marks = {};
  for (const entry of values(a.marks)) {
    if (!entry?.studentId) continue;
    if (allowedStudentIds && !allowedStudentIds.has(entry.studentId)) continue;
    marks[entry.studentId] = Array.from({ length: parts.length }, (_, idx) => {
      const val = entry.scores?.[idx] ?? entry.scores?.[String(idx)];
      return typeof val === 'number' && Number.isFinite(val) ? val : null;
    });
  }
  return { ...a, parts, marks };
}

export async function runSchoolMutation(service, action, fields = {}) {
  const ctx = await service.context();
  requireThat(Boolean(ctx), 'School membership is required.', 403);
  const isAdmin = ctx.member.role === 'headteacher';
  const settings = { ...DEFAULT_GRADING_POLICY, ...(await service.adapter.get(`${ctx.root}/settings`)) };
  const now = service.now();

  const getAssignment = async classId => {
    if (isAdmin) return null;
    return service.adapter.get(`${ctx.root}/assignments/${service.uid}_${key(classId)}`);
  };

  if (action === 'saveLog' || action === 'editLog') {
    const i = fields.log || {};
    const classId = identifier(i.classId, 'class ID');
    const assignment = await getAssignment(classId);
    authorizeScope(ctx.member, assignment, classId);
    const date = textField(i.date, 10, true, 'date');
    requireThat(/^\d{4}-\d{2}-\d{2}$/.test(date), 'Invalid lesson date.', 400);
    const sessionKey = normalizeSessionKey(i.sessionKey);
    const id = meetingKey(classId, date, sessionKey);
    const path = `${ctx.root}/lessonLogs/${id}`;
    const old = await service.adapter.get(path);
    const klass = await service.adapter.get(`${ctx.root}/classes/${key(classId)}`);
    const next = {
      classId, classKey: key(classId), date,
      ...(sessionKey ? { sessionKey } : {}),
      className: old?.className || klass?.name || classId,
      subject: old?.subject || assignment?.subject || klass?.subject || 'Subject',
      start: old?.start || i.start || assignment?.start || '08:00',
      end: old?.end || i.end || assignment?.end || '08:45',
      room: old?.room || assignment?.room || '',
      notes: textField(i.notes ?? '', 5000, false, 'notes'),
      rating: Number.isInteger(Number(i.rating)) && Number(i.rating) >= 0 && Number(i.rating) <= 5 ? Number(i.rating) : 0,
      lessonType: textField(i.lessonType || 'Lesson', 60, true, 'lesson type'),
      lessonStatus: textField(i.lessonStatus || 'Done', 40, true, 'lesson status'),
      unit: textField(i.unit ?? old?.unit ?? '', 120, false, 'unit'),
      lessonTitle: textField(i.lessonTitle ?? old?.lessonTitle ?? '', 200, false, 'lesson title'),
      nextClassNotes: textField(i.nextClassNotes ?? old?.nextClassNotes ?? '', 2000, false, 'next class notes'),
      revision: (old?.revision || 0) + 1,
      updatedAt: now,
    };
    await service.adapter.set(path, next);
    await service.audit(
      ctx.schoolId,
      old ? 'lesson.update' : 'lesson.create',
      path,
      old ? { lessonStatus: old.lessonStatus, rating: old.rating } : null,
      { lessonStatus: next.lessonStatus, rating: next.rating },
      { actorName: ctx.member.name, actorRole: ctx.member.role, entity: 'lesson', summary: `${old ? 'Updated' : 'Saved'} lesson for ${next.className} on ${date}${sessionKey ? ` (session ${sessionKey})` : ''}` },
    );
    return next;
  }

  if (action === 'saveChecklist') {
    const i = fields.checklist || {};
    const classId = identifier(i.classId, 'class ID');
    const assignment = await getAssignment(classId);
    authorizeScope(ctx.member, assignment, classId);
    const date = textField(i.date, 10, true, 'date');
    const sessionKey = normalizeSessionKey(i.sessionKey);
    const id = meetingKey(classId, date, sessionKey);
    const path = `${ctx.root}/attendanceChecklists/${id}`;
    const old = await service.adapter.get(path);
    const allStudents = (await service.adapter.get(`${ctx.root}/students`)) || {};
    const merged = { ...(old?.records || {}) };
    const diffs = [];
    for (const r of (i.records || [])) {
      const sk = key(r.studentId);
      const s = allStudents[sk];
      requireThat(Boolean(s), 'Student not found.', 400);
      if (!isAdmin) {
        const sg = s.groups?.[subjectKey(assignment.subject)] ?? null;
        requireThat(coversTeachingGroup(assignment.group, sg), 'Student is outside your assigned group.', 403);
      }
      requireThat(['present', 'absent', 'late', 'excused'].includes(r.attendance) && [-1, 0, 1].includes(r.participation), 'Invalid attendance or participation.', 400);
      const nextRec = {
        studentId: s.id, studentName: s.name,
        attendance: r.attendance,
        participation: ['absent', 'excused'].includes(r.attendance) ? 0 : r.participation,
        note: textField(r.note ?? '', 300, false, 'student note'),
      };
      const prevRec = old?.records?.[sk];
      if (!prevRec) {
        if (nextRec.attendance !== 'present' || nextRec.participation !== 0) {
          diffs.push(`${s.name}: ${nextRec.attendance}(${nextRec.participation})`);
        }
      } else if (prevRec.attendance !== nextRec.attendance || prevRec.participation !== nextRec.participation || prevRec.note !== nextRec.note) {
        diffs.push(`${s.name}: ${prevRec.attendance}(${prevRec.participation})->${nextRec.attendance}(${nextRec.participation})`);
      }
      merged[sk] = nextRec;
    }
    const next = {
      schemaVersion: 1, classId, classKey: key(classId), lessonDate: date, date,
      ...(sessionKey ? { sessionKey } : {}),
      records: merged, revision: (old?.revision || 0) + 1, updatedAt: now,
      classInfo: old?.classInfo || { id: classId, name: assignment?.className || classId, subject: assignment?.subject || '', start: assignment?.start || '08:00', end: assignment?.end || '08:45', room: assignment?.room || '' },
    };
    await service.adapter.set(path, next);
    await service.audit(
      ctx.schoolId,
      old ? 'attendance.update' : 'attendance.create',
      path,
      old ? { recordCount: values(old.records).length } : null,
      { recordCount: values(merged).length, changes: diffs.slice(0, 25) },
      { actorName: ctx.member.name, actorRole: ctx.member.role, entity: 'attendance', summary: `${old ? 'Updated' : 'Saved'} attendance for ${next.classInfo.name} on ${date}${sessionKey ? ` (session ${sessionKey})` : ''} (${values(merged).length} students)` },
    );
    return { classId, date, sessionKey, revision: next.revision, updatedAt: now, recordCount: values(merged).length, storage: 'school-rtdb', checklist: { ...next, records: values(merged) } };
  }

  if (action === 'saveAssessment') {
    const i = fields.assessment || {};
    const classId = identifier(i.classId, 'class ID');
    const assignment = await getAssignment(classId);
    authorizeScope(ctx.member, assignment, classId);
    if (!isAdmin) {
      requireThat(settings.allowTeacherAssessmentDefs !== false, 'Only the School Admin can create or edit СОР/СОЧ definitions.', 403);
    }
    const parsed = validateAssessmentInput(i, settings);
    authorizePeriod(ctx.member, settings, parsed.term);
    const id = i.id ? identifier(i.id, 'assessment ID') : 'AS-' + service.uuid().replaceAll('-', '').slice(0, 12);
    const ak = key(id);
    const path = `${ctx.root}/assessments/${ak}`;
    const old = await service.adapter.get(path);
    const partsObj = Object.fromEntries(parsed.parts.map((p, idx) => [String(idx), p]));
    const existingMarks = old?.marks || {};
    for (const entry of values(existingMarks)) {
      for (const [idxStr, val] of Object.entries(entry?.scores || {})) {
        if (!partsObj[idxStr] || !isNumericScore(val, partsObj[idxStr].max)) {
          throw new HttpError(400, 'Existing marks do not fit the updated assessment parts.');
        }
      }
    }
    const next = {
      id, classId, classKey: key(classId),
      academicYear: i.academicYear || old?.academicYear || settings.academicYear || '2026-2027',
      term: parsed.term, type: parsed.type, name: parsed.name, date: parsed.date,
      parts: partsObj, marks: existingMarks, active: true,
      revision: (old?.revision || 0) + 1, updatedAt: now,
    };
    await service.adapter.set(path, next);
    await service.audit(ctx.schoolId, 'assessment.save', path, old, { name: next.name, type: next.type, term: next.term });
    return unpackAssessment(next);
  }

  if (action === 'saveAssessmentRow') {
    const id = identifier(fields.assessmentId, 'assessment ID');
    const ak = key(id);
    const path = `${ctx.root}/assessments/${ak}`;
    const old = await service.adapter.get(path);
    requireThat(Boolean(old), 'Assessment not found.', 404);
    const assignment = await getAssignment(old.classId);
    authorizeScope(ctx.member, assignment, old.classId);
    authorizePeriod(ctx.member, settings, old.term);
    if (fields.expectedRevision !== undefined && (old.revision || 0) !== fields.expectedRevision) {
      throw new HttpError(409, 'Assessment changed elsewhere. Refresh before saving.');
    }
    const sk = key(fields.studentId);
    const student = await service.adapter.get(`${ctx.root}/students/${sk}`);
    requireThat(Boolean(student), 'Student not found.', 404);
    if (!isAdmin) {
      const sg = student.groups?.[subjectKey(assignment.subject)] ?? null;
      requireThat(coversTeachingGroup(assignment.group, sg), 'Student is outside your assigned group.', 403);
    }
    const parts = Object.entries(old.parts || {}).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, p]) => p);
    const scoresObj = validateScoreArray(fields.scores, parts);
    const nextMarks = { ...(old.marks || {}) };
    if (Object.keys(scoresObj).length) nextMarks[sk] = { studentId: student.id, scores: scoresObj };
    else delete nextMarks[sk];
    const next = { ...old, marks: nextMarks, revision: (old.revision || 0) + 1, updatedAt: now };
    await service.adapter.set(path, next);
    await service.audit(ctx.schoolId, 'mark.save', `${path}/marks/${sk}`, old.marks?.[sk] || null, nextMarks[sk] || null, { actorName: ctx.member.name, actorRole: ctx.member.role, entity: 'grades', summary: `Updated ${old.name} mark for ${student.name}` });
    return { assessment: unpackAssessment(next), revision: next.revision, updatedAt: now };
  }

  if (action === 'saveFormativeMark') {
    const classId = identifier(fields.classId, 'class ID');
    const assignment = await getAssignment(classId);
    authorizeScope(ctx.member, assignment, classId);
    const term = Number(fields.term ?? settings.currentTerm ?? 1);
    authorizePeriod(ctx.member, settings, term);
    const academicYear = fields.academicYear || settings.academicYear || '2026-2027';
    const sk = key(fields.studentId);
    const student = await service.adapter.get(`${ctx.root}/students/${sk}`);
    requireThat(Boolean(student), 'Student not found.', 404);
    if (!isAdmin) {
      const sg = student.groups?.[subjectKey(assignment.subject)] ?? null;
      requireThat(coversTeachingGroup(assignment.group, sg), 'Student is outside your assigned group.', 403);
    }
    const tk = termKey(classId, academicYear, term);
    const path = `${ctx.root}/termFormative/${tk}`;
    const old = await service.adapter.get(path);
    if (fields.expectedRevision !== undefined && (old?.revision || 0) !== fields.expectedRevision) {
      throw new HttpError(409, 'Formative marks changed elsewhere. Refresh before saving.');
    }
    const nextRecords = { ...(old?.records || {}) };
    if (fields.score === null || fields.score === '' || fields.score === undefined) {
      delete nextRecords[sk];
    } else {
      const num = Number(fields.score);
      requireThat(isNumericScore(num, settings.foMax), `ФО mark must be between 0 and ${settings.foMax}.`, 400);
      nextRecords[sk] = { studentId: student.id, score: num };
    }
    const next = {
      classId, classKey: key(classId), academicYear, term,
      records: nextRecords, revision: (old?.revision || 0) + 1, updatedAt: now,
    };
    await service.adapter.set(path, next);
    await service.audit(ctx.schoolId, 'formative.save', `${path}/records/${sk}`, old?.records?.[sk] || null, nextRecords[sk] || null, { actorName: ctx.member.name, actorRole: ctx.member.role, entity: 'grades', summary: `Updated Term ${term} ФО for ${student.name}` });
    return { ...next, scores: Object.fromEntries(values(nextRecords).map(r => [r.studentId, r.score])) };
  }

  throw new HttpError(400, `Unsupported school action: ${action}`);
}
