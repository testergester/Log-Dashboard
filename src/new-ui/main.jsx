import React, {useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../design-system/tokens.css';
import '../design-system/components.css';
import './app.css';
import {
  Alert,
  AppShell,
  Badge,
  Button,
  EduRoot,
  Field,
  IconButton,
  Input,
  Logo,
  Modal,
  NavItem,
  SearchField,
  Select,
  Sidebar,
  Spinner,
  ThemeToggle,
  TopBar,
  useToast,
} from '../design-system/index.js';
import {AuthScreen} from './AuthScreen.jsx';
import {HomeView} from './HomeView.jsx';
import {RightRail} from './RightRail.jsx';
import {SessionView} from './SessionView.jsx';
import {GroupsView} from './GroupsView.jsx';
import {MarkbookView} from './MarkbookView.jsx';
import {AnalysisView} from './AnalysisView.jsx';
import {SettingsView} from './SettingsView.jsx';
import {XlsJournalImport} from './XlsJournalImport.jsx';
import {TimetableImportModal} from './TimetableImportModal.jsx';
import {ErrorBoundary} from './ErrorBoundary.jsx';
import {installCrashLog, recordStep} from '../crash-log.js';
import {accentFor, todayIso, useWorkspace} from './useWorkspace.js';

installCrashLog({page: 'main', version: '2.0.0'});
import {
  customCardColors,
  isCustomHexColor,
  labelForClassColor,
  readClassColors,
  setClassColor,
  suggestUnusedColors,
} from './class-colors.js';

const WEEKDAY_OPTIONS = [
  {value: '1', label: 'Monday'},
  {value: '2', label: 'Tuesday'},
  {value: '3', label: 'Wednesday'},
  {value: '4', label: 'Thursday'},
  {value: '5', label: 'Friday'},
  {value: '6', label: 'Saturday'},
  {value: '7', label: 'Sunday'},
];

function UnifiedApp() {
  const ws = useWorkspace();
  const toast = useToast();
  const [view, setViewState] = useState('home'); // home | session | groups | markbook | analysis | settings
  const setView = (next) => {
    setViewState(next);
    recordStep('view-change', {view: next});
  };
  const [selectedDate, setSelectedDate] = useState(() => todayIso());
  const [sessionTarget, setSessionTarget] = useState(null); // {classId, date, sessionKey}
  const [searchQuery, setSearchQuery] = useState('');

  // Add / Edit class modal & Timetable import modal
  const [classModal, setClassModal] = useState(null); // {mode:'add'|'edit', cls?}
  const [classModalTab, setClassModalTab] = useState('xls'); // 'xls' | 'manual'
  const [xlsBusy, setXlsBusy] = useState(false);
  const [timetableImportOpen, setTimetableImportOpen] = useState(false);
  const xlsImportRef = useRef(null);
  const [clsName, setClsName] = useState('');
  const [clsSubject, setClsSubject] = useState('');
  const [clsMeetings, setClsMeetings] = useState([{weekday: '1', start: '09:00', end: '10:00'}]);
  const [clsRoom, setClsRoom] = useState('');
  const [clsColor, setClsColor] = useState(''); // '' = Auto, preset id, or #rrggbb
  const [savingClass, setSavingClass] = useState(false);
  const [confirmDeleteClass, setConfirmDeleteClass] = useState(false);
  const [deletingClass, setDeletingClass] = useState(false);

  const openAddClass = () => {
    setClsName('');
    setClsSubject('');
    setClsMeetings([{weekday: '1', start: '09:00', end: '10:00'}]);
    setClsRoom('');
    setClsColor('');
    setConfirmDeleteClass(false);
    setClassModalTab('xls');
    setClassModal({mode: 'add'});
  };

  const openEditClass = (c) => {
    const rawMeetings = Array.isArray(c.meetings)
      ? c.meetings
      : Object.values(c.meetings || {});
    const normalized = rawMeetings.length
      ? [...rawMeetings]
          .sort((a, b) => Number(a.weekday) - Number(b.weekday) || String(a.start || '').localeCompare(String(b.start || '')))
          .map((m) => ({
            weekday: String(m.weekday || 1),
            start: m.start || c.start || '09:00',
            end: m.end || c.end || '10:00',
          }))
      : [{weekday: String(c.weekday || 1), start: c.start || '09:00', end: c.end || '10:00'}];
    const savedColors = readClassColors();
    setClsName(c.name || '');
    setClsSubject(c.subject || '');
    setClsMeetings(normalized);
    setClsRoom(c.room || rawMeetings[0]?.room || '');
    setClsColor(c.color || savedColors[c.id] || '');
    setConfirmDeleteClass(false);
    setClassModalTab('manual');
    setClassModal({mode: 'edit', cls: c});
  };

  const updateMeetingRow = (idx, patch) => {
    setClsMeetings((prev) => prev.map((m, i) => (i === idx ? {...m, ...patch} : m)));
  };

  const addMeetingRow = () => {
    setClsMeetings((prev) => {
      if (prev.length >= 28) return prev;
      const used = new Set(prev.map((m) => Number(m.weekday)));
      const nextDay = [1, 2, 3, 4, 5, 6, 7].find((d) => !used.has(d)) || Number(prev[prev.length - 1]?.weekday || 1);
      const last = prev[prev.length - 1] || {start: '09:00', end: '10:00'};
      if (used.has(nextDay)) {
        // Adding a 2nd slot on the same weekday: default to 1 hour after the last end time
        const endMins = Number(last.end.slice(0, 2)) * 60 + Number(last.end.slice(3, 5));
        const sM = Math.min(22 * 60, endMins + 15);
        const eM = Math.min(23 * 60 + 45, sM + 45);
        const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        return [...prev, {weekday: String(nextDay), start: fmt(sM), end: fmt(eM)}];
      }
      return [...prev, {weekday: String(nextDay), start: last.start, end: last.end}];
    });
  };

  const removeMeetingRow = (idx) => {
    setClsMeetings((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const meetingValidationError = (() => {
    if (!clsMeetings.length) return 'Add at least one weekly meeting slot.';
    for (const m of clsMeetings) {
      if (!m.start || !m.end || m.start >= m.end) return 'End time must be after start time for every slot.';
    }
    for (let i = 0; i < clsMeetings.length; i++) {
      for (let j = i + 1; j < clsMeetings.length; j++) {
        if (clsMeetings[i].weekday === clsMeetings[j].weekday && clsMeetings[i].start < clsMeetings[j].end && clsMeetings[i].end > clsMeetings[j].start) {
          return 'Two meetings on the same weekday cannot overlap in time.';
        }
      }
    }
    return '';
  })();

  const handleSaveClass = async () => {
    if (meetingValidationError) {
      toast({title: 'Check schedule', message: meetingValidationError, tone: 'danger'});
      return;
    }
    setSavingClass(true);
    try {
      const sorted = [...clsMeetings].sort((a, b) => Number(a.weekday) - Number(b.weekday) || String(a.start).localeCompare(String(b.start)));
      const [first, ...rest] = sorted;
      const saved = await ws.mutate('saveClass', {
        class: {
          ...(classModal?.mode === 'edit' ? {id: classModal.cls.id} : {}),
          name: clsName,
          subject: clsSubject,
          weekday: Number(first.weekday),
          start: first.start,
          end: first.end,
          room: clsRoom,
          color: clsColor || '',
          meetings: rest.map((m) => ({
            weekday: Number(m.weekday),
            start: m.start,
            end: m.end,
            room: clsRoom,
          })),
        },
      });
      const savedClassId = classModal?.mode === 'edit' ? classModal.cls.id : saved?.id;
      if (savedClassId) setClassColor(savedClassId, clsColor);
      setClassModal(null);
      toast({title: classModal?.mode === 'edit' ? 'Class updated' : 'Class created', message: clsName, tone: 'success'});
    } catch (e) {
      toast({title: 'Save failed', message: e?.message || 'Check time and overlap rules.', tone: 'danger'});
    } finally {
      setSavingClass(false);
    }
  };

  const handleDeleteClass = async () => {
    const target = classModal?.cls;
    if (!target || deletingClass) return;
    setDeletingClass(true);
    try {
      const studentCount = (ws.data.students || []).filter((s) => s.officialGroupId === target.id).length;
      await ws.mutate('archiveClass', {classId: target.id});
      if (sessionTarget?.classId === target.id) {
        setSessionTarget(null);
        setView('home');
      }
      setConfirmDeleteClass(false);
      setClassModal(null);
      toast({
        title: 'Class archived',
        message: studentCount
          ? `${target.name} and ${studentCount} ${studentCount === 1 ? 'student' : 'students'} moved to Archives in Settings.`
          : `${target.name} moved to Archives in Settings.`,
        tone: 'info',
      });
    } catch (e) {
      toast({title: 'Action failed', message: e?.message || 'Could not archive class.', tone: 'danger'});
    } finally {
      setDeletingClass(false);
    }
  };

  const openSession = (classId, date, sessionKey = '') => {
    setSessionTarget({classId, date, sessionKey: sessionKey || ''});
    setSelectedDate(date);
    ws.setAnchorDate(date);
    setView('session');
  };

  const handleSelectDate = (iso) => {
    setSelectedDate(iso);
    ws.setAnchorDate(iso);
    if (view === 'session' && sessionTarget) {
      setSessionTarget({...sessionTarget, date: iso, sessionKey: ''});
    }
  };

  if (!ws.authReady) {
    return (
      <div className="nu-auth-page">
        <div className="nu-row"><Spinner /><span>Connecting to Teaching Desk…</span></div>
      </div>
    );
  }

  if (!ws.user && !ws.isDemo) {
    return (
      <AuthScreen
        configured={ws.configured}
        emulatorMode={ws.emulatorMode}
        error={ws.error}
        onGoogle={ws.signInGoogle}
        onSchool={ws.signInSchool}
        onEmulator={ws.signInEmulator}
        onDemo={ws.startDemo}
      />
    );
  }

  const archivedCount =
    (ws.data.classes || []).filter((c) => !c.active).length +
    (ws.data.archivedStudents || []).length +
    (ws.data.archivedLogs || []).length;

  const sidebar = (
    <Sidebar
      collapsible
      logo={<Logo label="Teaching Desk" href="./index.html" />}
      footer={
        <>
          <div className="nu-sidebar-footer">
            <span className="nu-status-pill" title={ws.isDemo ? 'Preview Mode' : ws.online ? 'Connected' : 'Offline'}>
              <span className={`nu-status-dot${ws.online ? ' is-online' : ''}`} />
              <span className="nu-status-text">{ws.isDemo ? 'Preview Mode' : ws.online ? 'Connected' : 'Offline'}</span>
            </span>
          </div>
          <NavItem icon="logout" tone="danger" onClick={ws.signOut}>
            {ws.isDemo ? 'Exit Preview' : 'Sign Out'}
          </NavItem>
        </>
      }
    >
      <NavItem icon="home" active={view === 'home' || view === 'session'} onClick={() => setView('home')}>
        Home
      </NavItem>
      <NavItem icon="users" active={view === 'groups'} onClick={() => setView('groups')}>
        Groups
      </NavItem>
      <NavItem icon="document" active={view === 'markbook'} onClick={() => setView('markbook')}>
        Markbook
      </NavItem>
      <NavItem icon="bookmark" active={view === 'analysis'} onClick={() => setView('analysis')}>
        Analysis
      </NavItem>
      <NavItem icon="setting" count={archivedCount || undefined} active={view === 'settings'} onClick={() => setView('settings')}>
        Settings
      </NavItem>
    </Sidebar>
  );

  const rail = (
    <ErrorBoundary name="Sidebar Rail" resetKey={selectedDate}>
      <RightRail
        data={ws.data}
        draftScope={ws.draftScope}
        selectedDate={selectedDate}
        onSelectDate={handleSelectDate}
        onOpenSession={openSession}
        onNavigate={setView}
      />
    </ErrorBoundary>
  );

  const showRail = view === 'home';

  return (
    <AppShell className="edu-app--collapsed-sidebar" sidebar={sidebar} rail={showRail ? rail : null}>
      <TopBar>
        <SearchField
          placeholder="Search classes, students, rooms..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <ThemeToggle />
      </TopBar>

      {ws.isDemo && (
        <div style={{marginBottom: 18}}>
          <Alert
            tone="info"
            title="Interactive Preview Workspace"
            action={<Button size="sm" variant="secondary" onClick={ws.exitDemo}>Sign in with Firebase</Button>}
          >
            All edits work locally in memory. Sign in to sync with your live Firebase workspace.
          </Alert>
        </div>
      )}

      {ws.error && (
        <div style={{marginBottom: 18}}>
          <Alert tone="danger" title="Sync error">{ws.error}</Alert>
        </div>
      )}

      {view === 'home' && (
        <ErrorBoundary name="Home" resetKey={selectedDate}>
          <HomeView
            data={ws.data}
            draftScope={ws.draftScope}
            teacherName={ws.teacherName}
            selectedDate={selectedDate}
            onSelectDate={handleSelectDate}
            searchQuery={searchQuery}
            onOpenSession={openSession}
            onNavigate={setView}
            onOpenAddClass={openAddClass}
            onEditClass={openEditClass}
            onOpenImportTimetable={() => setTimetableImportOpen(true)}
            onMutate={ws.mutate}
          />
        </ErrorBoundary>
      )}

      {view === 'session' && sessionTarget && (
        <ErrorBoundary name="Session" resetKey={`${sessionTarget.classId}_${sessionTarget.date}_${sessionTarget.sessionKey || ''}`} onGoHome={() => setView('home')}>
          <SessionView
            data={ws.data}
            draftScope={ws.draftScope}
            classId={sessionTarget.classId}
            date={sessionTarget.date}
            sessionKey={sessionTarget.sessionKey || ''}
            onChangeDate={handleSelectDate}
            onChangeSessionKey={(nextSk) => setSessionTarget((prev) => (prev ? {...prev, sessionKey: nextSk || ''} : prev))}
            onBack={() => setView('home')}
            onMutate={ws.mutate}
          />
        </ErrorBoundary>
      )}

      {view === 'groups' && (
        <ErrorBoundary name="Groups" resetKey={view} onGoHome={() => setView('home')}>
          <GroupsView
            data={ws.data}
            searchQuery={searchQuery}
            onMutate={ws.mutate}
            onOpenSession={openSession}
            onOpenAddClass={openAddClass}
            onEditClass={openEditClass}
          />
        </ErrorBoundary>
      )}

      {view === 'markbook' && (
        <ErrorBoundary name="Markbook" resetKey={view} onGoHome={() => setView('home')}>
          <MarkbookView data={ws.data} onMutate={ws.mutate} />
        </ErrorBoundary>
      )}

      {view === 'analysis' && (
        <ErrorBoundary name="Analysis" resetKey={view} onGoHome={() => setView('home')}>
          <AnalysisView data={ws.data} searchQuery={searchQuery} />
        </ErrorBoundary>
      )}

      {view === 'settings' && (
        <ErrorBoundary name="Settings" resetKey={view} onGoHome={() => setView('home')}>
          <SettingsView
            data={ws.data}
            user={ws.user}
            onMutate={ws.mutate}
            isDemo={ws.isDemo}
            onSignOut={ws.signOut}
          />
        </ErrorBoundary>
      )}

      <Modal
        open={Boolean(classModal)}
        onClose={() => !xlsBusy && !savingClass && !deletingClass && setClassModal(null)}
        size={classModal?.mode === 'add' && classModalTab === 'xls' ? 'lg' : undefined}
        title={classModal?.mode === 'edit' ? 'Edit Class' : 'Add Class'}
        subtitle={
          classModal?.mode === 'add' && classModalTab === 'xls'
            ? 'Upload official .xls subject journal(s) to automatically create classes, students, and Group 1 / Group 2 subgroups.'
            : undefined
        }
        footer={
          classModal?.mode === 'edit' || classModalTab === 'manual' ? (
            classModal?.mode === 'edit' && confirmDeleteClass ? (
              <div className="nu-row nu-row--between" style={{width: '100%'}} role="alert">
                <span className="edu-small" style={{color: 'var(--edu-color-danger-text)', fontWeight: 600}}>
                  Archive {classModal.cls?.name}? You can restore it anytime in Settings.
                </span>
                <div className="nu-row" style={{gap: 8}}>
                  <Button size="sm" variant="ghost" disabled={deletingClass} onClick={() => setConfirmDeleteClass(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" variant="danger" icon="archive" loading={deletingClass} onClick={handleDeleteClass}>
                    Archive class
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {classModal?.mode === 'edit' && (
                  <Button
                    variant="danger-soft"
                    icon="trash"
                    disabled={savingClass || deletingClass}
                    onClick={() => setConfirmDeleteClass(true)}
                    style={{marginRight: 'auto'}}
                  >
                    Delete class
                  </Button>
                )}
                <Button variant="ghost" disabled={savingClass || deletingClass} onClick={() => setClassModal(null)}>Cancel</Button>
                <Button
                  icon="check"
                  loading={savingClass}
                  disabled={!clsName.trim() || !clsSubject.trim() || Boolean(meetingValidationError) || deletingClass}
                  onClick={handleSaveClass}
                >
                  {classModal?.mode === 'edit' ? 'Save Changes' : 'Create Class'}
                </Button>
              </>
            )
          ) : null
        }
      >
        {classModal?.mode === 'add' && (
          <div className="nu-row" role="tablist" style={{gap: 8, marginBottom: 14}}>
            <Button
              size="sm"
              role="tab"
              aria-selected={classModalTab === 'xls'}
              variant={classModalTab === 'xls' ? 'primary' : 'outline'}
              icon="upload"
              disabled={xlsBusy}
              onClick={() => {
                if (classModalTab === 'xls') {
                  xlsImportRef.current?.openPicker();
                } else {
                  setClassModalTab('xls');
                  setTimeout(() => xlsImportRef.current?.openPicker(), 0);
                }
              }}
              style={{borderRadius: 999}}
            >
              Upload .xls journal
            </Button>
            <Button
              size="sm"
              role="tab"
              aria-selected={classModalTab === 'manual'}
              variant={classModalTab === 'manual' ? 'primary' : 'outline'}
              icon="plus"
              disabled={xlsBusy}
              onClick={() => setClassModalTab('manual')}
              style={{borderRadius: 999}}
            >
              Manual entry
            </Button>
          </div>
        )}

        {classModal?.mode === 'add' && classModalTab === 'xls' ? (
          <XlsJournalImport
            ref={xlsImportRef}
            hideInlineButton
            data={ws.data}
            onMutate={ws.mutate}
            onClose={() => setClassModal(null)}
            onBusyChange={setXlsBusy}
          />
        ) : (
          <>
            <div className="nu-grid-even">
              <Field label="Class Name">
                <Input value={clsName} onChange={(e) => setClsName(e.target.value)} placeholder="e.g. Grade 10A" />
              </Field>
              <Field label="Subject">
                <Input value={clsSubject} onChange={(e) => setClsSubject(e.target.value)} placeholder="e.g. Mathematics" />
              </Field>
            </div>

            <div className="nu-meetings-section">
              <div className="nu-row nu-row--between">
                <div className="nu-row" style={{gap: 8}}>
                  <span className="edu-label">Weekly Schedule</span>
                  <Badge tone="info">{clsMeetings.length} {clsMeetings.length === 1 ? 'slot' : 'slots'}</Badge>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="plus"
                  disabled={clsMeetings.length >= 28}
                  onClick={addMeetingRow}
                >
                  Add slot
                </Button>
              </div>

              <div className="nu-meetings-list">
                {clsMeetings.map((m, idx) => (
                  <div key={idx} className="nu-meeting-row">
                    <Field label={idx === 0 ? 'Weekday' : undefined}>
                      <Select
                        aria-label={`Meeting ${idx + 1} weekday`}
                        value={m.weekday}
                        onChange={(e) => updateMeetingRow(idx, {weekday: e.target.value})}
                        options={WEEKDAY_OPTIONS}
                      />
                    </Field>
                    <Field label={idx === 0 ? 'Start' : undefined}>
                      <Input
                        type="time"
                        aria-label={`Meeting ${idx + 1} start time`}
                        value={m.start}
                        onChange={(e) => updateMeetingRow(idx, {start: e.target.value})}
                      />
                    </Field>
                    <Field label={idx === 0 ? 'End' : undefined}>
                      <Input
                        type="time"
                        aria-label={`Meeting ${idx + 1} end time`}
                        value={m.end}
                        onChange={(e) => updateMeetingRow(idx, {end: e.target.value})}
                      />
                    </Field>
                    <div className={idx === 0 ? 'nu-meeting-row__remove nu-meeting-row__remove--first' : 'nu-meeting-row__remove'}>
                      <IconButton
                        size="sm"
                        svgIcon="trash"
                        label={`Remove meeting ${idx + 1}`}
                        disabled={clsMeetings.length <= 1}
                        onClick={() => removeMeetingRow(idx)}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {meetingValidationError && (
                <Alert tone="danger" title="Check schedule">{meetingValidationError}</Alert>
              )}
            </div>

            <Field label="Room" optional>
              <Input value={clsRoom} onChange={(e) => setClsRoom(e.target.value)} placeholder="e.g. Room 204" />
            </Field>

            <div className="nu-color-section">
              <div className="nu-row nu-row--between">
                <span className="edu-label">Card Color</span>
                <span className="edu-small">{labelForClassColor(clsColor)}</span>
              </div>
              {(() => {
                const savedColors = readClassColors();
                const otherClasses = (ws.data.classes || []).filter(
                  (c) => c.active && c.id !== classModal?.cls?.id,
                );
                const suggestedSwatches = suggestUnusedColors(otherClasses, savedColors, accentFor, {
                  currentColor: clsColor,
                  limit: 7,
                });
                const isCustomSelected =
                  isCustomHexColor(clsColor) && !suggestedSwatches.some((s) => s.id === clsColor);
                return (
                  <div className="nu-color-picker" role="radiogroup" aria-label="Class card color">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={clsColor === ''}
                      aria-label="Auto color"
                      title="Auto color"
                      className={`nu-color-swatch nu-color-swatch--auto${clsColor === '' ? ' is-selected' : ''}`}
                      onClick={() => setClsColor('')}
                    >
                      A
                    </button>
                    {suggestedSwatches.map((swatch) => (
                      <button
                        key={swatch.id}
                        type="button"
                        role="radio"
                        aria-checked={clsColor === swatch.id}
                        aria-label={swatch.label}
                        title={`${swatch.label} (unused)`}
                        className={`nu-color-swatch${clsColor === swatch.id ? ' is-selected' : ''}`}
                        style={{'--nu-swatch-color': swatch.hex}}
                        onClick={() => setClsColor(swatch.id)}
                      />
                    ))}
                    <label
                      className={`nu-color-custom${isCustomSelected ? ' is-selected' : ''}`}
                      title="Pick any custom color"
                      style={isCustomSelected ? {'--nu-swatch-color': clsColor} : undefined}
                    >
                      <input
                        type="color"
                        aria-label="Custom class card color"
                        value={isCustomHexColor(clsColor) ? clsColor : '#0077ff'}
                        onChange={(e) => setClsColor(e.target.value)}
                      />
                      <span className="nu-color-custom__icon" aria-hidden="true">+</span>
                    </label>
                  </div>
                );
              })()}

              {(() => {
                const previewColor = clsColor || accentFor(classModal?.cls?.id || clsName || 'new');
                const custom = isCustomHexColor(previewColor) ? customCardColors(previewColor) : null;
                const firstSlot = clsMeetings[0] || {start: '09:00', end: '10:00'};
                return (
                  <div
                    className={`nu-color-preview edu-week-cal__event ${custom ? 'edu-week-cal__event--custom' : `edu-week-cal__event--${previewColor}`}`}
                    style={custom ? custom.cssVars : undefined}
                  >
                    <span className="edu-week-cal__event-title">
                      {clsName.trim() || 'Class preview'}
                    </span>
                    <span className="edu-week-cal__event-meta">
                      {firstSlot.start}–{firstSlot.end}{clsRoom.trim() ? ` · ${clsRoom.trim()}` : clsSubject.trim() ? ` · ${clsSubject.trim()}` : ''}
                    </span>
                  </div>
                );
              })()}
            </div>
          </>
        )}
      </Modal>

      <TimetableImportModal
        open={timetableImportOpen}
        onClose={() => setTimetableImportOpen(false)}
        data={ws.data}
        onMutate={ws.mutate}
      />
    </AppShell>
  );
}

createRoot(document.getElementById('new-ui-root')).render(
  <React.StrictMode>
    <EduRoot defaultTheme="light">
      <ErrorBoundary name="Teaching Desk">
        <UnifiedApp />
      </ErrorBoundary>
    </EduRoot>
  </React.StrictMode>,
);
