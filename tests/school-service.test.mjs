import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SchoolService } from '../server/school-service.mjs';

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

test('School-Managed Mode enforces Admin structure, teacher credentials, Group 1/2 isolation, and whole-class reports', async () => {
  const adapter = createMemoryAdapter();
  const admin = new SchoolService(adapter, { uid: 'admin-1', name: 'Principal Ali', email: 'ali@school.uz', signInProvider: 'google.com' });

  // 1. Admin registers school with default Termbook grading rules
  const reg = await admin.registerSchool({ city: 'Tashkent', schoolNumber: '42', name: 'School 42', teacherName: 'Principal Ali', academicYear: '2026-2027' });
  assert.equal(reg.settings.foMax, 10);
  assert.equal(reg.settings.sorTotalMax, 50);
  assert.equal(reg.settings.sochTotalMax, 40);

  // 2. Admin creates two Managed Teachers (no self-registration)
  const t1 = await admin.createTeacher({ name: 'Teacher One', username: 'teacher.one', subject: 'English', password: 'InitialPassword1' });
  const t2 = await admin.createTeacher({ name: 'Teacher Two', username: 'teacher.two', subject: 'English', password: 'InitialPassword2' });

  // 3. Managed Teacher logs in via usernameLogin -> must change password before reading snapshot
  const publicSvc = new SchoolService(adapter, null);
  const loginRes = await publicSvc.usernameLogin({ schoolNumber: '42', username: 'teacher.one', password: 'InitialPassword1' });
  assert.equal(loginRes.mustChangePassword, true);
  const claims1 = JSON.parse(loginRes.customToken);
  const teacher1Svc = new SchoolService(adapter, { uid: claims1.uid, role: 'teacher', schoolId: claims1.schoolId, passwordEpoch: claims1.passwordEpoch });

  await assert.rejects(() => teacher1Svc.snapshot(), /Change your initial password/);
  await teacher1Svc.activateTeacher();

  // 4. Admin creates split class 5 D, adds Alice (Group 1) and Bob (Group 2), defines timetables & assignments
  const { schoolClass } = await admin.saveSchoolClass({ name: '5 D', subject: 'English', split: true });
  const { added } = await admin.studentsBatch({ classId: schoolClass.id, names: ['Alice', 'Bob'] });
  const [alice, bob] = added;
  await admin.groupStudent({ studentId: alice.id, subject: 'English', group: 1 });
  await admin.groupStudent({ studentId: bob.id, subject: 'English', group: 2 });

  await admin.assignTeacher({
    teacherUid: t1.teacher.uid, classId: schoolClass.id, subject: 'English', group: 1,
    meetings: [{ weekday: 1, start: '08:00', end: '08:45', room: '201' }],
  });
  await admin.assignTeacher({
    teacherUid: t2.teacher.uid, classId: schoolClass.id, subject: 'English', group: 2,
    meetings: [{ weekday: 1, start: '08:00', end: '08:45', room: '202' }],
  });

  // Duplicate group scope on same class + subject must be rejected
  await assert.rejects(() => admin.assignTeacher({
    teacherUid: t2.teacher.uid, classId: schoolClass.id, subject: 'English', group: 1,
    meetings: [{ weekday: 2, start: '09:00', end: '09:45', room: '202' }],
  }), /already assigned/i);

  // 5. Teacher 1 sees ONLY Alice (Group 1) and Admin-defined timetable; cannot grade Bob (Group 2)
  const snap1 = await teacher1Svc.snapshot();
  assert.equal(snap1.mode, 'school-teacher');
  assert.equal(snap1.classes.length, 1);
  assert.equal(snap1.classes[0].room, '201');
  assert.deepEqual(snap1.students.map(s => s.name), ['Alice']);

  const sor = await teacher1Svc.mutate('saveAssessment', {
    assessment: {
      classId: schoolClass.id, term: 1, type: 'СОР', name: 'СОР 1', date: '2026-10-15',
      parts: [{ name: 'P1', skill: 'Reading', max: 20 }, { name: 'P2', skill: 'Writing', max: 15 }, { name: 'P3', skill: 'Speaking', max: 15 }],
    },
  });
  await teacher1Svc.mutate('saveAssessmentRow', { assessmentId: sor.id, studentId: alice.id, scores: [18, 14, 13] });
  await assert.rejects(() => teacher1Svc.mutate('saveAssessmentRow', { assessmentId: sor.id, studentId: bob.id, scores: [15, 10, 10] }), /outside your assigned group/i);

  // Closed term (Term 2 when active is Term 1) is blocked for Teacher 1, allowed for Admin
  await assert.rejects(() => teacher1Svc.mutate('saveFormativeMark', { classId: schoolClass.id, term: 2, studentId: alice.id, score: 8 }), /closed or past terms/i);
  await admin.mutate('saveFormativeMark', { classId: schoolClass.id, term: 1, studentId: alice.id, score: 9 });

  // Admin can lock assessment creation to Admin-only
  await admin.saveSchoolSettings({ allowTeacherAssessmentDefs: false });
  await assert.rejects(() => teacher1Svc.mutate('saveAssessment', {
    assessment: { classId: schoolClass.id, term: 1, type: 'СОЧ', name: 'СОЧ 1', parts: [{ name: 'P1', max: 20 }, { name: 'P2', max: 10 }, { name: 'P3', max: 10 }] },
  }), /Only the School Admin/i);

  // 6. Admin whole-class report combines Group 1 + Group 2 and lists all responsible teachers
  const report = await admin.wholeClassReport({ classId: schoolClass.id, term: 1 });
  assert.deepEqual(report.students.map(s => s.name), ['Alice', 'Bob']);
  assert.deepEqual(report.responsibleTeachers.map(t => t.name).sort(), ['Teacher One', 'Teacher Two']);

  // 7. Multi-slot meetings, multi-session attendance/logs, attendance audit log, listAuditLog RBAC, and class transfer
  const { schoolClass: class5E } = await admin.saveSchoolClass({ name: '5 E', subject: 'English', split: false });
  await admin.assignTeacher({
    teacherUid: t1.teacher.uid, classId: schoolClass.id, subject: 'English', group: 1,
    meetings: [
      { weekday: 1, start: '08:00', end: '08:45', room: '201' },
      { weekday: 1, start: '13:30', end: '14:15', room: '205' },
    ],
  });
  await teacher1Svc.mutate('saveLog', { log: { classId: schoolClass.id, date: '2026-10-15', notes: 'Morning' } });
  await teacher1Svc.mutate('saveLog', { log: { classId: schoolClass.id, date: '2026-10-15', sessionKey: '1330', notes: 'Afternoon' } });
  await teacher1Svc.mutate('saveChecklist', { checklist: { classId: schoolClass.id, date: '2026-10-15', records: [{ studentId: alice.id, attendance: 'present', participation: 1, note: '' }] } });
  await teacher1Svc.mutate('saveChecklist', { checklist: { classId: schoolClass.id, date: '2026-10-15', sessionKey: '1330', records: [{ studentId: alice.id, attendance: 'late', participation: 0, note: 'Late' }] } });

  // Teacher cannot read school audit log; Admin can filter by attendance / grades
  await assert.rejects(() => teacher1Svc.listAuditLog({}), /School Admin/i);
  const attAudit = await admin.listAuditLog({ entity: 'attendance' });
  assert.equal(attAudit.auditEvents.length, 2);
  assert.equal(attAudit.auditEvents[0].entity, 'attendance');
  const gradeAudit = await admin.listAuditLog({ entity: 'grades' });
  assert.ok(gradeAudit.auditEvents.some(e => e.action === 'mark.save'));
  assert.ok(gradeAudit.auditEvents.some(e => e.action === 'formative.save'));

  // Admin can batch-add with earlier joinedOn and transfer a student between classes
  const { added: earlyBatch } = await admin.studentsBatch({ classId: schoolClass.id, names: ['Charlie'], joinedOn: '2026-09-01' });
  const moved = await admin.transferStudentClass({ studentId: earlyBatch[0].id, toClassId: class5E.id, effectiveDate: '2026-10-01' });
  assert.equal(moved.student.officialGroupId, class5E.id);
  assert.equal(moved.enrollment.joinedOn, '2026-10-01');
  const stuAudit = await admin.listAuditLog({ entity: 'student' });
  assert.ok(stuAudit.auditEvents.some(e => e.action === 'student.transferClass'));
});
