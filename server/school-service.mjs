// School-Managed Mode service operating on DashFirebase RTDB (teachingDashboard/v1/schools/{schoolId}).
// Enforces Admin-only structure, Admin-defined timetables, Admin-issued teacher credentials,
// and strict Group 1 / Group 2 isolation for Managed Teachers.

import { DEFAULT_GRADING_POLICY, normalizePolicy } from '../src/grading-rules.js';
import { key, termKey } from '../src/data-model.js';
import {
  HttpError, requireThat, identifier, textField, passwordField, usernameField,
  normalizeSchoolNumber, sha256Hex, schoolRegistryKey, academicYearField,
  activeMember, requireHeadteacher, validTeachingGroup, coversTeachingGroup,
  authorizeScope, subjectKey,
} from './school-policy.mjs';
import { reviewSchoolJournalImport, importSchoolJournalStudents } from './school-journal-import.mjs';
import { unpackAssessment, runSchoolMutation } from './school-mutations.mjs';

const values = obj => Object.values(obj || {});
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeMeetings(raw) {
  const list = Array.isArray(raw) ? raw : [];
  requireThat(list.length <= 28, 'A class can have at most 28 weekly meetings.', 400);
  const parsed = list.map((m) => {
    const day = Number(m.weekday);
    requireThat(Number.isInteger(day) && day >= 1 && day <= 7, 'Invalid weekday.', 400);
    const start = String(m.start || '').trim();
    const end = String(m.end || '').trim();
    requireThat(TIME_RE.test(start) && TIME_RE.test(end) && start < end, 'Use HH:MM with end time after start time.', 400);
    return { weekday: day, start, end, room: textField(m.room ?? '', 120, false, 'room') };
  }).sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      if (parsed[i].weekday === parsed[j].weekday && parsed[i].start < parsed[j].end && parsed[i].end > parsed[j].start) {
        throw new HttpError(400, 'Two meetings on the same weekday cannot overlap.');
      }
    }
  }
  const map = {};
  const seenDays = new Set();
  for (const m of parsed) {
    const slotKey = seenDays.has(m.weekday) ? `${m.weekday}_${m.start.replace(':', '')}` : String(m.weekday);
    seenDays.add(m.weekday);
    map[slotKey] = m;
  }
  return map;
}

export class SchoolService {
  constructor(adapter, identity = null) {
    this.adapter = adapter;
    this.identity = identity;
    this.uid = identity?.uid || null;
  }

