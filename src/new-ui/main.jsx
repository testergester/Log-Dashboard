import React, {useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../design-system/tokens.css';
import '../design-system/components.css';
import './app.css';
import {
  Alert,
  AppShell,
  Button,
  EduRoot,
  Field,
  Input,
  Logo,
  Menu,
  Modal,
  NavItem,
  ProfileChip,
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
import {accentFor, todayIso, useWorkspace} from './useWorkspace.js';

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
  const [view, setView] = useState('home'); // home | session | groups | markbook | analysis | settings
  const [selectedDate, setSelectedDate] = useState(() => todayIso());
  const [sessionTarget, setSessionTarget] = useState(null); // {classId, date}
  const [searchQuery, setSearchQuery] = useState('');

  // Add / Edit class modal & Timetable import modal
  const [classModal, setClassModal] = useState(null); // {mode:'add'|'edit', cls?}
  const [classModalTab, setClassModalTab] = useState('xls'); // 'xls' | 'manual'
  const [xlsBusy, setXlsBusy] = useState(false);
  const [timetableImportOpen, setTimetableImportOpen] = useState(false);
  const xlsImportRef = useRef(null);
  const [clsName, setClsName] = useState('');
  const [clsSubject, setClsSubject] = useState('');
  const [clsWeekday, setClsWeekday] = useState('1');
  const [clsStart, setClsStart] = useState('09:00');
  const [clsEnd, setClsEnd] = useState('10:00');
  const [clsRoom, setClsRoom] = useState('');
  const [savingClass, setSavingClass] = useState(false);

  const openAddClass = () => {
    setClsName('');
    setClsSubject('');
    setClsWeekday('1');
    setClsStart('09:00');
    setClsEnd('10:00');
    setClsRoom('');
    setClassModalTab('xls');
    setClassModal({mode: 'add'});
  };

  const openEditClass = (c) => {
    setClsName(c.name || '');
    setClsSubject(c.subject || '');
    setClsWeekday(String(c.weekday || 1));
    setClsStart(c.start || '09:00');
    setClsEnd(c.end || '10:00');
    setClsRoom(c.room || '');
    setClassModalTab('manual');
    setClassModal({mode: 'edit', cls: c});
  };

  const handleSaveClass = async () => {
    setSavingClass(true);
    try {
      await ws.mutate('saveClass', {
        class: {
          ...(classModal?.mode === 'edit' ? {id: classModal.cls.id} : {}),
          name: clsName,
          subject: clsSubject,
          weekday: Number(clsWeekday),
          start: clsStart,
          end: clsEnd,
          room: clsRoom,
        },
      });
      setClassModal(null);
      toast({title: classModal?.mode === 'edit' ? 'Class updated' : 'Class created', message: clsName, tone: 'success'});
    } catch (e) {
      toast({title: 'Save failed', message: e?.message || 'Check time and overlap rules.', tone: 'danger'});
    } finally {
      setSavingClass(false);
    }
  };

  const openSession = (classId, date) => {
    setSessionTarget({classId, date});
    setSelectedDate(date);
    ws.setAnchorDate(date);
    setView('session');
  };

  const handleSelectDate = (iso) => {
    setSelectedDate(iso);
    ws.setAnchorDate(iso);
    if (view === 'session' && sessionTarget) {
      setSessionTarget({...sessionTarget, date: iso});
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
      logo={<Logo label="Edulog" href="./new-ui.html" />}
      footer={
        <>
          <div className="nu-sidebar-footer">
            <span className="nu-status-pill">
              <span className={`nu-status-dot${ws.online ? ' is-online' : ''}`} />
              {ws.isDemo ? 'Preview Mode' : ws.online ? 'Connected' : 'Offline'}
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
    <RightRail
      data={ws.data}
      teacherName={ws.teacherName}
      selectedDate={selectedDate}
      onSelectDate={handleSelectDate}
      onOpenSession={openSession}
      onNavigate={setView}
      onSignOut={ws.signOut}
      isDemo={ws.isDemo}
    />
  );

  const showRail = view === 'home';

  return (
    <AppShell sidebar={sidebar} rail={showRail ? rail : null}>
      <TopBar>
        <SearchField
          placeholder="Search classes, students, rooms..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <ThemeToggle />
        {!showRail && (
          <Menu
            label="Teacher profile menu"
            trigger={<ProfileChip name={ws.teacherName} color={accentFor(ws.teacherName)} />}
            items={[
              {label: 'Settings & Archives', icon: 'edit', onSelect: () => setView('settings')},
              'separator',
              {label: 'Switch to Astryx UI', icon: 'arrowLeft', onSelect: () => { window.location.href = './astryx.html'; }},
              {label: 'Switch to Classic UI', icon: 'arrowLeft', onSelect: () => { window.location.href = './index.html'; }},
              {label: 'Design System Showcase', icon: 'sparkle', onSelect: () => { window.location.href = './design-system.html'; }},
              'separator',
              {label: ws.isDemo ? 'Exit Preview Mode' : 'Sign Out', icon: 'trash', tone: 'danger', onSelect: ws.signOut},
            ]}
          />
        )}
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
        <HomeView
          data={ws.data}
          teacherName={ws.teacherName}
          selectedDate={selectedDate}
          onSelectDate={handleSelectDate}
          searchQuery={searchQuery}
          onOpenSession={openSession}
          onNavigate={setView}
          onOpenAddClass={openAddClass}
          onOpenImportTimetable={() => setTimetableImportOpen(true)}
          onMutate={ws.mutate}
        />
      )}

      {view === 'session' && sessionTarget && (
        <SessionView
          data={ws.data}
          classId={sessionTarget.classId}
          date={sessionTarget.date}
          onChangeDate={handleSelectDate}
          onBack={() => setView('home')}
          onMutate={ws.mutate}
        />
      )}

      {view === 'groups' && (
        <GroupsView
          data={ws.data}
          searchQuery={searchQuery}
          onMutate={ws.mutate}
          onOpenSession={openSession}
          onOpenAddClass={openAddClass}
          onEditClass={openEditClass}
        />
      )}

      {view === 'markbook' && (
        <MarkbookView data={ws.data} onMutate={ws.mutate} />
      )}

      {view === 'analysis' && (
        <AnalysisView data={ws.data} searchQuery={searchQuery} />
      )}

      {view === 'settings' && (
        <SettingsView
          data={ws.data}
          onMutate={ws.mutate}
          isDemo={ws.isDemo}
          onSignOut={ws.signOut}
        />
      )}

      <Modal
        open={Boolean(classModal)}
        onClose={() => !xlsBusy && !savingClass && setClassModal(null)}
        size={classModal?.mode === 'add' && classModalTab === 'xls' ? 'lg' : undefined}
        title={classModal?.mode === 'edit' ? 'Edit Class' : 'Add Class'}
        subtitle={
          classModal?.mode === 'add' && classModalTab === 'xls'
            ? 'Upload official .xls subject journal(s) to automatically create classes, students, and Group 1 / Group 2 subgroups.'
            : undefined
        }
        footer={
          classModal?.mode === 'edit' || classModalTab === 'manual' ? (
            <>
              <Button variant="ghost" onClick={() => setClassModal(null)}>Cancel</Button>
              <Button icon="check" loading={savingClass} disabled={!clsName.trim() || !clsSubject.trim()} onClick={handleSaveClass}>
                {classModal?.mode === 'edit' ? 'Save Changes' : 'Create Class'}
              </Button>
            </>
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
            <div className="nu-grid-3">
              <Field label="Weekday">
                <Select value={clsWeekday} onChange={(e) => setClsWeekday(e.target.value)} options={WEEKDAY_OPTIONS} />
              </Field>
              <Field label="Start">
                <Input type="time" value={clsStart} onChange={(e) => setClsStart(e.target.value)} />
              </Field>
              <Field label="End">
                <Input type="time" value={clsEnd} onChange={(e) => setClsEnd(e.target.value)} />
              </Field>
            </div>
            <Field label="Room" optional>
              <Input value={clsRoom} onChange={(e) => setClsRoom(e.target.value)} placeholder="e.g. Room 204" />
            </Field>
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
      <UnifiedApp />
    </EduRoot>
  </React.StrictMode>,
);
