import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import * as fb from '../firebase-client.js';
import * as school from '../school-client.js';
import {dashboardData, key, mutation, viewData} from '../data-model.js';
import {clearScopeDrafts, draftScopeFor} from '../draft-store.js';
import {readClassColors, setClassColor} from './class-colors.js';

export const TASHKENT_TZ = 'Asia/Tashkent';

export function todayIso() {
  return new Intl.DateTimeFormat('en-CA', {timeZone: TASHKENT_TZ, year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
}

/** ISO weekday: 1 (Mon) .. 7 (Sun). */
export function weekdayOf(iso) {
  return ((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

export function addDays(iso, delta) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function weekDatesOf(iso) {
  const monday = addDays(iso, -(weekdayOf(iso) - 1));
  return Array.from({length: 7}, (_, i) => addDays(monday, i));
}

export function formatLongDate(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

export function formatDayShort(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', {weekday: 'short', timeZone: 'UTC'});
}

export function formatShortDate(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00Z`).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    });
  }
  const ts = Number(value);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: TASHKENT_TZ,
  });
}

const JOURNAL_META_KEY = 'dashfirebase:classJournalMeta';

export function readClassJournalMeta() {
  try {
    const raw = globalThis.localStorage?.getItem(JOURNAL_META_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordClassJournalDate(classId, {date, action}) {
  if (!classId || !date) return;
  try {
    const current = readClassJournalMeta();
    current[classId] = {
      date,
      action: action === 'added' ? 'added' : 'updated',
      recordedAt: Date.now(),
    };
    globalThis.localStorage?.setItem(JOURNAL_META_KEY, JSON.stringify(current));
    globalThis.dispatchEvent?.(new Event('dashfirebase:journal-meta'));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function classMeetingsListOnDate(cls, iso) {
  if (!cls?.active || cls.scheduled === false) return [];
  const wd = weekdayOf(iso);
  const list = (Array.isArray(cls.meetings) ? cls.meetings : Object.values(cls.meetings || {}))
    .filter((m) => Number(m.weekday) === wd)
    .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));
  if (list.length) {
    return list.map((m, idx) => ({
      ...m,
      sessionKey: idx === 0 ? '' : String(m.start || '').replace(':', '') || `s${idx + 1}`,
      slotIndex: idx + 1,
      totalSlots: list.length,
    }));
  }
  if (Number(cls.weekday) === wd) {
    return [{weekday: wd, start: cls.start, end: cls.end, room: cls.room, sessionKey: '', slotIndex: 1, totalSlots: 1}];
  }
  return [];
}

export function classMeetingsOnDate(cls, iso) {
  return classMeetingsListOnDate(cls, iso)[0] || null;
}

export const ACCENT_CYCLE = ['blue', 'pink', 'green', 'orange'];
export const accentFor = (id = '') => ACCENT_CYCLE[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % ACCENT_CYCLE.length];

/** Rich in-memory demo database so users can explore the full New UI without signing in. */
function buildDemoDb() {
  const today = todayIso();
  const wd = weekdayOf(today);
  const nextWd = (wd % 7) + 1;
  const prevDate = addDays(today, -7);
  const d2 = addDays(today, -14);

  const db = {
    timetable: {},
    students: {},
    classStudents: {},
    lessonLogs: {},
    attendanceChecklists: {},
    archivedStudents: {},
    archivedLessonLogs: {},
    gradingSettings: {
      current: {
        mode: 'termbook',
        foMax: 10,
        sorTotalMax: 50,
        sochTotalMax: 40,
        termsCount: 4,
        currentTerm: 1,
        academicYear: '2026-2027',
        schoolName: 'Edulog Tutorial College',
        teacherName: 'Adeola Ayo',
        revision: 1,
      },
    },
    assessments: {},
    archivedAssessments: {},
    termFormative: {},
    auditLog: {},
  };

  const ctx = {uuid: () => crypto.randomUUID(), timestamp: Date.now(), today, actor: {uid: 'demo', name: 'Adeola Ayo'}};
  const apply = (action, fields) => {
    const {changes} = mutation(db, action, fields, ctx);
    for (const [path, val] of Object.entries(changes)) {
      const [section, id] = path.split('/');
      db[section] ??= {};
      if (val === null) delete db[section][id];
      else db[section][id] = val;
    }
  };

  apply('saveClass', {class: {requestedId: 'life-cont', name: 'Life Contingency', subject: 'Mathematics', weekday: wd, start: '08:00', end: '09:00', room: 'Blk 56 · Room 102', meetings: [{weekday: nextWd, start: '08:00', end: '09:00', room: 'Blk 56 · Room 102'}]}});
  apply('saveClass', {class: {requestedId: 'social-ins', name: 'Social Insurance', subject: 'Economics', weekday: wd, start: '09:15', end: '10:15', room: 'Hall B'}});
  apply('saveClass', {class: {requestedId: 'adv-maths', name: 'Advanced Maths', subject: 'Mathematics', weekday: wd, start: '11:00', end: '12:00', room: 'Room 204'}});
  apply('saveClass', {class: {requestedId: 'pension', name: 'Pension Studies', subject: 'Finance', weekday: nextWd, start: '10:00', end: '11:00', room: 'Room 108'}});

  const demoStudents = [
    ['Joshua Ashiru', 'life-cont'],
    ['Adeola Ayo', 'life-cont'],
    ['Olawuyi Tobi', 'life-cont'],
    ['Mayowa Ade', 'life-cont'],
    ['Amina Yusuf', 'social-ins'],
    ['Daniel Okoro', 'social-ins'],
    ['Chidinma Obi', 'adv-maths'],
    ['Tunde Bakare', 'adv-maths'],
    ['Zainab Bello', 'pension'],
  ];
  for (const [name, classId] of demoStudents) {
    apply('saveStudent', {student: {name, classId}});
  }

  // Backdate enrollments so historical checklists validate cleanly
  for (const e of Object.values(db.classStudents)) {
    e.joinedOn = d2;
  }

  const lcStudents = Object.values(db.students).filter((s) => s.officialGroupId === 'life-cont');
  apply('saveLog', {log: {classId: 'life-cont', date: d2, lessonType: 'Lesson', lessonStatus: 'Done', unit: 'Chapter 2', lessonTitle: 'Survival models & mortality tables', notes: 'Introduced lx and dx notation with two worked examples.', nextClassNotes: 'Bring actuarial tables for Chapter 3.', rating: 4}});
  apply('saveChecklist', {
    checklist: {
      classId: 'life-cont', date: d2, revision: '',
      records: lcStudents.map((s, i) => ({studentId: s.id, attendance: i === 3 ? 'absent' : 'present', participation: i === 3 ? 0 : i < 2 ? 1 : 0, note: i === 0 ? 'Great board work' : ''})),
    },
  });

  apply('saveLog', {log: {classId: 'life-cont', date: prevDate, lessonType: 'Quiz', lessonStatus: 'Done', unit: 'Chapter 3', lessonTitle: 'Annuity valuation checkpoint', notes: 'Short 20-minute quiz followed by group review.', nextClassNotes: 'Start deferred annuities.', rating: 5}});
  apply('saveChecklist', {
    checklist: {
      classId: 'life-cont', date: prevDate, revision: '',
      records: lcStudents.map((s, i) => ({studentId: s.id, attendance: i === 3 ? 'absent' : i === 2 ? 'late' : 'present', participation: i === 3 ? 0 : i === 0 ? 1 : 0, note: ''})),
    },
  });

  apply('saveAssessment', {
    assessment: {
      classId: 'life-cont', academicYear: '2026-2027', term: 1, type: 'СОР', name: 'СОР 1 · Mortality & Annuities', date: prevDate,
      parts: [
        {name: 'Part 1', max: 10, skill: 'Problem Solving'},
        {name: 'Part 2', max: 10, skill: 'Conceptual'},
        {name: 'Part 3', max: 5, skill: 'Communication'},
      ],
    },
  });

  return db;
}

export function useWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState(null);
  const [online, setOnline] = useState(fb.connected());
  const [demoDb, setDemoDb] = useState(null);
  const [liveData, setLiveData] = useState(null);
  const [anchorDate, setAnchorDate] = useState(() => todayIso());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const isDemo = Boolean(demoDb && !user);
  const data = useMemo(() => {
    if (isDemo) return viewData(demoDb);
    return liveData || viewData({});
  }, [isDemo, demoDb, liveData]);

  useEffect(() => {
    const unsubConn = fb.observeConnection(setOnline);
    const unsubAuth = fb.observeAuth((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setDemoDb(null);
        setError('');
      } else {
        setLiveData(null);
      }
    });
    return () => { unsubConn(); unsubAuth(); };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    setLoading(true);
    const range = fb.historyRange(anchorDate);
    const stop = fb.watch(
      range,
      (next) => {
        setLiveData(next);
        setLoading(false);
        setError('');
      },
      (err) => {
        setError(err?.message || 'Could not load workspace.');
        setLoading(false);
      },
    );
    return () => stop();
  }, [user, anchorDate]);

  const migratedUidRef = useRef('');

  useEffect(() => {
    if (!user || !liveData || isDemo || !online) return;
    if (migratedUidRef.current === user.uid) return;
    const localColors = readClassColors();
    const localJournal = readClassJournalMeta();
    const toSync = (liveData.classes || []).filter((c) => {
      if (!c?.active) return false;
      const missingColor = Boolean(localColors[c.id] && !c.color);
      const missingDate = Boolean(localJournal[c.id]?.date && !c.journalDate);
      return missingColor || missingDate;
    });
    migratedUidRef.current = user.uid;
    if (!toSync.length) return;
    (async () => {
      for (const c of toSync) {
        const meetings = Array.isArray(c.meetings) ? c.meetings : Object.values(c.meetings || {});
        const [first, ...rest] = meetings.length
          ? meetings
          : [{weekday: c.weekday || 1, start: c.start || '08:00', end: c.end || '08:45', room: c.room || ''}];
        try {
          await fb.request('saveClass', {
            token: user.uid,
            class: {
              id: c.id,
              name: c.name,
              subject: c.subject,
              weekday: Number(first.weekday),
              start: first.start,
              end: first.end,
              room: first.room ?? c.room ?? '',
              meetings: rest.map((m) => ({
                weekday: Number(m.weekday),
                start: m.start,
                end: m.end,
                room: m.room ?? c.room ?? '',
              })),
              ...(localColors[c.id] && !c.color ? {color: localColors[c.id]} : {}),
              ...(localJournal[c.id]?.date && !c.journalDate ? {journalDate: localJournal[c.id].date} : {}),
            },
          });
          if (localColors[c.id]) setClassColor(c.id, '');
        } catch {
          // Ignore individual migration errors; user can re-save manually
        }
      }
    })();
  }, [user, liveData, isDemo, online]);

  const mutate = useCallback(
    async (action, fields = {}) => {
      if (isDemo) {
        let nextResult;
        setDemoDb((prev) => {
          const clone = structuredClone(prev);
          const ctx = {uuid: () => crypto.randomUUID(), timestamp: Date.now(), today: todayIso(), actor: {uid: 'demo', name: prev?.gradingSettings?.current?.teacherName || 'Adeola Ayo'}};
          const {changes, result} = mutation(clone, action, fields, ctx);
          for (const [path, value] of Object.entries(changes)) {
            const [section, id] = path.split('/');
            clone[section] ??= {};
            if (value === null) delete clone[section][id];
            else clone[section][id] = value;
          }
          nextResult = result;
          return clone;
        });
        return nextResult;
      }
      if (!user) throw new Error('Please sign in first.');
      return fb.request(action, {...fields, token: user.uid});
    },
    [isDemo, user],
  );

  const startDemo = useCallback(() => {
    setDemoDb(buildDemoDb());
    setError('');
  }, []);

  const exitDemo = useCallback(() => {
    setDemoDb(null);
  }, []);

  const signInGoogle = useCallback(async () => {
    setError('');
    await fb.login();
  }, []);

  const signInSchool = useCallback(async (creds) => {
    setError('');
    await school.usernameLogin(creds);
  }, []);

  const signInEmulator = useCallback(async (email, password) => {
    setError('');
    await fb.emulatorLogin(email, password);
  }, []);

  const draftScope = useMemo(() => draftScopeFor(user, isDemo), [user, isDemo]);

  const signOut = useCallback(async () => {
    clearScopeDrafts(draftScopeFor(user, isDemo));
    if (isDemo) {
      setDemoDb(null);
      return;
    }
    await fb.logout();
  }, [isDemo, user]);

  const teacherName = useMemo(() => {
    if (data.gradingSettings?.teacherName) return data.gradingSettings.teacherName;
    if (user?.displayName) return user.displayName;
    if (user?.email) return user.email.split('@')[0];
    if (isDemo) return 'Adeola Ayo';
    return 'Teacher';
  }, [data.gradingSettings?.teacherName, user, isDemo]);

  return {
    configured: fb.configured,
    emulatorMode: fb.emulatorMode,
    authReady,
    user,
    isDemo,
    draftScope,
    online: isDemo ? true : online,
    loading,
    error,
    data,
    teacherName,
    anchorDate,
    setAnchorDate,
    mutate,
    startDemo,
    exitDemo,
    signInGoogle,
    signInSchool,
    signInEmulator,
    signOut,
  };
}
