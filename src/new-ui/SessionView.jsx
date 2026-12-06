import React, {useEffect, useMemo, useRef, useState} from 'react';
import {lessonEnrollments} from '../roster-model.js';
import {
  Alert,
  AttendanceToggle,
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Divider,
  EmptyState,
  Field,
  IconButton,
  Input,
  LessonStatusBadge,
  Modal,
  Rating,
  ScrollArea,
  Select,
  Stepper,
  SvgIcon,
  Table,
  Textarea,
  useToast,
} from '../design-system/index.js';
import {accentFor, classMeetingsListOnDate, formatLongDate} from './useWorkspace.js';
import {clearDraft, loadDraft, saveDraft} from '../draft-store.js';
import {recordStep} from '../crash-log.js';

function studentMatchesSubgroup(student, subgroup) {
  if (!subgroup) return true;
  const map = student?.subjectGroups || student?.groups;
  if (!map || typeof map !== 'object') return false;
  return Object.values(map).some((v) => Number(v) === Number(subgroup));
}

function StudentNoteCell({studentName, value, onChange}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [focused, setFocused] = useState(false);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const open = hovered || pinned || focused;
  const hasNote = Boolean(value && value.trim());

  useEffect(() => {
    if (!pinned) return undefined;
    const onPointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setPinned(false);
        setHovered(false);
        setFocused(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [pinned]);

  const handleToggle = () => {
    if (pinned) {
      setPinned(false);
      setHovered(false);
      setFocused(false);
    } else {
      setPinned(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  return (
    <div
      ref={wrapRef}
      className={`nu-note-anchor${open ? ' is-open' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <IconButton
        size="sm"
        rounded
        variant={hasNote || open ? 'filled' : 'neutral'}
        icon="chat"
        label={hasNote ? `Edit note for ${studentName}` : `Add note for ${studentName}`}
        title={hasNote ? value : `Add note for ${studentName}`}
        aria-expanded={open}
        onClick={handleToggle}
      >
        {hasNote && <span className="nu-note-dot" aria-hidden="true" />}
      </IconButton>

      {open && (
        <div className="nu-note-popover">
          <div className="nu-note-popover__box">
            <Input
              ref={inputRef}
              className="nu-note-input"
              maxLength={300}
              placeholder={`Note for ${studentName}…`}
              value={value}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' || e.key === 'Enter') {
                  e.preventDefault();
                  setPinned(false);
                  setHovered(false);
                  setFocused(false);
                  inputRef.current?.blur();
                }
              }}
              onChange={(e) => onChange(e.target.value)}
              aria-label={`Note for ${studentName}`}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function SessionView({data, draftScope = '', classId, date, sessionKey = '', onChangeDate, onChangeSessionKey, onBack, onMutate}) {
  const toast = useToast();
  const cls = useMemo(() => (data.classes || []).find((c) => c.id === classId), [data.classes, classId]);
  const [showAllStudents, setShowAllStudents] = useState(false);
  const activeSessionKey = sessionKey || '';
  const existingLog = useMemo(
    () => (data.logs || []).find((l) => l.classId === classId && l.date === date && (l.sessionKey || '') === activeSessionKey) || null,
    [data.logs, classId, date, activeSessionKey],
  );
  const existingChecklist = useMemo(
    () => (data.checklists || []).find((ch) => ch.classId === classId && ch.date === date && (ch.sessionKey || '') === activeSessionKey) || null,
    [data.checklists, classId, date, activeSessionKey],
  );

  // All scheduled + recorded sessions for this class on this date
  const daySessions = useMemo(() => {
    const map = new Map();
    for (const slot of classMeetingsListOnDate(cls, date)) {
      const sk = slot.sessionKey || '';
      map.set(sk, {sessionKey: sk, label: `${slot.start}–${slot.end}`, slot});
    }
    for (const l of (data.logs || []).filter((x) => x.classId === classId && x.date === date)) {
      const sk = l.sessionKey || '';
      if (!map.has(sk)) map.set(sk, {sessionKey: sk, label: sk ? `Session ${sk} (${l.start}–${l.end})` : `${l.start}–${l.end}`, slot: l});
    }
    for (const ch of (data.checklists || []).filter((x) => x.classId === classId && x.date === date)) {
      const sk = ch.sessionKey || '';
      if (!map.has(sk)) map.set(sk, {sessionKey: sk, label: sk ? `Session ${sk}` : 'Primary session', slot: ch.classInfo || null});
    }
    if (!map.has(activeSessionKey)) {
      map.set(activeSessionKey, {sessionKey: activeSessionKey, label: activeSessionKey ? `Extra session ${activeSessionKey}` : 'Session 1', slot: null});
    }
    return [...map.values()];
  }, [cls, classId, date, data.logs, data.checklists, activeSessionKey]);

  const classSubgroup = cls?.subgroup === 1 || cls?.subgroup === 2 ? cls.subgroup : null;
  const hasSubgroupRoster = useMemo(() => {
    if (!classSubgroup) return false;
    return (data.students || []).some((s) => s.officialGroupId === classId && studentMatchesSubgroup(s, classSubgroup));
  }, [data.students, classId, classSubgroup]);

  // Build eligible student rows (saved entries + dated/current enrollments, filtered by class subgroup when assigned)
  const initialRows = useMemo(() => {
    if (!cls) return [];
    const byId = new Map();
    const studentMap = new Map((data.students || []).map((s) => [s.id, s]));
    const archivedMap = new Map((data.archivedStudents || []).map((s) => [s.id, s]));

    if (existingChecklist) {
      for (const r of existingChecklist.records || []) {
        const s = studentMap.get(r.studentId) || archivedMap.get(r.studentId);
        byId.set(r.studentId, {
          studentId: r.studentId,
          name: s?.name || r.studentName || r.studentId,
          attendance: r.attendance || 'present',
          participation: Number(r.participation || 0),
          note: r.note || '',
          guest: s ? s.officialGroupId !== classId : false,
        });
      }
    }

    const enrollments = lessonEnrollments(data.enrollments || [], {
      classId,
      date,
      includeCurrent: !existingChecklist && cls.active,
    });
    for (const e of enrollments) {
      if (byId.has(e.studentId)) continue;
      const s = studentMap.get(e.studentId);
      if (!s) continue;
      if (hasSubgroupRoster && !showAllStudents && !studentMatchesSubgroup(s, classSubgroup)) continue;
      byId.set(s.id, {
        studentId: s.id,
        name: s.name,
        attendance: 'present',
        participation: 0,
        note: '',
        guest: false,
      });
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [cls, classId, date, existingChecklist, data.students, data.archivedStudents, data.enrollments, hasSubgroupRoster, showAllStudents, classSubgroup]);

  const [rows, setRows] = useState(initialRows);
  const [lessonType, setLessonType] = useState(existingLog?.lessonType || 'Lesson');
  const [lessonStatus, setLessonStatus] = useState(existingLog?.lessonStatus || 'Done');
  const [unit, setUnit] = useState(existingLog?.unit || '');
  const [lessonTitle, setLessonTitle] = useState(existingLog?.lessonTitle || '');
  const [notes, setNotes] = useState(existingLog?.notes || '');
  const [nextClassNotes, setNextClassNotes] = useState(existingLog?.nextClassNotes || '');
  const [rating, setRating] = useState(existingLog?.rating || 0);
  const [guestId, setGuestId] = useState('');
  const [saving, setSaving] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const [prevIdx, setPrevIdx] = useState(0);
  const [restoredDraftAt, setRestoredDraftAt] = useState(null);
  const [draftDirty, setDraftDirty] = useState(false);
  const hydratingRef = useRef(true);

  const draftTarget = useMemo(() => ({classId, date, sessionKey: activeSessionKey}), [classId, date, activeSessionKey]);

  useEffect(() => {
    setPrevIdx(0);
  }, [classId, date, activeSessionKey]);

  // Hydrate from persistent browser draft if present, otherwise from saved Firebase state
  useEffect(() => {
    hydratingRef.current = true;
    const draft = loadDraft(draftScope, draftTarget);
    if (draft?.lesson) {
      setLessonType(draft.lesson.lessonType || 'Lesson');
      setLessonStatus(draft.lesson.lessonStatus || 'Done');
      setUnit(draft.lesson.unit || '');
      setLessonTitle(draft.lesson.lessonTitle || '');
      setNotes(draft.lesson.notes || '');
      setNextClassNotes(draft.lesson.nextClassNotes || '');
      setRating(Number(draft.lesson.rating || 0));
    } else {
      setLessonType(existingLog?.lessonType || 'Lesson');
      setLessonStatus(existingLog?.lessonStatus || 'Done');
      setUnit(existingLog?.unit || '');
      setLessonTitle(existingLog?.lessonTitle || '');
      setNotes(existingLog?.notes || '');
      setNextClassNotes(existingLog?.nextClassNotes || '');
      setRating(existingLog?.rating || 0);
    }
    if (draft?.checklist?.records?.length) {
      const draftById = new Map(draft.checklist.records.map((r) => [r.studentId, r]));
      const merged = initialRows.map((r) => (draftById.has(r.studentId) ? {...r, ...draftById.get(r.studentId)} : r));
      for (const dr of draft.checklist.records) {
        if (!merged.some((r) => r.studentId === dr.studentId)) merged.push(dr);
      }
      setRows(merged);
    } else {
      setRows(initialRows);
    }
    if (draft) {
      setRestoredDraftAt(draft.updatedAt || Date.now());
      setDraftDirty(true);
      recordStep('draft-restored', {view: 'session'});
    } else {
      setRestoredDraftAt(null);
      setDraftDirty(false);
    }
    queueMicrotask(() => { hydratingRef.current = false; });
  }, [draftScope, draftTarget, existingLog, initialRows]);

  // Persist unsaved edits to localStorage (debounced + flushed on pagehide)
  const latestDraftRef = useRef(null);
  latestDraftRef.current = {
    lesson: {lessonType, lessonStatus, unit, lessonTitle, notes, nextClassNotes, rating, baseRevision: existingLog?.revision || 0},
    checklist: {records: rows, baseRevision: existingChecklist?.revision || 0},
  };

  useEffect(() => {
    if (hydratingRef.current || !draftScope || !draftDirty) return undefined;
    const t = setTimeout(() => {
      saveDraft(draftScope, draftTarget, latestDraftRef.current);
    }, 300);
    return () => clearTimeout(t);
  }, [draftScope, draftTarget, draftDirty, lessonType, lessonStatus, unit, lessonTitle, notes, nextClassNotes, rating, rows]);

  useEffect(() => {
    const flush = () => {
      if (draftScope && draftDirty && latestDraftRef.current) {
        saveDraft(draftScope, draftTarget, latestDraftRef.current);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [draftScope, draftTarget, draftDirty]);

  const markDirty = () => { if (!hydratingRef.current) setDraftDirty(true); };

  const discardDraft = () => {
    clearDraft(draftScope, draftTarget, 'all');
    setRestoredDraftAt(null);
    setDraftDirty(false);
    setLessonType(existingLog?.lessonType || 'Lesson');
    setLessonStatus(existingLog?.lessonStatus || 'Done');
    setUnit(existingLog?.unit || '');
    setLessonTitle(existingLog?.lessonTitle || '');
    setNotes(existingLog?.notes || '');
    setNextClassNotes(existingLog?.nextClassNotes || '');
    setRating(existingLog?.rating || 0);
    setRows(initialRows);
    recordStep('draft-cleared', {view: 'session'});
    toast({title: 'Draft discarded', message: 'Reverted to last saved session state.', tone: 'info'});
  };

  const addExtraSession = () => {
    const existingKeys = new Set(daySessions.map((s) => s.sessionKey));
    let n = 2;
    while (existingKeys.has(`s${n}`)) n++;
    onChangeSessionKey?.(`s${n}`);
  };

  const guestOptions = useMemo(() => {
    const presentIds = new Set(rows.map((r) => r.studentId));
    return (data.students || [])
      .filter((s) => !presentIds.has(s.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data.students, rows]);

  const previousLogs = useMemo(
    () => (data.logs || []).filter((l) => l.classId === classId && !(l.date === date && (l.sessionKey || '') === activeSessionKey)).sort((a, b) => b.date.localeCompare(a.date) || String(b.sessionKey || '').localeCompare(String(a.sessionKey || ''))),
    [data.logs, classId, date, activeSessionKey],
  );
  const safePrevIdx = Math.min(prevIdx, Math.max(0, previousLogs.length - 1));
  const activePrevLog = previousLogs[safePrevIdx] || null;

  if (!cls) {
    return (
      <Card>
        <EmptyState icon="book" title="Class not found" action={<Button onClick={onBack}>Back to Home</Button>}>
          This class may have been archived or deleted.
        </EmptyState>
      </Card>
    );
  }

  const activeDaySlot = daySessions.find((s) => s.sessionKey === activeSessionKey)?.slot || classMeetingsListOnDate(cls, date)[0] || null;
  const meeting = activeDaySlot;

  const updateRow = (studentId, patch) => {
    markDirty();
    setRows((list) =>
      list.map((r) => {
        if (r.studentId !== studentId) return r;
        const next = {...r, ...patch};
        if (next.attendance === 'absent' || next.attendance === 'excused') next.participation = 0;
        return next;
      }),
    );
  };

  const markAll = (mark) => {
    markDirty();
    setRows((list) =>
      list.map((r) => ({
        ...r,
        attendance: mark,
        participation: mark === 'absent' || mark === 'excused' ? 0 : r.participation,
      })),
    );
  };

  const addGuest = () => {
    const s = guestOptions.find((x) => x.id === guestId);
    if (!s) return;
    markDirty();
    setRows((list) => [...list, {studentId: s.id, name: s.name, attendance: 'present', participation: 0, note: '', guest: true}]);
    setGuestId('');
  };

  const saveAll = async () => {
    setSaving(true);
    try {
      await onMutate('saveLog', {
        log: {classId, date, sessionKey: activeSessionKey, lessonType, lessonStatus, unit, lessonTitle, notes, nextClassNotes, rating},
        expectedRevision: existingLog?.revision || 0,
      });
      clearDraft(draftScope, draftTarget, 'lesson');
      if (rows.length > 0) {
        await onMutate('saveChecklist', {
          checklist: {
            classId,
            date,
            sessionKey: activeSessionKey,
            revision: existingChecklist?.revision || '',
            records: rows.map((r) => ({
              studentId: r.studentId,
              attendance: r.attendance,
              participation: r.participation,
              note: r.note,
            })),
          },
        });
        clearDraft(draftScope, draftTarget, 'checklist');
      }
      setRestoredDraftAt(null);
      setDraftDirty(false);
      toast({title: 'Session saved', message: `Lesson and ${rows.length} attendance marks saved.`, tone: 'success'});
    } catch (e) {
      toast({title: 'Save failed', message: e?.message || 'Could not save session. Your local draft is preserved.', tone: 'danger'});
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveLog = async () => {
    try {
      await onMutate('archiveLog', {classId, date, sessionKey: activeSessionKey, reason: archiveReason});
      clearDraft(draftScope, draftTarget, 'lesson');
      setArchiveOpen(false);
      setArchiveReason('');
      toast({title: 'Lesson archived', message: 'You can restore it anytime from Settings.', tone: 'info'});
    } catch (e) {
      toast({title: 'Archive failed', message: e?.message || 'Enter a reason (1–1000 chars).', tone: 'danger'});
    }
  };

  return (
    <div className="nu-stack">
      <div className="nu-row nu-row--between">
        <div>
          <Breadcrumbs items={[{label: 'Home', onClick: onBack}, {label: cls.name}]} />
          <div className="nu-row" style={{marginTop: 6}}>
            <h1 className="edu-display" style={{fontSize: 28}}>{cls.name}</h1>
            <LessonStatusBadge status={lessonStatus} />
          </div>
          <p className="edu-small" style={{marginTop: 2}}>
            {cls.subject} · {formatLongDate(date)}{meeting ? ` · ${meeting.start}–${meeting.end}` : ''}{meeting?.room ? ` · ${meeting.room}` : ''}
          </p>
        </div>

        <div className="nu-row">
          <Input type="date" value={date} onChange={(e) => e.target.value && onChangeDate(e.target.value)} style={{width: 170}} aria-label="Lesson date" />
          <Button variant="ghost" icon="arrowLeft" onClick={onBack}>Back</Button>
          <Button icon="check" loading={saving} onClick={saveAll}>Save All</Button>
        </div>
      </div>

      {/* Same-day session switcher & extra session button */}
      <div className="nu-row" style={{gap: 8, flexWrap: 'wrap'}}>
        {daySessions.map((sess, idx) => (
          <Button
            key={sess.sessionKey || 'primary'}
            size="sm"
            variant={sess.sessionKey === activeSessionKey ? 'primary' : 'outline'}
            onClick={() => onChangeSessionKey?.(sess.sessionKey)}
          >
            {daySessions.length > 1 ? `Lesson ${idx + 1}: ${sess.label}` : `Session: ${sess.label}`}
          </Button>
        ))}
        {onChangeSessionKey && (
          <Button size="sm" variant="ghost" icon="plus" onClick={addExtraSession}>
            Add another session today
          </Button>
        )}
      </div>

      {restoredDraftAt && (
        <Alert
          tone="info"
          title="Unsaved draft restored"
          action={<Button size="sm" variant="ghost" onClick={discardDraft}>Discard draft</Button>}
        >
          Local changes from {new Date(restoredDraftAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})} survived closing the tab. Click <strong>Save All</strong> to sync to Firebase.
        </Alert>
      )}
      {!restoredDraftAt && draftDirty && (
        <Alert
          tone="warning"
          title="Unsaved changes"
          action={<Button size="sm" variant="ghost" onClick={discardDraft}>Discard</Button>}
        >
          Your edits are auto-saved locally in this browser until you click <strong>Save All</strong>.
        </Alert>
      )}

      <div className="nu-session-grid">
        {/* Attendance Checklist */}
        <Card
          title={
            hasSubgroupRoster && !showAllStudents
              ? `Attendance · Group ${classSubgroup} (${rows.length})`
              : `Attendance (${rows.length})`
          }
          action={
            <div className="nu-row">
              {hasSubgroupRoster && (
                <Button
                  size="sm"
                  variant={showAllStudents ? 'outline' : 'primary'}
                  onClick={() => setShowAllStudents((v) => !v)}
                  style={{borderRadius: 999}}
                >
                  {showAllStudents ? `Show Group ${classSubgroup} only` : 'Show all students'}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => markAll('present')}>All present</Button>
              <Button size="sm" variant="danger-soft" onClick={() => markAll('absent')}>All absent</Button>
            </div>
          }
        >
          {rows.length ? (
            <Table
              caption="Session attendance checklist"
              rows={rows}
              rowKey="studentId"
              columns={[
                {
                  key: 'name',
                  header: 'Student',
                  render: (r) => (
                    <div className="edu-table__person">
                      <Avatar name={r.name} color={accentFor(r.studentId)} size="sm" />
                      <span>{r.name}</span>
                      {r.guest && <Badge tone="highlight">Guest</Badge>}
                    </div>
                  ),
                },
                {
                  key: 'attendance',
                  header: 'Mark',
                  render: (r) => (
                    <AttendanceToggle
                      student={r.name}
                      value={r.attendance}
                      onChange={(attendance) => updateRow(r.studentId, {attendance})}
                    />
                  ),
                },
                {
                  key: 'participation',
                  header: 'Points',
                  render: (r) => (
                    <Stepper
                      value={r.participation}
                      disabled={r.attendance === 'absent' || r.attendance === 'excused'}
                      onChange={(participation) => updateRow(r.studentId, {participation})}
                    />
                  ),
                },
                {
                  key: 'note',
                  header: 'Note',
                  numeric: true,
                  render: (r) => (
                    <StudentNoteCell
                      studentName={r.name}
                      value={r.note}
                      onChange={(note) => updateRow(r.studentId, {note})}
                    />
                  ),
                },
              ]}
            />
          ) : (
            <EmptyState icon="user" title="No students enrolled yet">
              Add students to this group in the Groups tab, or add a guest student below.
            </EmptyState>
          )}

          {guestOptions.length > 0 && (
            <>
              <Divider />
              <div className="nu-row">
                <Select
                  aria-label="Add guest student"
                  value={guestId}
                  onChange={(e) => setGuestId(e.target.value)}
                  style={{flex: 1, minWidth: 180}}
                  options={[
                    {value: '', label: 'Add visiting guest student…'},
                    ...guestOptions.map((s) => ({value: s.id, label: s.name})),
                  ]}
                />
                <Button size="sm" variant="outline" disabled={!guestId} onClick={addGuest}>Add guest</Button>
              </div>
            </>
          )}
        </Card>

        {/* Previous Lessons + Lesson Log */}
        <div className="nu-stack">
          <Card title="Previous Lessons">
            {activePrevLog ? (
              <div className="nu-stack nu-stack--sm">
                <div className="nu-prev-card">
                  <div className="nu-prev-card__top">
                    <button
                      type="button"
                      className="edu-link nu-prev-card__date"
                      onClick={() => onChangeDate(activePrevLog.date)}
                      title="Open this lesson date"
                    >
                      {formatLongDate(activePrevLog.date)}
                    </button>
                  </div>

                  <div className="nu-prev-card__meta-row">
                    <div className="nu-prev-card__badges">
                      <Badge tone="info">{activePrevLog.lessonType || 'Lesson'}</Badge>
                      {activePrevLog.unit && <Badge>{activePrevLog.unit}</Badge>}
                      <LessonStatusBadge status={activePrevLog.lessonStatus || 'Done'} />
                    </div>
                    <div className="nu-prev-rating">
                      <span className="nu-prev-rating__full">
                        <Rating value={Number(activePrevLog.rating || 0)} readOnly size="sm" />
                      </span>
                      <span
                        className={`nu-prev-rating__compact${Number(activePrevLog.rating || 0) > 0 ? ' is-rated' : ''}`}
                        aria-label={Number(activePrevLog.rating || 0) > 0 ? `Rated ${activePrevLog.rating} of 5` : 'Not rated'}
                      >
                        <SvgIcon name="star" size={14} />
                        <span>{Number(activePrevLog.rating || 0)}/5</span>
                      </span>
                    </div>
                  </div>

                  <div className="nu-prev-card__title">
                    {activePrevLog.lessonTitle || activePrevLog.unit || activePrevLog.lessonType || 'Untitled lesson'}
                  </div>

                  <div className="nu-prev-card__section">
                    <div className="nu-prev-card__label">Notes</div>
                    <p className={`nu-prev-card__body${!activePrevLog.notes ? ' is-empty' : ''}`}>
                      {activePrevLog.notes || 'No lesson notes recorded.'}
                    </p>
                  </div>

                  <div className="nu-prev-card__next">
                    <div className="nu-prev-card__label">Next-Class Notes</div>
                    <p className={`nu-prev-card__body${!activePrevLog.nextClassNotes ? ' is-empty' : ''}`}>
                      {activePrevLog.nextClassNotes || 'No next-class notes.'}
                    </p>
                  </div>
                </div>

                {previousLogs.length > 1 && (
                  <div className="nu-prev-nav">
                    <span className="nu-prev-counter" aria-live="polite">
                      {safePrevIdx + 1} / {previousLogs.length}
                    </span>
                    <div className="nu-row" style={{gap: 6}}>
                      <IconButton
                        size="sm"
                        rounded
                        variant="filled"
                        svgIcon="chevronUp"
                        label="Newer lesson"
                        title="Newer lesson"
                        disabled={safePrevIdx <= 0}
                        onClick={() => setPrevIdx((i) => Math.max(0, i - 1))}
                      />
                      <IconButton
                        size="sm"
                        rounded
                        variant="filled"
                        svgIcon="chevronDown"
                        label="Older lesson"
                        title="Older lesson"
                        disabled={safePrevIdx >= previousLogs.length - 1}
                        onClick={() => setPrevIdx((i) => Math.min(previousLogs.length - 1, i + 1))}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="edu-small">No earlier lessons logged for this group yet.</p>
            )}
          </Card>

          <Card
            title="Lesson Notes"
            action={existingLog && <Button size="sm" variant="danger-soft" icon="archive" onClick={() => setArchiveOpen(true)}>Archive</Button>}
          >
            <div className="nu-stack nu-stack--sm">
              <div className="nu-grid-even">
                <Field label="Type">
                  <Select
                    value={lessonType}
                    onChange={(e) => { markDirty(); setLessonType(e.target.value); }}
                    options={[
                      {value: 'Lesson', label: 'Lesson'},
                      {value: 'Quiz', label: 'Quiz'},
                      {value: 'Exam', label: 'Exam'},
                      {value: 'Review', label: 'Review'},
                    ]}
                  />
                </Field>
                <Field label="Status">
                  <Select
                    value={lessonStatus}
                    onChange={(e) => { markDirty(); setLessonStatus(e.target.value); }}
                    options={[
                      {value: 'Done', label: 'Done'},
                      {value: 'Late', label: 'Late'},
                      {value: 'Skipped', label: 'Skipped'},
                      {value: 'Cancelled', label: 'Cancelled'},
                    ]}
                  />
                </Field>
              </div>

              <div className="nu-grid-even">
                <Field label="Unit" optional>
                  <Input maxLength={120} value={unit} onChange={(e) => { markDirty(); setUnit(e.target.value); }} placeholder="e.g. Chapter 3" />
                </Field>
                <Field label="Rating" optional>
                  <Rating value={rating} onChange={(v) => { markDirty(); setRating(v); }} />
                </Field>
              </div>

              <Field label="Lesson Title" optional>
                <Input maxLength={200} value={lessonTitle} onChange={(e) => { markDirty(); setLessonTitle(e.target.value); }} placeholder="Topic covered today" />
              </Field>

              <Field label="Notes" counter={`${notes.length} / 5000`}>
                <Textarea maxLength={5000} value={notes} onChange={(e) => { markDirty(); setNotes(e.target.value); }} placeholder="Key points covered, homework, or student observations…" />
              </Field>

              <Field label="Next-Class Notes" optional counter={`${nextClassNotes.length} / 2000`}>
                <Textarea maxLength={2000} style={{minHeight: 76}} value={nextClassNotes} onChange={(e) => { markDirty(); setNextClassNotes(e.target.value); }} placeholder="Prep reminders for next session…" />
              </Field>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        title="Archive Lesson Record"
        subtitle="Attendance stays intact. You can restore this lesson from Settings."
        footer={
          <>
            <Button variant="ghost" onClick={() => setArchiveOpen(false)}>Cancel</Button>
            <Button variant="danger" disabled={!archiveReason.trim()} onClick={handleArchiveLog}>Archive Lesson</Button>
          </>
        }
      >
        <Alert tone="warning" title="Reason required">Enter a short reason (1–1,000 characters) for archiving this lesson.</Alert>
        <Field label="Archive reason">
          <Textarea maxLength={1000} value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} placeholder="e.g. Logged on wrong date" />
        </Field>
      </Modal>
    </div>
  );
}
