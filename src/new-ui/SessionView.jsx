import React, {useEffect, useMemo, useState} from 'react';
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
  Input,
  LessonStatusBadge,
  Modal,
  Rating,
  ScrollArea,
  Select,
  Stepper,
  Table,
  Textarea,
  useToast,
} from '../design-system/index.js';
import {accentFor, classMeetingsOnDate, formatLongDate} from './useWorkspace.js';

function studentMatchesSubgroup(student, subgroup) {
  if (!subgroup) return true;
  const map = student?.subjectGroups || student?.groups;
  if (!map || typeof map !== 'object') return false;
  return Object.values(map).some((v) => Number(v) === Number(subgroup));
}

export function SessionView({data, classId, date, onChangeDate, onBack, onMutate}) {
  const toast = useToast();
  const cls = useMemo(() => (data.classes || []).find((c) => c.id === classId), [data.classes, classId]);
  const [showAllStudents, setShowAllStudents] = useState(false);
  const existingLog = useMemo(
    () => (data.logs || []).find((l) => l.classId === classId && l.date === date) || null,
    [data.logs, classId, date],
  );
  const existingChecklist = useMemo(
    () => (data.checklists || []).find((ch) => ch.classId === classId && ch.date === date) || null,
    [data.checklists, classId, date],
  );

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

  useEffect(() => {
    setRows(initialRows);
  }, [initialRows]);

  useEffect(() => {
    setLessonType(existingLog?.lessonType || 'Lesson');
    setLessonStatus(existingLog?.lessonStatus || 'Done');
    setUnit(existingLog?.unit || '');
    setLessonTitle(existingLog?.lessonTitle || '');
    setNotes(existingLog?.notes || '');
    setNextClassNotes(existingLog?.nextClassNotes || '');
    setRating(existingLog?.rating || 0);
  }, [existingLog, classId, date]);

  const guestOptions = useMemo(() => {
    const presentIds = new Set(rows.map((r) => r.studentId));
    return (data.students || [])
      .filter((s) => !presentIds.has(s.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data.students, rows]);

  const previousLogs = useMemo(
    () => (data.logs || []).filter((l) => l.classId === classId && l.date !== date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8),
    [data.logs, classId, date],
  );

  if (!cls) {
    return (
      <Card>
        <EmptyState icon="book" title="Class not found" action={<Button onClick={onBack}>Back to Home</Button>}>
          This class may have been archived or deleted.
        </EmptyState>
      </Card>
    );
  }

  const meeting = classMeetingsOnDate(cls, date);

  const updateRow = (studentId, patch) => {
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
    setRows((list) => [...list, {studentId: s.id, name: s.name, attendance: 'present', participation: 0, note: '', guest: true}]);
    setGuestId('');
  };

  const saveAll = async () => {
    setSaving(true);
    try {
      await onMutate('saveLog', {
        log: {classId, date, lessonType, lessonStatus, unit, lessonTitle, notes, nextClassNotes, rating},
        expectedRevision: existingLog?.revision || 0,
      });
      if (rows.length > 0) {
        await onMutate('saveChecklist', {
          checklist: {
            classId,
            date,
            revision: existingChecklist?.revision || '',
            records: rows.map((r) => ({
              studentId: r.studentId,
              attendance: r.attendance,
              participation: r.participation,
              note: r.note,
            })),
          },
        });
      }
      toast({title: 'Session saved', message: `Lesson and ${rows.length} attendance marks saved.`, tone: 'success'});
    } catch (e) {
      toast({title: 'Save failed', message: e?.message || 'Could not save session.', tone: 'danger'});
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveLog = async () => {
    try {
      await onMutate('archiveLog', {classId, date, reason: archiveReason});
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
                  render: (r) => (
                    <Input
                      className="nu-note-input"
                      maxLength={300}
                      placeholder="Observation…"
                      value={r.note}
                      onChange={(e) => updateRow(r.studentId, {note: e.target.value})}
                      aria-label={`Note for ${r.name}`}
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

        {/* Lesson Log + Previous Lessons */}
        <div className="nu-stack">
          <Card
            title="Lesson Notes"
            action={existingLog && <Button size="sm" variant="danger-soft" icon="archive" onClick={() => setArchiveOpen(true)}>Archive</Button>}
          >
            <div className="nu-stack nu-stack--sm">
              <div className="nu-grid-even">
                <Field label="Type">
                  <Select
                    value={lessonType}
                    onChange={(e) => setLessonType(e.target.value)}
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
                    onChange={(e) => setLessonStatus(e.target.value)}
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
                  <Input maxLength={120} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="e.g. Chapter 3" />
                </Field>
                <Field label="Rating" optional>
                  <Rating value={rating} onChange={setRating} />
                </Field>
              </div>

              <Field label="Lesson Title" optional>
                <Input maxLength={200} value={lessonTitle} onChange={(e) => setLessonTitle(e.target.value)} placeholder="Topic covered today" />
              </Field>

              <Field label="Notes" counter={`${notes.length} / 5000`}>
                <Textarea maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Key points covered, homework, or student observations…" />
              </Field>

              <Field label="Next-Class Notes" optional counter={`${nextClassNotes.length} / 2000`}>
                <Textarea maxLength={2000} style={{minHeight: 76}} value={nextClassNotes} onChange={(e) => setNextClassNotes(e.target.value)} placeholder="Prep reminders for next session…" />
              </Field>
            </div>
          </Card>

          <Card title="Previous Lessons">
            {previousLogs.length ? (
              <ScrollArea maxHeight={260}>
                {previousLogs.map((l) => (
                  <div key={l.date} className="nu-history-item">
                    <div className="nu-history-item__head">
                      <button type="button" className="edu-link" onClick={() => onChangeDate(l.date)}>
                        {l.date} · {l.lessonTitle || l.unit || l.lessonType}
                      </button>
                      <LessonStatusBadge status={l.lessonStatus || 'Done'} />
                    </div>
                    {l.notes && <p className="nu-history-item__body">{l.notes}</p>}
                  </div>
                ))}
              </ScrollArea>
            ) : (
              <p className="edu-small">No earlier lessons logged for this group yet.</p>
            )}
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
