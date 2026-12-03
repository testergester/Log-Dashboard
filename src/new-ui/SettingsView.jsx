import React, {useState} from 'react';
import {
  Badge,
  Button,
  Card,
  Divider,
  EmptyState,
  Field,
  Input,
  Select,
  Tabs,
  useToast,
} from '../design-system/index.js';

export function SettingsView({data, onMutate, isDemo, onSignOut}) {
  const toast = useToast();
  const s = data.gradingSettings || {};
  const [teacherName, setTeacherName] = useState(s.teacherName || '');
  const [schoolName, setSchoolName] = useState(s.schoolName || '');
  const [academicYear, setAcademicYear] = useState(s.academicYear || '2026-2027');
  const [currentTerm, setCurrentTerm] = useState(String(s.currentTerm || 1));
  const [saving, setSaving] = useState(false);
  const [archiveTab, setArchiveTab] = useState('classes');

  const archivedClasses = (data.classes || []).filter((c) => !c.active);
  const archivedStudents = data.archivedStudents || [];
  const archivedLogs = data.archivedLogs || [];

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
          {archiveTab === 'classes' && (
            archivedClasses.length ? archivedClasses.map((c) => (
              <div key={c.id} className="nu-history-item">
                <div className="nu-history-item__head">
                  <div><strong>{c.name}</strong> <span className="edu-small">· {c.subject}</span></div>
                  <div className="nu-row" style={{gap: 8}}>
                    <Button size="sm" variant="secondary" onClick={() => runAction('restoreClass', {classId: c.id}, `Restored ${c.name}.`)}>Restore</Button>
                    <Button size="sm" variant="danger-soft" onClick={() => runAction('deleteClass', {classId: c.id}, `Deleted ${c.name}.`)}>Delete</Button>
                  </div>
                </div>
              </div>
            )) : <EmptyState icon="archive" title="No archived classes">Archived classes will appear here for recovery.</EmptyState>
          )}

          {archiveTab === 'students' && (
            archivedStudents.length ? archivedStudents.map((st) => (
              <div key={st.id} className="nu-history-item">
                <div className="nu-history-item__head">
                  <div><strong>{st.name}</strong> <Badge>{st.officialGroupId}</Badge></div>
                  <Button size="sm" variant="secondary" onClick={() => runAction('restoreStudent', {studentId: st.id}, `Restored ${st.name}.`)}>Restore</Button>
                </div>
              </div>
            )) : <EmptyState icon="archive" title="No archived students">Archived student profiles can be restored with their original IDs.</EmptyState>
          )}

          {archiveTab === 'lessons' && (
            archivedLogs.length ? archivedLogs.map((l) => (
              <div key={`${l.classId}_${l.date}`} className="nu-history-item">
                <div className="nu-history-item__head">
                  <div><strong>{l.className}</strong> <span className="edu-small">· {l.date}</span></div>
                  <Button size="sm" variant="secondary" onClick={() => runAction('restoreLog', {classId: l.classId, date: l.date}, 'Lesson restored.')}>Restore</Button>
                </div>
                {l.archiveReason && <p className="nu-history-item__body">Reason: {l.archiveReason}</p>}
              </div>
            )) : <EmptyState icon="archive" title="No archived lessons">Archived lesson logs in the loaded date range appear here.</EmptyState>
          )}
        </div>
      </Card>

      <Card title="Editions & Account">
        <div className="nu-row nu-row--between">
          <div className="nu-row">
            <Button variant="secondary" onClick={() => { window.location.href = './astryx.html'; }}>Open Astryx Version</Button>
            <Button variant="outline" onClick={() => { window.location.href = './index.html'; }}>Open Classic Version</Button>
            <Button variant="ghost" onClick={() => { window.location.href = './design-system.html'; }}>Design System Showcase</Button>
          </div>
          <Button variant="danger-soft" onClick={onSignOut}>{isDemo ? 'Exit Preview Mode' : 'Sign Out'}</Button>
        </div>
      </Card>
    </div>
  );
}
