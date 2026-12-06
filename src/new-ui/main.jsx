import React, {lazy, Suspense, useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../design-system/tokens.css';
import '../design-system/components.css';
import './app.css';
import {
  Alert,
  AppShell,
  Button,
  EduRoot,
  Logo,
  NavItem,
  SearchField,
  Sidebar,
  Spinner,
  ThemeToggle,
  TopBar,
} from '../design-system/index.js';
import {AuthScreen} from './AuthScreen.jsx';
import {HomeView} from './HomeView.jsx';
import {RightRail} from './RightRail.jsx';
import {ErrorBoundary} from './ErrorBoundary.jsx';
import {installCrashLog, recordStep} from '../crash-log.js';
import {todayIso, useWorkspace} from './useWorkspace.js';

installCrashLog({page: 'main', version: '2.0.0'});

// Secondary views & heavy modals are code-split and loaded lazily on demand.
const SessionView = lazy(() => import('./SessionView.jsx').then((m) => ({default: m.SessionView})));
const GroupsView = lazy(() => import('./GroupsView.jsx').then((m) => ({default: m.GroupsView})));
const MarkbookView = lazy(() => import('./MarkbookView.jsx').then((m) => ({default: m.MarkbookView})));
const AnalysisView = lazy(() => import('./AnalysisView.jsx').then((m) => ({default: m.AnalysisView})));
const SettingsView = lazy(() => import('./SettingsView.jsx').then((m) => ({default: m.SettingsView})));
const ClassEditorModal = lazy(() => import('./ClassEditorModal.jsx').then((m) => ({default: m.ClassEditorModal})));
const TimetableImportModal = lazy(() => import('./TimetableImportModal.jsx').then((m) => ({default: m.TimetableImportModal})));

function ViewFallback() {
  return (
    <div className="nu-row" style={{padding: '48px 0', justifyContent: 'center'}}>
      <Spinner />
      <span className="edu-small">Loading view…</span>
    </div>
  );
}

function UnifiedApp() {
  const ws = useWorkspace();
  const [view, setViewState] = useState('home'); // home | session | groups | markbook | analysis | settings
  const setView = (next) => {
    setViewState(next);
    recordStep('view-change', {view: next});
  };
  const [selectedDate, setSelectedDate] = useState(() => todayIso());
  const [sessionTarget, setSessionTarget] = useState(null); // {classId, date, sessionKey}
  const [searchQuery, setSearchQuery] = useState('');
  const [classModal, setClassModal] = useState(null); // {mode:'add'|'edit', cls?}
  const [timetableImportOpen, setTimetableImportOpen] = useState(false);

  const openAddClass = () => setClassModal({mode: 'add'});
  const openEditClass = (cls) => setClassModal({mode: 'edit', cls});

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

      <Suspense fallback={<ViewFallback />}>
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

        {classModal && (
          <ClassEditorModal
            classModal={classModal}
            data={ws.data}
            onMutate={ws.mutate}
            onClose={() => setClassModal(null)}
            onArchived={(archivedId) => {
              if (sessionTarget?.classId === archivedId) {
                setSessionTarget(null);
                setView('home');
              }
            }}
          />
        )}

        {timetableImportOpen && (
          <TimetableImportModal
            open={timetableImportOpen}
            onClose={() => setTimetableImportOpen(false)}
            data={ws.data}
            onMutate={ws.mutate}
          />
        )}
      </Suspense>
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
