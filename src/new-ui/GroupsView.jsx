import React, {useEffect, useMemo, useState} from 'react';
import {parseStudentPaste, planStudentImport} from '../student-import-model.js';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Pagination,
  Select,
  Table,
  Textarea,
  useToast,
} from '../design-system/index.js';
import {accentFor, formatShortDate, readClassJournalMeta, todayIso} from './useWorkspace.js';
import {XlsJournalImport} from './XlsJournalImport.jsx';

const WEEKDAY_LABELS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function studentSubgroupEntries(student) {
  const map = student?.subjectGroups || student?.groups;
  if (!map || typeof map !== 'object') return [];
  return Object.entries(map)
    .filter(([, g]) => g === 1 || g === 2)
    .map(([subId, g]) => ({
      subjectId: subId,
      label: subId.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
      group: g,
    }));
}

export function GroupsView({data, searchQuery, onMutate, onOpenSession, onOpenAddClass, onEditClass}) {
  const toast = useToast();
  const activeClasses = useMemo(
    () => (data.classes || []).filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );
  const [journalMeta, setJournalMeta] = useState(() => readClassJournalMeta());
  useEffect(() => {
    const sync = () => setJournalMeta(readClassJournalMeta());
    window.addEventListener('dashfirebase:journal-meta', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('dashfirebase:journal-meta', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const classById = useMemo(() => new Map((data.classes || []).map((c) => [c.id, c])), [data.classes]);

  const [selectedGroup, setSelectedGroup] = useState('all');
  const [selectedSubgroups, setSelectedSubgroups] = useState([]); // [] = all, [1], [2], or [1, 2]
  const [page, setPage] = useState(1);
  const [studentModal, setStudentModal] = useState(null); // {mode:'add'|'edit', student?}
  const [studentName, setStudentName] = useState('');
  const [studentClassId, setStudentClassId] = useState('');
  const [studentJoinedOn, setStudentJoinedOn] = useState(() => todayIso());
  const [transferClassId, setTransferClassId] = useState('');
  const [transferDate, setTransferDate] = useState(() => todayIso());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkDefaultClass, setBulkDefaultClass] = useState('');
  const [bulkJoinedOn, setBulkJoinedOn] = useState(() => todayIso());
  const [xlsOpen, setXlsOpen] = useState(false);
  const [xlsBusy, setXlsBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const hasAnySubgroups = useMemo(
    () => (data.students || []).some((s) => studentSubgroupEntries(s).length > 0),
    [data.students],
  );

  const toggleSubgroup = (num) => {
    setSelectedSubgroups((prev) =>
      prev.includes(num) ? prev.filter((g) => g !== num) : [...prev, num],
    );
    setPage(1);
  };

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data.students || [])
      .filter((s) => {
        if (selectedGroup !== 'all' && s.officialGroupId !== selectedGroup) return false;
        if (selectedSubgroups.length > 0) {
          const subs = studentSubgroupEntries(s);
          if (!subs.some((e) => selectedSubgroups.includes(e.group))) return false;
        }
        if (!q) return true;
        const gName = classById.get(s.officialGroupId)?.name || '';
        return `${s.name} ${s.sourceName || ''} ${gName} ${s.id}`.toLowerCase().includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data.students, selectedGroup, selectedSubgroups, searchQuery, classById]);

  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredStudents.slice((safePage - 1) * pageSize, safePage * pageSize);

  const bulkPlan = useMemo(() => {
    if (!bulkText.trim()) return null;
    try {
      const parsedRows = parseStudentPaste(bulkText);
      const planned = planStudentImport(parsedRows, {
        classes: activeClasses,
        students: data.students || [],
        archivedStudents: data.archivedStudents || [],
        defaultClassId: bulkDefaultClass || activeClasses[0]?.id || '',
      });
      return {
        ready: planned.filter((r) => r.status === 'ready'),
        duplicates: planned.filter((r) => r.status === 'duplicate'),
        unresolved: planned.filter((r) => r.status === 'error'),
      };
    } catch (e) {
      return {error: e.message};
    }
  }, [bulkText, activeClasses, data.students, data.archivedStudents, bulkDefaultClass]);

  const activeEnrollmentFor = (student) =>
    (data.enrollments || []).find((e) => e.studentId === student.id && e.classId === student.officialGroupId && e.active) ||
    (data.enrollments || []).filter((e) => e.studentId === student.id && e.classId === student.officialGroupId).sort((a, b) => String(b.joinedOn).localeCompare(String(a.joinedOn)))[0] ||
    null;

  const openAddStudent = () => {
    setStudentName('');
    setStudentClassId(selectedGroup !== 'all' ? selectedGroup : activeClasses[0]?.id || '');
    setStudentJoinedOn(todayIso());
    setStudentModal({mode: 'add'});
  };

  const openEditStudent = (s) => {
    const enr = activeEnrollmentFor(s);
    const otherClass = activeClasses.find((c) => c.id !== s.officialGroupId);
    setStudentName(s.name);
    setStudentClassId(s.officialGroupId);
    setStudentJoinedOn(enr?.joinedOn || todayIso());
    setTransferClassId(otherClass?.id || '');
    setTransferDate(todayIso());
    setStudentModal({mode: 'edit', student: s, enrollment: enr});
  };

  const saveStudent = async () => {
    setBusy(true);
    try {
      if (studentModal.mode === 'edit') {
        const s = studentModal.student;
        if (studentName.trim() !== s.name) {
          await onMutate('saveStudent', {student: {id: s.id, name: studentName}});
        }
        const enr = studentModal.enrollment;
        if (enr && studentJoinedOn && studentJoinedOn !== enr.joinedOn) {
          await onMutate('updateEnrollmentDate', {enrollmentId: enr.id, studentId: s.id, classId: s.officialGroupId, joinedOn: studentJoinedOn});
        }
        toast({title: 'Student updated', message: studentName, tone: 'success'});
      } else {
        await onMutate('saveStudent', {
          student: {name: studentName, classId: studentClassId, joinedOn: studentJoinedOn || todayIso()},
        });
        toast({title: 'Student added', message: studentName, tone: 'success'});
      }
      setStudentModal(null);
    } catch (e) {
      toast({title: 'Save failed', message: e?.message || 'Could not save student.', tone: 'danger'});
    } finally {
      setBusy(false);
    }
  };

  const handleTransferStudent = async () => {
    const s = studentModal?.student;
    if (!s || !transferClassId || transferClassId === s.officialGroupId) return;
    setBusy(true);
    try {
      await onMutate('transferStudent', {
        studentId: s.id,
        toClassId: transferClassId,
        effectiveDate: transferDate || todayIso(),
      });
      const destName = classById.get(transferClassId)?.name || transferClassId;
      toast({title: 'Student moved', message: `${s.name} moved to ${destName} (effective ${transferDate || todayIso()}).`, tone: 'success'});
      setStudentModal(null);
    } catch (e) {
      toast({title: 'Transfer failed', message: e?.message || 'Could not move student.', tone: 'danger'});
    } finally {
      setBusy(false);
    }
  };

  const archiveStudent = async (s) => {
    try {
      await onMutate('archiveStudent', {studentId: s.id});
      toast({title: 'Student archived', message: `${s.name} moved to archive.`, tone: 'info'});
    } catch (e) {
      toast({title: 'Archive failed', message: e?.message, tone: 'danger'});
    }
  };

  const archiveClass = async (c) => {
    try {
      const studentCount = (data.students || []).filter((s) => s.officialGroupId === c.id).length;
      await onMutate('archiveClass', {classId: c.id});
      toast({
        title: 'Class archived',
        message: studentCount
          ? `${c.name} and ${studentCount} ${studentCount === 1 ? 'student' : 'students'} moved to Archives in Settings.`
          : `${c.name} can be restored in Settings.`,
        tone: 'info',
      });
    } catch (e) {
      toast({title: 'Archive failed', message: e?.message, tone: 'danger'});
    }
  };

  const confirmBulkImport = async () => {
    if (!bulkPlan?.ready?.length) return;
    setBusy(true);
    try {
      await onMutate('importStudents', {
        joinedOn: bulkJoinedOn || todayIso(),
        students: bulkPlan.ready.map((r) => ({name: r.name, sourceName: r.name, classId: r.classId})),
      });
      toast({title: 'Students imported', message: `Added ${bulkPlan.ready.length} students.`, tone: 'success'});
      setBulkOpen(false);
      setBulkText('');
    } catch (e) {
      toast({title: 'Import failed', message: e?.message, tone: 'danger'});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="nu-stack">
      <div className="nu-row nu-row--between">
        <div>
          <h1 className="edu-display" style={{fontSize: 28}}>Groups & Roster</h1>
          <p className="edu-small" style={{marginTop: 4}}>
            {activeClasses.length} active classes · {(data.students || []).length} enrolled students
          </p>
        </div>
        <div className="nu-row">
          <Button
            variant="secondary"
            icon="upload"
            onClick={() => setXlsOpen(true)}
          >
            Import .xls journal
          </Button>
          <Button variant="outline" icon="upload" onClick={() => { setBulkDefaultClass(activeClasses[0]?.id || ''); setBulkOpen(true); }} disabled={!activeClasses.length}>
            Bulk paste
          </Button>
          <Button variant="outline" icon="user" onClick={openAddStudent} disabled={!activeClasses.length}>
            Add student
          </Button>
          <Button icon="plus" onClick={onOpenAddClass}>Add class</Button>
        </div>
      </div>

      {/* Active Classes */}
      {activeClasses.length ? (
        <div className="nu-grid-3">
          {activeClasses.map((c) => {
            const classStudents = (data.students || []).filter((s) => s.officialGroupId === c.id);
            const count = classStudents.length;
            const g1 = classStudents.filter((s) => studentSubgroupEntries(s).some((e) => e.group === 1)).length;
            const g2 = classStudents.filter((s) => studentSubgroupEntries(s).some((e) => e.group === 2)).length;
            const meetings = Array.isArray(c.meetings) ? c.meetings : Object.values(c.meetings || {});
            const jm = journalMeta[c.id];
            const stampDate = (c.journalDate || jm?.date) ? formatShortDate(c.journalDate || jm.date) : '';
            return (
              <div key={c.id} className="nu-class-card">
                <div className="nu-class-card__head">
                  <div>
                    <div className="edu-title">{c.name}</div>
                    <div className="edu-meta">{c.subject}{c.room ? ` · ${c.room}` : ''}</div>
                  </div>
                  <Badge tone="info">
                    {count} {count === 1 ? 'student' : 'students'}
                    {(g1 > 0 || g2 > 0) ? ` · G1: ${g1} / G2: ${g2}` : ''}
                  </Badge>
                </div>
                <div className="nu-class-card__meta">
                  {c.scheduled === false ? (
                    <Badge>Unscheduled</Badge>
                  ) : (
                    meetings.map((m, idx) => (
                      <Badge key={`${m.weekday}_${m.start}_${idx}`}>{WEEKDAY_LABELS[m.weekday]} {m.start}–{m.end}</Badge>
                    ))
                  )}
                </div>
                {stampDate && (
                  <div className="nu-class-card__stamp">
                    journal dated: {stampDate}
                  </div>
                )}
                <div className="nu-row nu-row--between" style={{marginTop: 'auto', paddingTop: 6}}>
                  <Button size="sm" variant="secondary" onClick={() => onOpenSession(c.id, todayIso())}>Open today</Button>
                  <div className="nu-row" style={{gap: 6}}>
                    <Button size="sm" variant="ghost" onClick={() => onEditClass(c)}>Edit</Button>
                    <Button size="sm" variant="danger-soft" onClick={() => archiveClass(c)}>Archive</Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon="book"
            title="No active classes yet"
            action={
              <div className="nu-row">
                <Button variant="secondary" icon="upload" onClick={() => setXlsOpen(true)}>
                  Import .xls journal
                </Button>
                <Button icon="plus" onClick={onOpenAddClass}>Create your first class</Button>
              </div>
            }
          >
            Import an official .xls subject journal to automatically create classes, students, and groups, or add a class manually.
          </EmptyState>
        </Card>
      )}

      {/* Student Roster */}
      <Card
        title={`Students (${filteredStudents.length})`}
        action={
          <div className="nu-row" style={{gap: 8, flexWrap: 'wrap'}}>
            {hasAnySubgroups && (
              <div className="nu-row" role="group" aria-label="Filter by subgroup" style={{gap: 6}}>
                {[
                  {num: 1, activeBg: '#0f8a29', activeBorder: '#0f8a29', idleColor: '#0f8a29', idleBg: 'var(--edu-green-tint, #f0fff3)', idleBorder: '#7ad892'},
                  {num: 2, activeBg: '#e06324', activeBorder: '#e06324', idleColor: '#c2551a', idleBg: 'var(--edu-orange-tint, #fff5f0)', idleBorder: '#ffb896'},
                ].map(({num, activeBg, activeBorder, idleColor, idleBg, idleBorder}) => {
                  const active = selectedSubgroups.includes(num);
                  return (
                    <Button
                      key={num}
                      size="sm"
                      variant={active ? 'primary' : 'outline'}
                      aria-pressed={active}
                      onClick={() => toggleSubgroup(num)}
                      style={{
                        borderRadius: 999,
                        backgroundColor: active ? activeBg : idleBg,
                        borderColor: active ? activeBorder : idleBorder,
                        color: active ? '#ffffff' : idleColor,
                      }}
                    >
                      Group {num}
                    </Button>
                  );
                })}
              </div>
            )}
            <Select
              aria-label="Filter by class"
              value={selectedGroup}
              onChange={(e) => { setSelectedGroup(e.target.value); setPage(1); }}
              style={{width: 210}}
              options={[
                {value: 'all', label: 'All classes'},
                ...activeClasses.map((c) => ({value: c.id, label: c.name})),
              ]}
            />
          </div>
        }
      >
        {pageRows.length ? (
          <>
            <Table
              caption="Student roster"
              rows={pageRows}
              columns={[
                {
                  key: 'name',
                  header: 'Student',
                  render: (s) => (
                    <div className="edu-table__person">
                      <Avatar name={s.name} color={accentFor(s.id)} size="sm" />
                      <div>
                        <div>{s.name}</div>
                        {s.sourceName && s.sourceName !== s.name && (
                          <div className="edu-meta" title="Official name from uploaded Excel file">
                            Official: {s.sourceName}
                          </div>
                        )}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'group',
                  header: 'Class & Subgroup',
                  render: (s) => {
                    const subs = studentSubgroupEntries(s);
                    return (
                      <div className="nu-row" style={{gap: 6, flexWrap: 'wrap'}}>
                        <Badge tone="info">{classById.get(s.officialGroupId)?.name || s.officialGroupId}</Badge>
                        {subs.map((e) => (
                          <Badge key={e.subjectId} tone={e.group === 1 ? 'success' : 'warning'}>{e.label} · G{e.group}</Badge>
                        ))}
                      </div>
                    );
                  },
                },
                {
                  key: 'id',
                  header: 'Profile ID',
                  render: (s) => <span className="edu-meta">{s.id}</span>,
                },
                {
                  key: 'actions',
                  header: 'Actions',
                  numeric: true,
                  render: (s) => (
                    <div className="nu-row" style={{justifyContent: 'flex-end', gap: 6}}>
                      <Button size="sm" variant="ghost" onClick={() => openEditStudent(s)}>Edit / Move</Button>
                      <Button size="sm" variant="danger-soft" onClick={() => archiveStudent(s)}>Archive</Button>
                    </div>
                  ),
                },
              ]}
            />
            {totalPages > 1 && (
              <div className="nu-row nu-row--between" style={{marginTop: 16}}>
                <span className="edu-small">
                  Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredStudents.length)} of {filteredStudents.length}
                </span>
                <Pagination page={safePage} totalPages={totalPages} onChange={setPage} />
              </div>
            )}
          </>
        ) : (
          <EmptyState icon="user" title="No students match this filter" action={activeClasses.length ? <Button icon="plus" onClick={openAddStudent}>Add student</Button> : null}>
            Add students individually, import an official .xls journal, or paste a roster.
          </EmptyState>
        )}
      </Card>

      {/* Add / Edit / Move Student Modal */}
      <Modal
        open={Boolean(studentModal)}
        onClose={() => setStudentModal(null)}
        title={studentModal?.mode === 'edit' ? 'Edit & Move Student' : 'Add Student'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setStudentModal(null)}>Cancel</Button>
            <Button icon="check" loading={busy} disabled={!studentName.trim()} onClick={saveStudent}>Save</Button>
          </>
        }
      >
        <div className="nu-stack nu-stack--sm">
          <Field label="Shown Name (Uzbek Latin)">
            <Input value={studentName} onChange={(e) => setStudentName(e.target.value)} placeholder="Full name" />
          </Field>
          {studentModal?.mode === 'edit' && studentModal.student?.sourceName && (
            <Field label="Official Name (from Excel — preserved for future uploads)">
              <Input value={studentModal.student.sourceName} disabled />
            </Field>
          )}
          {studentModal?.mode === 'add' && (
            <div className="nu-grid-even">
              <Field label="Official Group">
                <Select
                  value={studentClassId}
                  onChange={(e) => setStudentClassId(e.target.value)}
                  options={activeClasses.map((c) => ({value: c.id, label: c.name}))}
                />
              </Field>
              <Field label="Enrollment Start Date" hint="Choose an earlier date to include past lessons">
                <Input type="date" value={studentJoinedOn} onChange={(e) => setStudentJoinedOn(e.target.value)} />
              </Field>
            </div>
          )}
          {studentModal?.mode === 'edit' && studentModal.enrollment && (
            <Field label="Enrolled Since" hint="Backdate to include earlier lessons in this class">
              <Input type="date" value={studentJoinedOn} onChange={(e) => setStudentJoinedOn(e.target.value)} />
            </Field>
          )}
          {studentModal?.mode === 'edit' && activeClasses.length > 1 && (
            <div className="nu-stack nu-stack--sm" style={{paddingTop: 12, borderTop: '1px solid var(--edu-color-border)'}}>
              <div className="edu-label">Move to Another Class</div>
              <p className="edu-small">
                Closes the current enrollment and starts a new one on the chosen date. Past attendance and grades remain linked to this student.
              </p>
              <div className="nu-grid-even">
                <Field label="Destination Class">
                  <Select
                    value={transferClassId}
                    onChange={(e) => setTransferClassId(e.target.value)}
                    options={activeClasses
                      .filter((c) => c.id !== studentModal.student?.officialGroupId)
                      .map((c) => ({value: c.id, label: c.name}))}
                  />
                </Field>
                <Field label="Effective Date">
                  <Input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} />
                </Field>
              </div>
              <div className="nu-row" style={{justifyContent: 'flex-end'}}>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy}
                  disabled={!transferClassId}
                  onClick={handleTransferStudent}
                >
                  Move student
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Import .xls Subject Journal Modal */}
      <Modal
        open={xlsOpen}
        onClose={() => !xlsBusy && setXlsOpen(false)}
        size="lg"
        title="Import Official .xls Subject Journal"
        subtitle="Select up to 8 .xls files (Журнал предмета). Cyrillic names are converted to Uzbek Latin for display while preserving the official Excel name to prevent future duplicates."
      >
        {xlsOpen && (
          <XlsJournalImport
            data={data}
            onMutate={onMutate}
            onClose={() => setXlsOpen(false)}
            onBusyChange={setXlsBusy}
          />
        )}
      </Modal>

      {/* Bulk Paste Students Modal */}
      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        size="lg"
        title="Bulk Paste Students"
        subtitle="Paste one name per line, CSV, tab-separated rows, or a Markdown table."
        footer={
          <>
            <Button variant="ghost" onClick={() => setBulkOpen(false)}>Cancel</Button>
            <Button icon="check" loading={busy} disabled={!bulkPlan?.ready?.length} onClick={confirmBulkImport}>
              Import {bulkPlan?.ready?.length || 0} students
            </Button>
          </>
        }
      >
        <div className="nu-grid-even">
          <Field label="Default Group (used when a row has no group column)">
            <Select
              value={bulkDefaultClass}
              onChange={(e) => setBulkDefaultClass(e.target.value)}
              options={activeClasses.map((c) => ({value: c.id, label: c.name}))}
            />
          </Field>
          <Field label="Enrollment Start Date" hint="Defaults to today; choose an earlier date if backdating">
            <Input type="date" value={bulkJoinedOn} onChange={(e) => setBulkJoinedOn(e.target.value)} />
          </Field>
        </div>
        <Field label="Student List">
          <Textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'Amina Yusuf\nDaniel Okoro\nChidinma Obi'}
            style={{minHeight: 150}}
          />
        </Field>
        {bulkPlan?.error && <Alert tone="danger" title="Parse error">{bulkPlan.error}</Alert>}
        {bulkPlan && !bulkPlan.error && (
          <Alert tone={bulkPlan.ready.length ? 'success' : 'warning'} title="Import preview">
            {bulkPlan.ready.length} ready to import · {bulkPlan.duplicates?.length || 0} duplicates skipped · {bulkPlan.unresolved?.length || 0} unresolved groups.
          </Alert>
        )}
      </Modal>
    </div>
  );
}