  now() { return this.adapter.now ? this.adapter.now() : Date.now(); }
  uuid() { return this.adapter.uuid ? this.adapter.uuid() : crypto.randomUUID(); }
  today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(this.now()));
  }

  schoolRoot(schoolId) { return `schools/${schoolId}`; }

  async audit(schoolId, action, path, before, after, meta = {}) {
    const id = this.uuid();
    const entity = meta.entity || (
      action.startsWith('mark.') || action.startsWith('formative.') || action.startsWith('assessment.') ? 'grades'
      : action.startsWith('attendance.') ? 'attendance'
      : action.startsWith('lesson.') ? 'lesson'
      : action.startsWith('student') || action.startsWith('transfer.') ? 'student'
      : 'structure'
    );
    await this.adapter.set(`${this.schoolRoot(schoolId)}/auditEvents/${id}`, {
      id,
      actorUid: this.uid,
      actorName: meta.actorName || this.identity?.name || this.identity?.email || this.uid || 'Staff',
      actorRole: meta.actorRole || this.identity?.role || 'staff',
      action,
      entity,
      ...(meta.summary ? { summary: String(meta.summary).slice(0, 300) } : {}),
      path,
      before: before ?? null,
      after: after ?? null,
      createdAt: this.now(),
    });
  }

  async listAuditLog({ entity = '', limit = 200 } = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const raw = (await this.adapter.get(`${ctx.root}/auditEvents`)) || {};
    const max = Math.max(1, Math.min(500, Number(limit) || 200));
    const filterEntity = String(entity || '').trim().toLowerCase();
    const events = values(raw)
      .filter((e) => {
        if (!filterEntity || filterEntity === 'all') return true;
        const derived = e.entity || (
          String(e.action || '').startsWith('mark.') || String(e.action || '').startsWith('formative.') || String(e.action || '').startsWith('assessment.') ? 'grades'
          : String(e.action || '').startsWith('attendance.') ? 'attendance'
          : String(e.action || '').startsWith('lesson.') ? 'lesson'
          : String(e.action || '').startsWith('student') || String(e.action || '').startsWith('transfer.') ? 'student'
          : 'structure'
        );
        return derived === filterEntity;
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, max);
    return { auditEvents: events };
  }

  async transferStudentClass(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const studentId = identifier(data.studentId, 'student ID');
    const toClassId = identifier(data.toClassId, 'destination class ID');
    const effectiveDate = data.effectiveDate ? textField(data.effectiveDate, 10, true, 'transfer date') : this.today();
    requireThat(/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate), 'Transfer date must use YYYY-MM-DD.', 400);
    const sk = key(studentId);
    const [student, toClass, allEnrollments] = await Promise.all([
      this.adapter.get(`${ctx.root}/students/${sk}`),
      this.adapter.get(`${ctx.root}/classes/${key(toClassId)}`),
      this.adapter.get(`${ctx.root}/classStudents`),
    ]);
    requireThat(Boolean(student) && student.active !== false, 'Student not found.', 404);
    requireThat(Boolean(toClass) && toClass.active !== false, 'Destination active class not found.', 404);
    requireThat(student.officialGroupId !== toClassId, 'Student is already in that class.', 400);

    const now = this.now();
    const updates = {};
    for (const e of values(allEnrollments)) {
      if (e.studentId === studentId && e.active) {
        requireThat(!e.joinedOn || effectiveDate >= e.joinedOn, `Transfer date cannot be earlier than enrollment start (${e.joinedOn}).`, 400);
        updates[`${ctx.root}/classStudents/${e.id}`] = { ...e, active: false, leftOn: effectiveDate, revision: (e.revision || 0) + 1, updatedAt: now };
      }
    }
    const nextStudent = {
      ...student,
      officialGroupId: toClassId,
      classKey: key(toClassId),
      previousGroupId: student.officialGroupId,
      transferredOn: effectiveDate,
      revision: (student.revision || 0) + 1,
      updatedAt: now,
    };
    const newEid = this.uuid();
    const newEnrollment = {
      id: newEid, classId: toClassId, classKey: key(toClassId),
      studentId, studentKey: sk, joinedOn: effectiveDate, leftOn: '',
      active: true, revision: 1, updatedAt: now,
    };
    updates[`${ctx.root}/students/${sk}`] = nextStudent;
    updates[`${ctx.root}/classStudents/${newEid}`] = newEnrollment;
    await this.adapter.update(updates);
    await this.audit(
      ctx.schoolId,
      'student.transferClass',
      `${ctx.root}/students/${sk}`,
      { classId: student.officialGroupId },
      { classId: toClassId, effectiveDate },
      { actorName: ctx.member.name, actorRole: ctx.member.role, entity: 'student', summary: `Moved ${student.name} from ${student.officialGroupId} to ${toClass.name} (${effectiveDate})` },
    );
    return { student: nextStudent, enrollment: newEnrollment };
  }

  async context(allowActivation = false) {
    requireThat(Boolean(this.uid), 'Sign in to continue.', 401);
    const link = await this.adapter.get(`userSchoolMap/${this.uid}`);
    if (!link?.schoolId) return null;
    const schoolId = link.schoolId;
    const root = this.schoolRoot(schoolId);
    const [school, member] = await Promise.all([
      this.adapter.get(`${root}/meta`),
      this.adapter.get(`${root}/members/${this.uid}`),
    ]);
    requireThat(school?.status === 'active', 'School access is suspended.', 403);
    activeMember(member);
    if (member.role === 'teacher') {
      const epoch = this.identity?.passwordEpoch;
      if (epoch !== undefined && epoch !== (member.initialPasswordAt ?? 0)) {
        throw new HttpError(401, 'Your password was reset by the School Admin. Please sign in again.');
      }
      if (!allowActivation) {
        requireThat(!member.mustChangePassword, 'Change your initial password before opening school records.', 428, 'must-change-password');
      }
    }
    return { schoolId, root, school, member };
  }

  async me() {
    const ctx = await this.context(true);
    return {
      identity: { uid: this.uid, email: this.identity?.email || '', name: this.identity?.name || '' },
      school: ctx?.school || null,
      member: ctx?.member || null,
    };
  }

  async registerSchool(data = {}) {
    requireThat(Boolean(this.uid), 'Sign in with Google to register a school.', 401);
    const provider = this.identity?.signInProvider;
    requireThat(provider === 'google.com' || provider === 'password', 'Headteachers register schools with Google.', 403);
    const existing = await this.adapter.get(`userSchoolMap/${this.uid}`);
    requireThat(!existing?.schoolId, 'This account is already linked to a school.', 409);

    const city = textField(data.city, 80, true, 'city');
    const schoolNumber = normalizeSchoolNumber(data.schoolNumber);
    requireThat(schoolNumber !== null, 'Enter a valid numeric school number.', 400);
    const regKey = await schoolRegistryKey(city, schoolNumber);
    const taken = await this.adapter.get(`schoolKeys/${regKey}`);
    requireThat(!taken?.schoolId, 'This school is already registered. Ask its headteacher for access.', 409);

    const name = textField(data.name, 150, true, 'school name');
    const teacherName = textField(data.teacherName || this.identity?.name || 'Headteacher', 150, true, 'headteacher name');
    const academicYear = academicYearField(data.academicYear || '2026-2027');
    const subject = textField(data.subject || 'English', 120, true, 'subject');
    const schoolId = 'SCH-' + this.uuid().replaceAll('-', '').slice(0, 12);
    const now = this.now();

    const meta = {
      id: schoolId, name, city, schoolNumber,
      headteacherUid: this.uid, status: 'active',
      createdAt: now, updatedAt: now,
    };
    const settings = {
      ...DEFAULT_GRADING_POLICY,
      academicYear,
      currentTerm: 1,
      schoolName: name,
      revision: 1,
      updatedAt: now,
    };
    const member = {
      uid: this.uid,
      name: teacherName,
      role: 'headteacher',
      subject,
      status: 'active',
      approved: true,
      mustChangePassword: false,
      initialPasswordAt: 0,
      createdAt: now,
      updatedAt: now,
    };

    const root = this.schoolRoot(schoolId);
    await this.adapter.update({
      [`${root}/meta`]: meta,
      [`${root}/settings`]: settings,
      [`${root}/members/${this.uid}`]: member,
      [`schoolKeys/${regKey}`]: { schoolId, city, schoolNumber },
      [`userSchoolMap/${this.uid}`]: { schoolId, role: 'headteacher', createdAt: now },
    });
    await this.audit(schoolId, 'school.register', root, null, { name, city, schoolNumber, academicYear });
    return { school: meta, settings, member };
  }

  async usernameLogin(data = {}) {
    const invalid = 'Check your school number, username, and password.';
    const enteredSchool = textField(data.schoolNumber ?? data.schoolId, 128, true, 'school number');
    const username = usernameField(data.username);
    const password = passwordField(data.password, 1);

    // Rate-limit per (school, username): 10 attempts per 60s
    const throttleKey = await sha256Hex(`${enteredSchool.toLowerCase()}|${username}`);
    const now = this.now();
    const prev = await this.adapter.get(`authThrottles/${throttleKey}`);
    const inWindow = prev && (now - prev.windowStart) < 60_000;
    requireThat(!inWindow || prev.attempts < 10, 'Too many sign-in attempts. Wait one minute.', 429);
    await this.adapter.set(`authThrottles/${throttleKey}`, {
      windowStart: inWindow ? prev.windowStart : now,
      attempts: inWindow ? prev.attempts + 1 : 1,
    });

    let schoolId = null;
    const schoolNumber = normalizeSchoolNumber(enteredSchool);
    if (schoolNumber !== null && data.city) {
      const rk = await schoolRegistryKey(textField(data.city, 80, true, 'city'), schoolNumber);
      schoolId = (await this.adapter.get(`schoolKeys/${rk}`))?.schoolId || null;
    } else if (schoolNumber !== null) {
      const allKeys = values(await this.adapter.get('schoolKeys')).filter(k => k?.schoolNumber === schoolNumber);
      if (allKeys.length > 1) {
        throw new HttpError(409, 'More than one school uses this number. Enter your city.', 'school-city-required');
      }
      schoolId = allKeys[0]?.schoolId || null;
    } else {
      schoolId = enteredSchool;
    }
    requireThat(Boolean(schoolId), invalid, 401);

    const aliasKey = `${schoolId}_${username}`;
    const alias = await this.adapter.get(`loginAliases/${aliasKey}`);
    requireThat(alias?.active === true && alias.uid && alias.email, invalid, 401);

    const root = this.schoolRoot(schoolId);
    const [school, member] = await Promise.all([
      this.adapter.get(`${root}/meta`),
      this.adapter.get(`${root}/members/${alias.uid}`),
    ]);
    requireThat(school?.status === 'active' && member?.status === 'active' && member.approved === true, 'School access is suspended.', 403);
    requireThat(member.role === 'teacher', 'School Admins sign in with Google.', 403);

    const verifiedUid = await this.adapter.verifyPassword(alias.email, password);
    requireThat(verifiedUid === alias.uid, invalid, 401);

    const customToken = await this.adapter.createCustomToken(alias.uid, {
      schoolId,
      role: 'teacher',
      passwordEpoch: member.initialPasswordAt ?? 0,
    });
    return { customToken, mustChangePassword: Boolean(member.mustChangePassword), schoolId };
  }

  async activateTeacher() {
    const ctx = await this.context(true);
    requireThat(Boolean(ctx), 'School membership is required.', 403);
    const path = `${ctx.root}/members/${this.uid}`;
    const updated = { ...ctx.member, mustChangePassword: false, updatedAt: this.now() };
    await this.adapter.set(path, updated);
    await this.audit(ctx.schoolId, 'teacher.activate', path, { mustChangePassword: ctx.member.mustChangePassword }, { mustChangePassword: false });
    return { ok: true, member: updated };
  }

  async saveSchoolSettings(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const old = (await this.adapter.get(`${ctx.root}/settings`)) || {};
    const p = normalizePolicy({ ...old, ...data });
    const currentTerm = Number(data.currentTerm ?? old.currentTerm ?? 1);
    requireThat(Number.isInteger(currentTerm) && currentTerm >= 1 && currentTerm <= p.termsCount, `Current term must be 1–${p.termsCount}.`, 400);
    const academicYear = data.academicYear ? academicYearField(data.academicYear) : (old.academicYear || '2026-2027');
    const schoolName = textField(data.schoolName ?? old.schoolName ?? ctx.school.name, 150, true, 'school name');
    const next = {
      ...p,
      academicYear,
      currentTerm,
      schoolName,
      revision: (old.revision || 0) + 1,
      updatedAt: this.now(),
    };
    await this.adapter.set(`${ctx.root}/settings`, next);
    await this.audit(ctx.schoolId, 'settings.update', `${ctx.root}/settings`, old, next);
    return { settings: next };
  }

  async createTeacher(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const name = textField(data.name, 150, true, 'teacher name');
    const username = usernameField(data.username);
    const subject = textField(data.subject, 120, true, 'subject');
    const password = passwordField(data.password, 8);
    const aliasKey = `${ctx.schoolId}_${username}`;
    const taken = await this.adapter.get(`loginAliases/${aliasKey}`);
    requireThat(!taken, 'This username is already taken in your school.', 409);

    const internalEmail = `${username}.${ctx.schoolId.toLowerCase()}@teacher.dashfirebase.local`;
    const createdUid = await this.adapter.createAuthUser({ email: internalEmail, password, displayName: name });
    const now = this.now();
    const member = {
      uid: createdUid, name, username, subject,
      role: 'teacher', status: 'active', approved: true,
      mustChangePassword: true, initialPasswordAt: now,
      createdAt: now, updatedAt: now,
    };
    await this.adapter.update({
      [`${ctx.root}/members/${createdUid}`]: member,
      [`loginAliases/${aliasKey}`]: { uid: createdUid, schoolId: ctx.schoolId, username, email: internalEmail, active: true },
      [`userSchoolMap/${createdUid}`]: { schoolId: ctx.schoolId, role: 'teacher', createdAt: now },
    });
    await this.audit(ctx.schoolId, 'teacher.create', `${ctx.root}/members/${createdUid}`, null, { name, username, subject });
    return { teacher: member, credentials: { schoolNumber: ctx.school.schoolNumber, schoolId: ctx.schoolId, username } };
  }

  async updateTeacher(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const teacherUid = identifier(data.teacherUid, 'teacher ID');
    requireThat(teacherUid !== this.uid, 'Headteacher cannot suspend or archive their own account.', 400);
    const path = `${ctx.root}/members/${teacherUid}`;
    const old = await this.adapter.get(path);
    requireThat(old && old.role === 'teacher', 'Teacher not found.', 404);
    const status = data.status ? (['active', 'suspended', 'archived'].includes(data.status) ? data.status : null) : old.status;
    requireThat(Boolean(status), 'Invalid teacher status.', 400);
    const next = {
      ...old,
      name: data.name !== undefined ? textField(data.name, 150, true, 'teacher name') : old.name,
      subject: data.subject !== undefined ? textField(data.subject, 120, true, 'subject') : old.subject,
      status,
      updatedAt: this.now(),
    };
    const updates = { [path]: next };
    if (old.username) {
      updates[`loginAliases/${ctx.schoolId}_${old.username}/active`] = status === 'active';
    }
    await this.adapter.update(updates);
    await this.audit(ctx.schoolId, 'teacher.update', path, old, next);
    return { teacher: next };
  }

  async resetTeacherPassword(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const teacherUid = identifier(data.teacherUid, 'teacher ID');
    const password = passwordField(data.password, 8);
    const path = `${ctx.root}/members/${teacherUid}`;
    const old = await this.adapter.get(path);
    requireThat(old && old.role === 'teacher', 'Teacher not found.', 404);
    await this.adapter.updateAuthPassword(teacherUid, password);
    const now = this.now();
    const next = { ...old, mustChangePassword: true, initialPasswordAt: now, updatedAt: now };
    await this.adapter.set(path, next);
    await this.audit(ctx.schoolId, 'teacher.resetPassword', path, { initialPasswordAt: old.initialPasswordAt }, { initialPasswordAt: now });
    return { teacher: next };
  }

  async saveSchoolClass(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const id = data.id ? identifier(data.id, 'class ID') : `CLS-${this.uuid().replaceAll('-', '').slice(0, 8)}`;
    const ck = key(id);
    const path = `${ctx.root}/classes/${ck}`;
    const old = await this.adapter.get(path);
    const name = textField(data.name, 120, true, 'class name');
    const subject = textField(data.subject || 'English', 120, true, 'subject');
    const split = Boolean(data.split);
    if (split) {
      requireThat(validTeachingGroup(1, subject), `${subject} does not support Group 1 / Group 2 splitting.`, 400);
    }
    const next = {
      id, name, subject, split,
      active: data.active !== undefined ? Boolean(data.active) : (old ? old.active : true),
      revision: (old?.revision || 0) + 1,
      updatedAt: this.now(),
    };
    await this.adapter.set(path, next);
    await this.audit(ctx.schoolId, old ? 'class.update' : 'class.create', path, old, next);
    return { schoolClass: next };
  }

  /**
   * Admin-only: Assign a Managed Teacher to a class + teaching group AND define their weekly timetable slots.
   */
  async assignTeacher(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const teacherUid = identifier(data.teacherUid, 'teacher ID');
    const classId = identifier(data.classId, 'class ID');
    const [teacher, klass, allAssignments] = await Promise.all([
      this.adapter.get(`${ctx.root}/members/${teacherUid}`),
      this.adapter.get(`${ctx.root}/classes/${key(classId)}`),
      this.adapter.get(`${ctx.root}/assignments`),
    ]);
    requireThat(teacher && teacher.role === 'teacher', 'Teacher not found.', 404);
    requireThat(klass && klass.active, 'Active class not found.', 404);

    const subject = textField(data.subject || klass.subject || teacher.subject, 120, true, 'subject');
    const group = data.group === '' || data.group === undefined ? null : data.group === 'both' ? 'both' : Number(data.group);
    requireThat(validTeachingGroup(group, subject), 'Choose a valid teaching group (Whole class, Group 1, Group 2, or Both).', 400);
    const active = data.active !== false;
    const meetings = active && Array.isArray(data.meetings) && data.meetings.length ? normalizeMeetings(data.meetings) : {};

    const aid = `${teacherUid}_${key(classId)}`;
    const list = values(allAssignments).filter(a => a && a.active && a.id !== aid);

    if (active) {
      // 1. Prevent overlapping teaching group scopes on the same class + subject
      const scopeConflict = list.find(a =>
        a.classId === classId && subjectKey(a.subject) === subjectKey(subject) && (
          a.group === null || group === null || a.group === 'both' || group === 'both' || a.group === group
        )
      );
      requireThat(!scopeConflict, 'Another teacher is already assigned to this class and group scope.', 409);

      // 2. Prevent overlapping weekly timetable slots for the same teacher
      const teacherSlots = list.filter(a => a.teacherUid === teacherUid);
      for (const m of values(meetings)) {
        for (const other of teacherSlots) {
          for (const om of values(other.meetings)) {
            if (m.weekday === om.weekday && m.start < om.end && m.end > om.start) {
              throw new HttpError(409, `Timetable overlaps with ${other.className || other.classId} (${om.start}–${om.end}).`);
            }
          }
        }
      }
    }

    const old = (allAssignments || {})[aid] || null;
    const first = values(meetings)[0] || { weekday: 1, start: '08:00', end: '08:45', room: '' };
    const next = {
      id: aid,
      teacherUid,
      teacherName: teacher.name,
      classId,
      classKey: key(classId),
      className: klass.name,
      subject,
      group,
      weekday: first.weekday,
      start: first.start,
      end: first.end,
      room: first.room || '',
      meetings,
      active,
      revision: (old?.revision || 0) + 1,
      updatedAt: this.now(),
    };
    await this.adapter.set(`${ctx.root}/assignments/${aid}`, next);
    await this.audit(ctx.schoolId, 'assignment.save', `${ctx.root}/assignments/${aid}`, old, next);
    return { assignment: next };
  }

  async studentsBatch(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const classId = identifier(data.classId, 'class ID');
    const klass = await this.adapter.get(`${ctx.root}/classes/${key(classId)}`);
    requireThat(klass && klass.active, 'Active class not found.', 404);
    const names = (Array.isArray(data.names) ? data.names : [])
      .map(n => String(n || '').trim()).filter(Boolean);
    requireThat(names.length >= 1 && names.length <= 100, 'Enter 1–100 student names.', 400);

    const now = this.now(), today = this.today(), updates = {}, added = [];
    const joinedOn = data.joinedOn ? textField(data.joinedOn, 10, true, 'enrollment date') : today;
    requireThat(/^\d{4}-\d{2}-\d{2}$/.test(joinedOn), 'Enrollment date must use YYYY-MM-DD.', 400);
    for (const rawName of names) {
      const name = textField(rawName, 150, true, 'student name');
      const id = `ST-${classId.replace(/[^a-zA-Z0-9_-]/g, '-')}-${this.uuid().replaceAll('-', '').slice(0, 8)}`;
      const sk = key(id);
      const student = { id, name, sourceName: name, officialGroupId: classId, classKey: key(classId), groups: {}, active: true, revision: 1, updatedAt: now };
      const eid = this.uuid();
      const enrollment = { id: eid, classId, classKey: key(classId), studentId: id, studentKey: sk, joinedOn, leftOn: '', active: true, revision: 1, updatedAt: now };
      updates[`${ctx.root}/students/${sk}`] = student;
      updates[`${ctx.root}/classStudents/${eid}`] = enrollment;
      added.push(student);
    }
    await this.adapter.update(updates);
    await this.audit(ctx.schoolId, 'students.batch', `${ctx.root}/students`, null, { classId, count: added.length });
    return { added };
  }

  async renameStudent(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const studentId = identifier(data.studentId, 'student ID');
    const name = textField(data.name, 150, true, 'student name');
    const sk = key(studentId);
    const path = `${ctx.root}/students/${sk}`;
    const old = await this.adapter.get(path);
    requireThat(old && old.active !== false, 'Student not found.', 404);
    const next = {
      ...old,
      name,
      sourceName: old.sourceName || old.name,
      revision: (old.revision || 0) + 1,
      updatedAt: this.now(),
    };
    await this.adapter.set(path, next);
    await this.audit(ctx.schoolId, 'student.rename', path, { name: old.name }, { name: next.name, sourceName: next.sourceName });
    return { student: next };
  }

  async reviewJournalImport(data = {}) {
    return reviewSchoolJournalImport(this, data);
  }

  async importJournalStudents(data = {}) {
    return importSchoolJournalStudents(this, data);
  }

  async groupStudent(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const studentId = identifier(data.studentId, 'student ID');
    const subject = textField(data.subject, 120, true, 'subject');
    const group = data.group === '' || data.group === null || data.group === undefined ? null : Number(data.group);
    requireThat(group === null || group === 1 || group === 2, 'Group must be 1, 2, or unassigned.', 400);
    const sk = key(studentId);
    const path = `${ctx.root}/students/${sk}`;
    const old = await this.adapter.get(path);
    requireThat(old && old.active !== false, 'Student not found.', 404);
    const nextGroups = { ...(old.groups || {}) };
    if (group === null) delete nextGroups[subjectKey(subject)];
    else nextGroups[subjectKey(subject)] = group;
    const next = { ...old, groups: nextGroups, revision: (old.revision || 0) + 1, updatedAt: this.now() };
    await this.adapter.set(path, next);
    await this.audit(ctx.schoolId, 'student.group', path, old.groups || {}, nextGroups);
    return { student: next };
  }

  async requestTransfer(data = {}) {
    const ctx = await this.context();
    requireThat(Boolean(ctx), 'School membership is required.', 403);
    const studentId = identifier(data.studentId, 'student ID');
    const toClassId = identifier(data.toClassId, 'destination class');
    const reason = textField(data.reason, 500, true, 'transfer reason');
    const student = await this.adapter.get(`${ctx.root}/students/${key(studentId)}`);
    requireThat(student && student.active !== false, 'Student not found.', 404);
    const id = 'TR-' + this.uuid().replaceAll('-', '').slice(0, 10);
    const transfer = {
      id, studentId, studentName: student.name,
      fromClassId: student.officialGroupId, toClassId,
      toGroup: data.toGroup ? Number(data.toGroup) : null,
      reason, status: 'pending',
      requestedBy: this.uid, requestedByName: ctx.member.name,
      createdAt: this.now(),
    };
    await this.adapter.set(`${ctx.root}/transfers/${id}`, transfer);
    return { transfer };
  }

  async decideTransfer(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const transferId = identifier(data.transferId, 'transfer ID');
    const decision = data.decision === 'approved' ? 'approved' : data.decision === 'rejected' ? 'rejected' : null;
    requireThat(Boolean(decision), 'Decision must be approved or rejected.', 400);
    const tPath = `${ctx.root}/transfers/${transferId}`;
    const transfer = await this.adapter.get(tPath);
    requireThat(transfer && transfer.status === 'pending', 'Pending transfer not found.', 404);

    const now = this.now(), today = this.today();
    const updates = {
      [tPath]: { ...transfer, status: decision, decidedBy: this.uid, decidedAt: now },
    };
    if (decision === 'approved') {
      const sk = key(transfer.studentId);
      const [student, enrollments] = await Promise.all([
        this.adapter.get(`${ctx.root}/students/${sk}`),
        this.adapter.get(`${ctx.root}/classStudents`),
      ]);
      requireThat(student, 'Student no longer exists.', 404);
      updates[`${ctx.root}/students/${sk}`] = {
        ...student, officialGroupId: transfer.toClassId, classKey: key(transfer.toClassId),
        groups: {}, revision: (student.revision || 0) + 1, updatedAt: now,
      };
      for (const e of values(enrollments)) {
        if (e.studentId === transfer.studentId && e.active) {
          updates[`${ctx.root}/classStudents/${e.id}`] = { ...e, active: false, leftOn: today, revision: (e.revision || 0) + 1, updatedAt: now };
        }
      }
      const eid = this.uuid();
      updates[`${ctx.root}/classStudents/${eid}`] = {
        id: eid, classId: transfer.toClassId, classKey: key(transfer.toClassId),
        studentId: transfer.studentId, studentKey: sk, joinedOn: today, leftOn: '', active: true, revision: 1, updatedAt: now,
      };
    }
    await this.adapter.update(updates);
    await this.audit(ctx.schoolId, `transfer.${decision}`, tPath, transfer, { status: decision });
    return { ok: true, status: decision };
  }

  /**
   * Returns a DashFirebase-compatible workspace payload scoped strictly to the caller's role & assignments.
   */
  async snapshot() {
    const ctx = await this.context();
    requireThat(Boolean(ctx), 'School membership is required.', 403);
    const data = (await this.adapter.get(ctx.root)) || {};
    const settings = { ...DEFAULT_GRADING_POLICY, ...(data.settings || {}) };
    const isAdmin = ctx.member.role === 'headteacher';
    const allAssignments = values(data.assignments).filter(a => a && a.active);
    const myAssignments = isAdmin ? allAssignments : allAssignments.filter(a => a.teacherUid === this.uid);
    const allowedClassIds = isAdmin
      ? new Set(values(data.classes).map(c => c.id))
      : new Set(myAssignments.map(a => a.classId));

    // Build timetable classes visible to this user
    const classes = values(data.classes)
      .filter(c => allowedClassIds.has(c.id))
      .map(c => {
        const assignment = myAssignments.find(a => a.classId === c.id);
        const meetingsMap = assignment?.meetings || {};
        const meetings = values(meetingsMap).sort((a, b) => a.weekday - b.weekday);
        const first = meetings[0] || { weekday: 1, start: '08:00', end: '08:45', room: '' };
        return {
          id: c.id,
          name: c.name,
          subject: assignment?.subject || c.subject,
          split: Boolean(c.split),
          assignedGroup: assignment ? assignment.group : null,
          teacherName: assignment?.teacherName || '',
          weekday: first.weekday,
          start: first.start,
          end: first.end,
          room: first.room || '',
          meetings,
          active: c.active !== false,
          revision: c.revision || 1,
        };
      });

    // Filter students strictly by assigned class AND teaching group for Managed Teachers
    const students = values(data.students).filter(s => {
      if (!s || s.active === false || !allowedClassIds.has(s.officialGroupId)) return false;
      if (isAdmin) return true;
      const assignment = myAssignments.find(a => a.classId === s.officialGroupId);
      if (!assignment) return false;
      const studentGroup = s.groups?.[subjectKey(assignment.subject)] ?? null;
      return coversTeachingGroup(assignment.group, studentGroup);
    });
    const allowedStudentIds = isAdmin ? null : new Set(students.map(s => s.id));

    const enrollments = values(data.classStudents).filter(e =>
      allowedClassIds.has(e.classId) && (!allowedStudentIds || allowedStudentIds.has(e.studentId))
    );
    const logs = values(data.lessonLogs).filter(l => allowedClassIds.has(l.classId));
    const checklists = values(data.attendanceChecklists)
      .filter(c => allowedClassIds.has(c.classId))
      .map(c => {
        const recs = values(c.records).filter(r => !allowedStudentIds || allowedStudentIds.has(r.studentId));
        return { ...c, date: c.lessonDate || c.date, records: recs, recordCount: recs.length, storage: 'school-rtdb' };
      });
    const assessments = values(data.assessments)
      .filter(a => allowedClassIds.has(a.classId) && a.active !== false)
      .map(a => unpackAssessment(a, allowedStudentIds));
    const termFormative = values(data.termFormative)
      .filter(tf => allowedClassIds.has(tf.classId))
      .map(tf => ({
        ...tf,
        scores: Object.fromEntries(
          values(tf.records)
            .filter(r => r?.studentId && typeof r.score === 'number' && (!allowedStudentIds || allowedStudentIds.has(r.studentId)))
            .map(r => [r.studentId, r.score])
        ),
      }));

    return {
      mode: isAdmin ? 'school-admin' : 'school-teacher',
      school: ctx.school,
      member: ctx.member,
      gradingSettings: settings,
      classes,
      students,
      archivedStudents: isAdmin ? values(data.archivedStudents) : [],
      enrollments,
      logs,
      archivedLogs: isAdmin ? values(data.archivedLessonLogs) : [],
      checklists,
      studentRecords: checklists.flatMap(c => c.records.map(r => ({ ...r, classId: c.classId, date: c.date, updatedAt: c.updatedAt }))),
      assessments,
      archivedAssessments: [],
      termFormative,
      assignments: isAdmin ? allAssignments : myAssignments,
      teachers: isAdmin ? values(data.members).filter(m => m.role === 'teacher') : [],
      transfers: isAdmin ? values(data.transfers) : values(data.transfers).filter(t => t.requestedBy === this.uid),
      auditEvents: isAdmin ? values(data.auditEvents).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 100) : [],
      timezone: 'Asia/Tashkent',
      meetingScheduleVersion: 1,
      studentArchiveVersion: 1,
      extendedAttendanceVersion: 1,
      lessonDetailsVersion: 1,
      gradingVersion: 1,
    };
  }

  /**
   * Admin-only: Returns combined whole-class Quarter Report data with all responsible teacher names.
   */
  async wholeClassReport(data = {}) {
    const ctx = await this.context();
    requireHeadteacher(ctx.member);
    const classId = identifier(data.classId, 'class ID');
    const schoolData = (await this.adapter.get(ctx.root)) || {};
    const klass = schoolData.classes?.[key(classId)];
    requireThat(Boolean(klass), 'Class not found.', 404);
    const settings = { ...DEFAULT_GRADING_POLICY, ...(schoolData.settings || {}) };
    const term = Number(data.term ?? settings.currentTerm ?? 1);
    const academicYear = data.academicYear || settings.academicYear || '2026-2027';
    const assignments = values(schoolData.assignments).filter(a => a && a.active && a.classId === classId);
    const responsibleTeachers = assignments.map(a => ({
      uid: a.teacherUid,
      name: a.teacherName,
      subject: a.subject,
      group: a.group,
    }));
    const students = values(schoolData.students).filter(s => s && s.active !== false && s.officialGroupId === classId)
      .sort((a, b) => a.name.localeCompare(b.name));
    const assessments = values(schoolData.assessments)
      .filter(a => a.classId === classId && Number(a.term) === term && a.active !== false)
      .map(a => unpackAssessment(a, null));
    const tf = schoolData.termFormative?.[termKey(classId, academicYear, term)];
    const formative = Object.fromEntries(values(tf?.records).filter(r => r?.studentId && typeof r.score === 'number').map(r => [r.studentId, r.score]));
    return {
      school: ctx.school,
      schoolClass: klass,
      academicYear,
      term,
      settings,
      responsibleTeachers,
      students,
      assessments,
      formative,
    };
  }

  /**
   * Scoped school mutations for Managed Teachers and Admins (logs, checklists, assessments, marks, ФО).
   */
  async mutate(action, fields = {}) {
    return runSchoolMutation(this, action, fields);
  }
}
