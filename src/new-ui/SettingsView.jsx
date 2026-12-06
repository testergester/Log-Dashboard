import React, {useEffect, useMemo, useState} from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Field,
  Input,
  ScrollArea,
  Select,
  Switch,
  Tabs,
  useToast,
} from '../design-system/index.js';
import {buildAuditLogCsv, downloadCsv} from '../csv-export.js';
import {
  clearCrashLog,
  downloadCrashLogJson,
  isRemoteReportingEnabled,
  readCrashLog,
  setRemoteReportingEnabled,
  subscribeCrashLog,
} from '../crash-log.js';

const ARCHIVE_TAB_LABELS = {
  classes: {singular: 'class', plural: 'classes'},
  students: {singular: 'student', plural: 'students'},
  lessons: {singular: 'lesson', plural: 'lessons'},
};

const logKey = (l) => `${l.classId}::${l.date}::${l.sessionKey || ''}`;

export function SettingsView({data, user, onMutate, isDemo, onSignOut}) {
  const toast = useToast();
  const s = data.gradingSettings || {};
  const [teacherName, setTeacherName] = useState(s.teacherName || '');
  const [schoolName, setSchoolName] = useState(s.schoolName || '');
  const [academicYear, setAcademicYear] = useState(s.academicYear || '2026-2027');
  const [currentTerm, setCurrentTerm] = useState(String(s.currentTerm || 1));
  const [saving, setSaving] = useState(false);
  const [archiveTab, setArchiveTab] = useState('classes');
  const [selectedByTab, setSelectedByTab] = useState({classes: [], students: [], lessons: []});
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [auditTab, setAuditTab] = useState('all');
  const [crashSnap, setCrashSnap] = useState(() => readCrashLog());
  const [crashViewTab, setCrashViewTab] = useState('errors');
  const [remoteReporting, setRemoteReporting] = useState(() => isRemoteReportingEnabled());

  useEffect(() => {
    const sync = () => {
      setCrashSnap(readCrashLog());
      setRemoteReporting(isRemoteReportingEnabled());
    };
    return subscribeCrashLog(sync);
  }, []);

  const auditEvents = useMemo(() => {
    const all = Array.isArray(data.auditLog) ? data.auditLog : [];
    if (auditTab === 'all') return all;
    if (auditTab === 'other') return all.filter((e) => !['grades', 'attendance'].includes(e.entity));
    return all.filter((e) => e.entity === auditTab);
  }, [data.auditLog, auditTab]);

  const archivedClasses = useMemo(
    () => (data.classes || []).filter((c) => !c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );
  const archivedStudents = useMemo(
    () => [...(data.archivedStudents || [])].sort((a, b) => a.name.localeCompare(b.name)),
    [data.archivedStudents],
  );
  const archivedLogs = useMemo(
    () => [...(data.archivedLogs || [])].sort((a, b) => b.date.localeCompare(a.date)),
    [data.archivedLogs],
  );
  const classNameById = useMemo(
    () => new Map((data.classes || []).map((c) => [c.id, c.name])),
    [data.classes],
  );

  const currentItemKeys = useMemo(() => {
    if (archiveTab === 'classes') return archivedClasses.map((c) => c.id);
    if (archiveTab === 'students') return archivedStudents.map((st) => st.id);
    return archivedLogs.map(logKey);
  }, [archiveTab, archivedClasses, archivedStudents, archivedLogs]);

  const currentKeySet = useMemo(() => new Set(currentItemKeys), [currentItemKeys]);
  const selectedKeys = useMemo(
    () => (selectedByTab[archiveTab] || []).filter((id) => currentKeySet.has(id)),
    [selectedByTab, archiveTab, currentKeySet],
  );
  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const totalCount = currentItemKeys.length;
  const selectedCount = selectedKeys.length;
  const allSelected = totalCount > 0 && selectedCount === totalCount;
  const someSelected = selectedCount > 0 && selectedCount < totalCount;
  const tabNoun = ARCHIVE_TAB_LABELS[archiveTab];

  const toggleItem = (itemKey) => {
    setSelectedByTab((prev) => {
      const current = (prev[archiveTab] || []).filter((id) => currentKeySet.has(id));
      const next = current.includes(itemKey)
        ? current.filter((id) => id !== itemKey)
        : [...current, itemKey];
      return {...prev, [archiveTab]: next};
    });
  };

  const toggleSelectAll = () => {
    setSelectedByTab((prev) => ({
      ...prev,
      [archiveTab]: allSelected ? [] : [...currentItemKeys],
    }));
  };

  const clearTabSelection = (tab) => {
    setSelectedByTab((prev) => ({...prev, [tab]: []}));
  };

  const saveProfile = async () => {
    setSaving(true);
    try {
      await onMutate('saveGradingSettings', {
        settings: {...s, teacherName, schoolName, academicYear, currentTerm: Number(currentTerm)},
      });
      toast({title: 'Settings saved', message: 'Workspace preferences updated.', tone: 'success'});
    } catch (e) {
      toast({title: 'Save failed', message: e?.message, tone: 'danger'});
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (action, fields, okMsg) => {
    try {
      await onMutate(action, fields);
      toast({title: 'Done', message: okMsg, tone: 'success'});
    } catch (e) {
      toast({title: 'Action failed', message: e?.message, tone: 'danger'});
    }
  };

  const deleteSelected = async () => {
    if (!selectedCount) return;
    setDeletingSelected(true);
    const tab = archiveTab;
    const count = selectedCount;
    const noun = count === 1 ? ARCHIVE_TAB_LABELS[tab].singular : ARCHIVE_TAB_LABELS[tab].plural;
    try {
      if (tab === 'classes') {
        await onMutate('bulkDeleteClasses', {classIds: selectedKeys});
      } else if (tab === 'students') {
        await onMutate('bulkDeleteStudents', {studentIds: selectedKeys});
      } else {
        const logs = archivedLogs
          .filter((l) => selectedSet.has(logKey(l)))
          .map((l) => ({classId: l.classId, date: l.date, sessionKey: l.sessionKey || ''}));
        await onMutate('bulkDeleteLogs', {logs});
      }
      clearTabSelection(tab);
      toast({title: 'Deleted permanently', message: `Permanently deleted ${count} ${noun}.`, tone: 'success'});
    } catch (e) {
      toast({title: 'Delete failed', message: e?.message || 'Could not delete selected records.', tone: 'danger'});
    } finally {
      setDeletingSelected(false);
    }
  };

  return (
    <div className="nu-stack">
      <div>
        <h1 className="edu-display" style={{fontSize: 28}}>Settings & Recovery</h1>
        <p className="edu-small" style={{marginTop: 4}}>Manage teacher profile, appearance, and archived records.</p>
      </div>

      <Card title="Workspace Profile">
        <div className="nu-grid-even">
          <Field label="Teacher Name">
            <Input value={teacherName} onChange={(e) => setTeacherName(e.target.value)} placeholder="Your display name" />
          </Field>
          <Field label="School Name" optional>
            <Input value={schoolName} onChange={(e) => setSchoolName(e.target.value)} placeholder="School or college" />
          </Field>
          <Field label="Academic Year">
            <Input value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} placeholder="2026-2027" />
          </Field>
          <Field label="Current Term">
            <Select value={currentTerm} onChange={(e) => setCurrentTerm(e.target.value)} options={[1, 2, 3, 4].map((t) => ({value: String(t), label: `Term ${t}`}))} />
          </Field>
        </div>
        <div className="nu-row" style={{justifyContent: 'flex-end', marginTop: 16}}>
          <Button icon="check" loading={saving} onClick={saveProfile}>Save Preferences</Button>
        </div>
      </Card>

      <Card title="Archives & Recovery">
        <Tabs
          label="Archive sections"
          value={archiveTab}
          onChange={setArchiveTab}
          tabs={[
            {value: 'classes', label: 'Classes', count: archivedClasses.length},
            {value: 'students', label: 'Students', count: archivedStudents.length},
            {value: 'lessons', label: 'Lessons', count: archivedLogs.length},
          ]}
        />
        <div style={{marginTop: 16}}>
          {totalCount > 0 && (
            <div className="nu-archive-toolbar">
              <Checkbox
                checked={allSelected}
                indeterminate={someSelected}
                onChange={toggleSelectAll}
                aria-label={`Select all archived ${tabNoun.plural}`}
                label={
                  <span className="nu-archive-toolbar__label">
                    {selectedCount > 0
                      ? `${selectedCount} of ${totalCount} ${tabNoun.plural} selected`
                      : `Select all ${tabNoun.plural} (${totalCount})`}
                  </span>
                }
              />
              {selectedCount > 0 && (
                <Button
                  size="sm"
                  variant="danger"
                  icon="trash"
                  loading={deletingSelected}
                  onClick={deleteSelected}
                >
                  Delete permanently ({selectedCount})
                </Button>
              )}
            </div>
          )}

          {archiveTab === 'classes' && (
            archivedClasses.length ? archivedClasses.map((c) => {
              const checked = selectedSet.has(c.id);
              return (
                <div key={c.id} className={`nu-archive-row${checked ? ' is-selected' : ''}`}>
                  <div className="nu-archive-row__head">
                    <div className="nu-archive-row__main">
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleItem(c.id)}
                        aria-label={`Select archived class ${c.name}`}
                      />
                      <div className="nu-archive-row__meta">
                        <strong>{c.name}</strong>
                        <span className="edu-small">· {c.subject}</span>
                      </div>
                    </div>
                    <div className="nu-row" style={{gap: 8}}>
                      <Button size="sm" variant="secondary" onClick={() => runAction('restoreClass', {classId: c.id}, `Restored ${c.name}.`)}>Restore</Button>
                      <Button size="sm" variant="danger-soft" onClick={() => runAction('deleteClass', {classId: c.id}, `Deleted ${c.name}.`)}>Delete</Button>
                    </div>
                  </div>
                </div>
              );
            }) : <EmptyState icon="archive" title="No archived classes">Archived classes will appear here for recovery.</EmptyState>
          )}

          {archiveTab === 'students' && (
            archivedStudents.length ? archivedStudents.map((st) => {
              const checked = selectedSet.has(st.id);
              return (
                <div key={st.id} className={`nu-archive-row${checked ? ' is-selected' : ''}`}>
                  <div className="nu-archive-row__head">
                    <div className="nu-archive-row__main">
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleItem(st.id)}
                        aria-label={`Select archived student ${st.name}`}
                      />
                      <div className="nu-archive-row__meta">
                        <strong>{st.name}</strong>
                        <Badge>{classNameById.get(st.officialGroupId) || st.officialGroupId}</Badge>
                      </div>
                    </div>
                    <div className="nu-row" style={{gap: 8}}>
                      <Button size="sm" variant="secondary" onClick={() => runAction('restoreStudent', {studentId: st.id}, `Restored ${st.name}.`)}>Restore</Button>
                      <Button size="sm" variant="danger-soft" onClick={() => runAction('deleteStudent', {studentId: st.id}, `Deleted ${st.name}.`)}>Delete</Button>
                    </div>
                  </div>
                </div>
              );
            }) : <EmptyState icon="archive" title="No archived students">Archived student profiles can be restored with their original IDs.</EmptyState>
          )}

          {archiveTab === 'lessons' && (
            archivedLogs.length ? archivedLogs.map((l) => {
              const id = logKey(l);
              const checked = selectedSet.has(id);
              return (
                <div key={id} className={`nu-archive-row${checked ? ' is-selected' : ''}`}>
                  <div className="nu-archive-row__head">
                    <div className="nu-archive-row__main">
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleItem(id)}
                        aria-label={`Select archived lesson ${l.className} on ${l.date}`}
                      />
                      <div className="nu-archive-row__meta">
                        <strong>{l.className}</strong>
                        <span className="edu-small">· {l.date}{l.sessionKey ? ` · Session ${l.sessionKey}` : ''}</span>
                      </div>
                    </div>
                    <div className="nu-row" style={{gap: 8}}>
                      <Button size="sm" variant="secondary" onClick={() => runAction('restoreLog', {classId: l.classId, date: l.date, sessionKey: l.sessionKey || ''}, 'Lesson restored.')}>Restore</Button>
                      <Button size="sm" variant="danger-soft" onClick={() => runAction('deleteLog', {classId: l.classId, date: l.date, sessionKey: l.sessionKey || ''}, 'Lesson deleted permanently.')}>Delete</Button>
                    </div>
                  </div>
                  {l.archiveReason && <p className="nu-archive-row__body">Reason: {l.archiveReason}</p>}
                </div>
              );
            }) : <EmptyState icon="archive" title="No archived lessons">Archived lesson logs in the loaded date range appear here.</EmptyState>
          )}
        </div>
      </Card>

      {/* Append-Only Change Audit Log */}
      <Card
        title="Change Audit Log"
        action={
          <Button
            size="sm"
            variant="outline"
            icon="download"
            disabled={!auditEvents.length}
            onClick={() => {
              downloadCsv(buildAuditLogCsv(auditEvents), `audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
              toast({title: 'Audit log exported', message: `Exported ${auditEvents.length} audit entries.`, tone: 'success'});
            }}
          >
            Export CSV
          </Button>
        }
      >
        <div className="nu-stack nu-stack--sm">
          <p className="edu-small">
            Append-only log of grade, attendance, lesson, and student transfer changes (last 200 entries).
          </p>
          <Tabs
            label="Audit categories"
            value={auditTab}
            onChange={setAuditTab}
            tabs={[
              {value: 'all', label: 'All', count: (data.auditLog || []).length},
              {value: 'grades', label: 'Grades', count: (data.auditLog || []).filter((e) => e.entity === 'grades').length},
              {value: 'attendance', label: 'Attendance', count: (data.auditLog || []).filter((e) => e.entity === 'attendance').length},
              {value: 'other', label: 'Transfers & Lessons', count: (data.auditLog || []).filter((e) => !['grades', 'attendance'].includes(e.entity)).length},
            ]}
          />
          {auditEvents.length ? (
            <ScrollArea maxHeight={300}>
              <div className="nu-stack nu-stack--sm">
                {auditEvents.map((e) => (
                  <div key={e.id} className="nu-archive-row">
                    <div className="nu-archive-row__head">
                      <div className="nu-archive-row__meta" style={{flexWrap: 'wrap', gap: 6}}>
                        <Badge tone={e.entity === 'grades' ? 'highlight' : e.entity === 'attendance' ? 'info' : 'success'}>
                          {e.entity || e.action}
                        </Badge>
                        <strong>{e.summary || e.action}</strong>
                      </div>
                      <span className="edu-meta">
                        {e.actorName || e.actorUid} · {e.createdAt ? new Date(e.createdAt).toLocaleString() : ''}
                      </span>
                    </div>
                    {e.diff && <p className="nu-archive-row__body">{e.diff}</p>}
                  </div>
                ))}
              </div>
            </ScrollArea>
          ) : (
            <EmptyState icon="document" title="No audit entries yet">
              Saving attendance, marks, formative grades, or moving a student automatically records an immutable audit trail here.
            </EmptyState>
          )}
        </div>
      </Card>

      {/* Site-Wide Crash Log & Production Diagnostics */}
      <Card
        title="Crash Log & Diagnostics"
        action={
          <div className="nu-row" style={{gap: 8}}>
            <Button size="sm" variant="secondary" icon="download" onClick={() => { downloadCrashLogJson(); toast({title: 'Crash log downloaded', message: 'Saved sanitized diagnostics JSON.', tone: 'info'}); }}>
              Download JSON
            </Button>
            <Button size="sm" variant="danger-soft" onClick={() => { clearCrashLog(); toast({title: 'Device logs cleared', message: 'Teaching records are untouched.', tone: 'info'}); }}>
              Clear Logs
            </Button>
          </div>
        }
      >
        <div className="nu-stack nu-stack--sm">
          <div className="nu-row nu-row--between" style={{flexWrap: 'wrap', gap: 10}}>
            <p className="edu-small">
              Privacy-scrubbed errors &amp; activity trail stored locally on this device (7-day retention). Student names, emails, and tokens are redacted automatically.
            </p>
            <Switch
              checked={remoteReporting}
              onChange={(e) => setRemoteReportingEnabled(e.target.checked)}
              label="Send anonymized crash reports to server"
            />
          </div>
          <Tabs
            label="Crash log sections"
            value={crashViewTab}
            onChange={setCrashViewTab}
            tabs={[
              {value: 'errors', label: 'Errors', count: crashSnap.errors.length},
              {value: 'steps', label: 'Activity Trail', count: crashSnap.steps.length},
            ]}
          />
          {crashViewTab === 'errors' ? (
            crashSnap.errors.length ? (
              <ScrollArea maxHeight={280}>
                <div className="nu-stack nu-stack--sm">
                  {crashSnap.errors.slice(0, 30).map((err) => (
                    <div key={err.id} className="nu-archive-row">
                      <div className="nu-archive-row__head">
                        <div className="nu-archive-row__meta" style={{flexWrap: 'wrap', gap: 6}}>
                          <Badge tone="danger">{err.kind}</Badge>
                          <Badge>{err.page}</Badge>
                          <strong>{err.name}: {err.message}</strong>
                        </div>
                        <span className="edu-meta">{new Date(err.time).toLocaleString()}</span>
                      </div>
                      {err.stack?.length > 0 && (
                        <p className="nu-archive-row__body" style={{fontFamily: 'monospace', fontSize: 11}}>
                          {err.stack.slice(0, 4).join(' ← ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            ) : (
              <EmptyState icon="check" title="No crashes recorded">
                No runtime, network, or rendering errors have been logged on this device in the past 7 days.
              </EmptyState>
            )
          ) : (
            crashSnap.steps.length ? (
              <ScrollArea maxHeight={260}>
                <div className="nu-stack nu-stack--sm">
                  {crashSnap.steps.slice(0, 60).map((st) => (
                    <div key={st.id} className="nu-row nu-row--between" style={{fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--edu-color-track)'}}>
                      <span>
                        <Badge>{st.event}</Badge>{' '}
                        {st.action && <strong>{st.action}</strong>}{' '}
                        {st.view && <span>({st.view})</span>}{' '}
                        {st.target && <span className="edu-meta">{st.target}</span>}
                        {st.durationMs != null && <span className="edu-meta"> · {st.durationMs}ms</span>}
                      </span>
                      <span className="edu-meta">{new Date(st.time).toLocaleTimeString()}</span>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            ) : (
              <EmptyState icon="document" title="No activity logged yet">Navigation and request breadcrumbs appear here automatically.</EmptyState>
            )
          )}
        </div>
      </Card>

      <Card title="Editions & Account">
        <div className="nu-stack nu-stack--sm">
          <div className="nu-row nu-row--between">
            <div className="edu-small">
              {isDemo
                ? 'Running in local Preview Mode (not synced to Firebase).'
                : user?.email
                  ? <>Signed in as <strong>{user.email}</strong> <span className="edu-meta">({user.uid.slice(0, 8)}…)</span></>
                  : 'Signed in'}
            </div>
            <Button variant="danger-soft" onClick={onSignOut}>{isDemo ? 'Exit Preview Mode' : 'Sign Out'}</Button>
          </div>
          <div className="nu-row">
            <Button variant="outline" onClick={() => { window.location.href = './classic.html'; }}>Open Classic Version</Button>
            {import.meta.env.DEV && (
              <Button variant="ghost" onClick={() => { window.location.href = './design-system.html'; }}>Design System Showcase</Button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
