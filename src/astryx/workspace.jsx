import React, {useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPortal, flushSync} from 'react-dom';
import {Theme} from '@astryxdesign/core/theme';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import '../styles/styles.css';
import './workspace.css';
import dashboardHTML from '../../index.html?raw';
import analysisHTML from '../../analysis.html?raw';
import analysisStyles from '../styles/analysis.css?inline';

const isAnalysis = document.body.dataset.astryxView === 'analysis';
const classicURL = isAnalysis ? './analysis.html' : './index.html';

function DeskIcon({kind = 'desk'}) {
  const paths = {
    desk: <><rect x="3" y="4" width="18" height="17" rx="2.5" /><path d="M3 9.5h18M8 2.5v3M16 2.5v3M7.5 14h4M7.5 17.5h7" /></>,
    chart: <><path d="M4 19.5h16M7 16V11M12 16V6M17 16V9" /></>,
    spark: <><path d="m12 2.5 2.4 6.6L21 11.5l-6.6 2.4L12 20.5l-2.4-6.6L3 11.5l6.6-2.4z" /></>,
    layers: <><path d="m12 3 9 4.5-9 4.5-9-4.5L12 3z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></>,
    users: <><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 8.5a2.5 2.5 0 0 1 0 5M18 19a4 4 0 0 0-2.5-3.7" /></>,
    notes: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    calendar: <><rect x="3.5" y="4.5" width="17" height="16" rx="2.5" /><path d="M3.5 9.5h17M8 2.5v3M16 2.5v3" /></>,
    collapse: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 9l-3 3 3 3" /></>,
    expand: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M13 9l3 3-3 3" /></>,
  };
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>;
}

function Sidebar({groupFiltersNode, collapsed, onToggle}) {
  const todayLabel = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Tashkent',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date());

  return (
    <div className="studio-sidebar-inner">
      <div className="studio-sidebar-top">
        <div className="studio-brand-row">
          <a className="studio-brand" href="./astryx.html" aria-label="Teaching desk home">
            <span className="studio-mark"><DeskIcon kind="spark" /></span>
            <span className="studio-brand-text">
              <strong>Teaching Desk</strong>
              <small>{todayLabel} · Tashkent</small>
            </span>
          </a>
          <button
            type="button"
            className="studio-sidebar-toggle"
            onClick={onToggle}
            aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
            title={collapsed ? 'Show sidebar' : 'Hide sidebar'}
          >
            <DeskIcon kind={collapsed ? 'expand' : 'collapse'} />
          </button>
        </div>
        <span className="connection-state" id="connection-state" role="status">Not connected</span>
      </div>

      <div className="studio-nav-section">
        <span className="studio-section-label">Workspace</span>
        <nav className="astryx-navigation" aria-label="Main navigation">
          <Button id="nav-teaching-week" label="Teaching week" href="./astryx.html" variant={isAnalysis ? 'ghost' : 'secondary'} icon={<DeskIcon />} aria-current={!isAnalysis ? 'page' : undefined} />
          {!isAnalysis && <Button id="open-groups-button" label="Groups" variant="ghost" icon={<DeskIcon kind="users" />} />}
          {!isAnalysis && <Button id="open-markbook-button" label="Markbook & Grades" variant="ghost" icon={<DeskIcon kind="layers" />} />}
          <Button label="Analysis" href="./astryx-analysis.html" variant={isAnalysis ? 'secondary' : 'ghost'} icon={<DeskIcon kind="chart" />} aria-current={isAnalysis ? 'page' : undefined} />
        </nav>
      </div>

      {!isAnalysis && (
        <div className="studio-nav-section studio-actions-section">
          <span className="studio-section-label">Quick actions</span>
          <div className="topbar-actions">
            <Button id="add-class-button" label="Add class" variant="primary" icon={<span aria-hidden="true">＋</span>} />
            <Button id="school-admin-button" label="School Admin" variant="secondary" hidden />
            <Button id="import-timetable-button" label="Import timetable image" variant="secondary" />
            <Button id="bulk-students-button" label="Add students in bulk" variant="ghost" />
          </div>
        </div>
      )}

      {!isAnalysis && groupFiltersNode && (
        <div className="studio-nav-section studio-groups-section">
          <span className="studio-section-label">Your groups</span>
          <SharedContent nodes={[groupFiltersNode]} />
        </div>
      )}

      <div className="studio-sidebar-footer">
        <div className="astryx-utilities">
          <Button label="New UI" href="./new-ui.html" variant="primary" icon={<DeskIcon kind="spark" />} />
          <Button id="settings-button" label="Settings" variant="ghost" />
          <Button id="sign-out-button" label="Sign out" variant="ghost" hidden />
          <Button label="Classic version" href={classicURL} variant="secondary" />
        </div>
        <button
          type="button"
          className="studio-sidebar-hide-bottom"
          onClick={onToggle}
          aria-label="Hide sidebar"
        >
          <DeskIcon kind="collapse" />
          <span>Hide sidebar</span>
        </button>
        {!isAnalysis && (
          <div className="studio-shortcuts" aria-hidden="true">
            <span><kbd>⌘S</kbd> Save</span>
            <span><kbd>/</kbd> Search</span>
          </div>
        )}
      </div>
    </div>
  );
}

function SidebarRevealButtons({collapsed, onShow}) {
  if (!collapsed) return null;
  return (
    <>
      <button type="button" className="studio-reveal-btn studio-reveal-top" onClick={onShow} aria-label="Show sidebar">
        <DeskIcon kind="expand" />
        <span>Show menu</span>
      </button>
      <button type="button" className="studio-reveal-btn studio-reveal-bottom" onClick={onShow} aria-label="Show sidebar">
        <DeskIcon kind="expand" />
        <span>Menu</span>
      </button>
    </>
  );
}

function StageModeTabs() {
  const [mode, setMode] = useState('all');
  function choose(next) {
    setMode(next);
    const groupView = document.querySelector('#group-view');
    if (groupView) groupView.dataset.studioTab = next;
  }
  const tabs = [
    {id: 'all', label: 'Full studio', icon: 'layers'},
    {id: 'attendance', label: 'Attendance only', icon: 'users'},
    {id: 'lesson', label: 'Lesson studio', icon: 'notes'},
  ];
  return (
    <div className="studio-tab-bar" role="group" aria-label="Studio view mode">
      <div className="studio-tabs">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            className={`studio-tab${mode === tab.id ? ' is-active' : ''}`}
            aria-pressed={mode === tab.id}
            onClick={() => choose(tab.id)}
          >
            <DeskIcon kind={tab.icon} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function RightPanelControls({collapsed, onToggle}) {
  return (
    <button
      type="button"
      className="studio-right-toggle"
      onClick={onToggle}
      aria-label={collapsed ? 'Show lesson panel' : 'Hide lesson panel'}
      title={collapsed ? 'Show lesson panel' : 'Hide lesson panel'}
    >
      <DeskIcon kind={collapsed ? 'collapse' : 'expand'} />
      <span>{collapsed ? 'Lesson notes' : 'Hide'}</span>
    </button>
  );
}

function StudioPortals({header, groupFiltersNode, accessSlot, accessNodes, tabSlot, empty, revealSlot, rightToggleSlot, rightBottomHideSlot, rightRevealSlot}) {
  const [collapsed, setCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);

  function toggleSidebar() {
    setCollapsed(prev => {
      const next = !prev;
      const shell = document.querySelector('.app-shell');
      if (shell) shell.dataset.sidebarCollapsed = String(next);
      return next;
    });
  }

  function toggleRightPanel() {
    setRightCollapsed(prev => {
      const next = !prev;
      const shell = document.querySelector('.app-shell');
      if (shell) shell.dataset.rightCollapsed = String(next);
      return next;
    });
  }

  return (
    <Theme theme={neutralTheme} mode="light">
      {createPortal(<Sidebar groupFiltersNode={groupFiltersNode} collapsed={collapsed} onToggle={toggleSidebar} />, header)}
      {revealSlot && createPortal(<SidebarRevealButtons collapsed={collapsed} onShow={toggleSidebar} />, revealSlot)}
      {rightToggleSlot && createPortal(<RightPanelControls collapsed={false} onToggle={toggleRightPanel} />, rightToggleSlot)}
      {rightBottomHideSlot && createPortal(
        <button type="button" className="studio-right-hide-bottom" onClick={toggleRightPanel} aria-label="Hide lesson panel">
          <DeskIcon kind="expand" />
          <span>Hide lesson panel</span>
        </button>,
        rightBottomHideSlot
      )}
      {rightRevealSlot && rightCollapsed && createPortal(
        <>
          <button type="button" className="studio-reveal-btn studio-reveal-right-top" onClick={toggleRightPanel} aria-label="Show lesson panel">
            <DeskIcon kind="notes" />
            <span>Lesson panel</span>
          </button>
          <button type="button" className="studio-reveal-btn studio-reveal-right-bottom" onClick={toggleRightPanel} aria-label="Show lesson panel">
            <DeskIcon kind="notes" />
            <span>Logs</span>
          </button>
        </>,
        rightRevealSlot
      )}
      {createPortal(
        <Card id="access-panel" className="access-panel" padding={0} aria-labelledby="access-title">
          <div className="studio-access-hero" aria-hidden="true">
            <span className="studio-mark studio-mark-lg"><DeskIcon kind="spark" /></span>
            <div className="studio-access-pills">
              <span>Live Schedule</span>
              <span>Instant Attendance</span>
              <span>Lesson Studio</span>
            </div>
          </div>
          <SharedContent nodes={accessNodes} />
        </Card>,
        accessSlot
      )}
      {tabSlot && createPortal(<StageModeTabs />, tabSlot)}
      {empty && createPortal(
        <EmptyState
          headingLevel={2}
          title="Pick a class from your day strip above"
          description="Your scheduled classes appear across the top timeline. Select any class card to open its full-width attendance roster and lesson studio."
          icon={<DeskIcon kind="calendar" />}
        />,
        empty
      )}
    </Theme>
  );
}

function SharedContent({nodes}) {
  const host = useRef(null);
  useLayoutEffect(() => { host.current.replaceChildren(...nodes); }, [nodes]);
  return <div className="astryx-shared-content" ref={host} />;
}

function restructureLessonForm(source) {
  const form = source.querySelector('#lesson-form');
  if (!form) return;

  // 1. Compact metadata bar at top: Lesson Type | Lesson Status side-by-side
  const metaStrip = source.createElement('div');
  metaStrip.className = 'studio-lesson-meta-strip';
  const recordFieldsets = [...form.querySelectorAll('.record-fieldset')];
  recordFieldsets.forEach(fs => metaStrip.append(fs));

  // 2. Unit & Lesson Title side-by-side
  const titleRow = source.createElement('div');
  titleRow.className = 'studio-title-row';
  const unitWrap = source.createElement('div');
  const titleWrap = source.createElement('div');
  const unitLabel = form.querySelector('label[for="lesson-unit"]');
  const unitInput = form.querySelector('#lesson-unit');
  const titleLabel = form.querySelector('label[for="lesson-lessonTitle"]');
  const titleInput = form.querySelector('#lesson-lessonTitle');
  if (unitLabel && unitInput) unitWrap.append(unitLabel, unitInput);
  if (titleLabel && titleInput) titleWrap.append(titleLabel, titleInput);
  titleRow.append(unitWrap, titleWrap);

  // 3. Practical Side-by-Side Writing Canvas: Logs (left 60%) | Next-class notes + Rating + Save (right 40%)
  const canvas = source.createElement('div');
  canvas.className = 'studio-writing-canvas';

  const logsCol = source.createElement('div');
  logsCol.className = 'studio-notes-editor-wrap';
  const notesLabel = form.querySelector('#lesson-notes-label');
  const toolbar = form.querySelector('.lesson-notes-toolbar');
  const notesEditor = form.querySelector('#lesson-notes');
  if (notesLabel) logsCol.append(notesLabel);
  if (toolbar) logsCol.append(toolbar);
  if (notesEditor) logsCol.append(notesEditor);

  const followCol = source.createElement('div');
  followCol.className = 'studio-followup-col';
  const nextWrap = source.createElement('div');
  nextWrap.className = 'studio-next-wrap';
  const nextLabel = form.querySelector('label[for="lesson-nextClassNotes"]');
  const nextArea = form.querySelector('#lesson-nextClassNotes');
  if (nextLabel) nextWrap.append(nextLabel);
  if (nextArea) nextWrap.append(nextArea);

  const ratingFs = form.querySelector('.rating-fieldset');
  const actions = form.querySelector('.lesson-actions');
  followCol.append(nextWrap);
  if (ratingFs) followCol.append(ratingFs);
  if (actions) followCol.append(actions);

  canvas.append(logsCol, followCol);

  const context = form.querySelector('.lesson-context');
  const hint = form.querySelector('#record-features-hint');
  form.replaceChildren();
  if (context) form.append(context);
  if (hint) form.append(hint);
  form.append(metaStrip, titleRow, canvas);
}

function mountWorkspace() {
  const source = new DOMParser().parseFromString(isAnalysis ? analysisHTML : dashboardHTML, 'text/html');
  source.querySelectorAll('script').forEach(script => script.remove());

  const header = source.querySelector('.topbar');
  const access = source.querySelector('#access-panel');
  const accessSlot = source.createElement('div');
  const accessNodes = [...access.childNodes];
  access.replaceWith(accessSlot);

  header.replaceChildren();
  header.className = 'topbar astryx-topbar studio-sidebar';

  const revealSlot = source.createElement('div');
  revealSlot.className = 'studio-reveal-slot';
  header.after(revealSlot);

  let groupFiltersNode = null;
  if (!isAnalysis) {
    groupFiltersNode = source.querySelector('#class-filters');
    if (groupFiltersNode) groupFiltersNode.remove();
    restructureLessonForm(source);
  }

  const empty = source.querySelector('#teaching-empty');
  empty?.replaceChildren();

  let tabSlot = null;
  let rightToggleSlot = null;
  let rightBottomHideSlot = null;
  let rightRevealSlot = null;
  const groupView = source.querySelector('#group-view');
  if (groupView) {
    groupView.dataset.studioTab = 'all';
    tabSlot = source.createElement('div');
    tabSlot.className = 'studio-tab-slot';
    const groupHeading = groupView.querySelector('.group-view-heading');
    if (groupHeading) groupHeading.append(tabSlot);

    // Move Previous Lesson Notes FIRST right beneath the class hero header
    // so teachers can immediately review earlier notes before taking attendance or logging.
    const previousRecords = groupView.querySelector('#previous-records');
    if (previousRecords && groupHeading) {
      groupHeading.after(previousRecords);
    }

    const lessonHeading = groupView.querySelector('.lesson-heading');
    if (lessonHeading) {
      rightToggleSlot = source.createElement('div');
      rightToggleSlot.className = 'studio-right-toggle-slot';
      lessonHeading.append(rightToggleSlot);
    }
    const lessonColumn = groupView.querySelector('.lesson-column');
    if (lessonColumn) {
      rightBottomHideSlot = source.createElement('div');
      rightBottomHideSlot.className = 'studio-right-bottom-slot';
      lessonColumn.append(rightBottomHideSlot);
    }
    rightRevealSlot = source.createElement('div');
    rightRevealSlot.className = 'studio-right-reveal-slot';
    groupView.append(rightRevealSlot);
  }

  const workspace = document.querySelector('#astryx-workspace');
  workspace.replaceChildren(...source.body.childNodes);

  const root = createRoot(document.querySelector('#astryx-ui'));
  flushSync(() => root.render(
    <StudioPortals
      header={header}
      groupFiltersNode={groupFiltersNode}
      accessSlot={accessSlot}
      accessNodes={accessNodes}
      tabSlot={tabSlot}
      empty={empty}
      revealSlot={revealSlot}
      rightToggleSlot={rightToggleSlot}
      rightBottomHideSlot={rightBottomHideSlot}
      rightRevealSlot={rightRevealSlot}
    />
  ));

  document.querySelectorAll('#add-class-button, #bulk-students-button, #import-timetable-button, #open-groups-button, #open-markbook-button').forEach(button => {
    button.disabled = true;
  });
}

function enhanceStudentList() {
  const list = document.querySelector('#student-list');
  if (!list) return;

  const letters = {present: ['P', 'Present'], absent: ['A', 'Absent'], late: ['L', 'Late'], excused: ['E', 'Excused']};
  const closeAllPopovers = except => {
    list.querySelectorAll('.studio-note-cell.is-open').forEach(cell => {
      if (cell === except) return;
      cell.classList.remove('is-open');
      cell.querySelector('.studio-note-trigger')?.setAttribute('aria-expanded', 'false');
    });
  };

  function upgrade() {
    const rows = [...list.querySelectorAll('.student-row')];
    rows.forEach((row, idx) => {
      // 1. Shorten attendance buttons to P / A / L / E with full accessible labels & tooltips
      row.querySelectorAll('.attendance-group .choice-button').forEach(btn => {
        const entry = letters[btn.dataset.value];
        if (!entry || btn.textContent === entry[0]) return;
        btn.textContent = entry[0];
        btn.title = entry[1];
        btn.setAttribute('aria-label', entry[1]);
      });

      // 2. Replace inline note textarea with a compact icon trigger + relative popover
      const noteWrap = row.querySelector('.student-note-wrap');
      if (!noteWrap || noteWrap.closest('.studio-note-cell')) return;
      const textarea = noteWrap.querySelector('.student-note');
      if (!textarea) return;

      const cell = document.createElement('div');
      cell.className = 'studio-note-cell';
      if (rows.length > 2 && idx >= rows.length - 2) cell.classList.add('is-upward');

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'studio-note-trigger';
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-haspopup', 'dialog');
      const studentTitle = row.querySelector('.student-name-button')?.textContent || 'student';
      trigger.setAttribute('aria-label', `Note for ${studentTitle}`);
      trigger.title = textarea.value.trim() ? `Edit note for ${studentTitle}` : `Add note for ${studentTitle}`;
      trigger.classList.toggle('has-note', Boolean(textarea.value.trim()));
      trigger.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

      const popover = document.createElement('div');
      popover.className = 'studio-note-popover';
      popover.setAttribute('role', 'dialog');
      popover.setAttribute('aria-label', `Note for ${studentTitle}`);

      const popHead = document.createElement('div');
      popHead.className = 'studio-note-popover-head';
      const popTitle = document.createElement('strong');
      popTitle.textContent = studentTitle;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'studio-note-close';
      closeBtn.textContent = 'Done';
      closeBtn.addEventListener('click', () => {
        cell.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.focus();
      });
      popHead.append(popTitle, closeBtn);

      textarea.rows = 3;
      noteWrap.replaceWith(cell);
      popover.append(popHead, noteWrap);
      cell.append(trigger, popover);

      trigger.addEventListener('click', event => {
        event.stopPropagation();
        const opening = !cell.classList.contains('is-open');
        closeAllPopovers(opening ? cell : null);
        cell.classList.toggle('is-open', opening);
        trigger.setAttribute('aria-expanded', String(opening));
        if (opening) textarea.focus();
      });

      textarea.addEventListener('input', () => {
        const has = Boolean(textarea.value.trim());
        trigger.classList.toggle('has-note', has);
        trigger.title = has ? `Edit note for ${studentTitle}` : `Add note for ${studentTitle}`;
      });
    });
  }

  document.addEventListener('click', event => {
    if (!event.target.closest?.('.studio-note-cell')) closeAllPopovers(null);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && list.querySelector('.studio-note-cell.is-open')) {
      event.stopPropagation();
      closeAllPopovers(null);
    }
  });

  const observer = new MutationObserver(upgrade);
  observer.observe(list, {childList: true});
  upgrade();
}

async function start() {
  if (isAnalysis) {
    const stylesheet = document.createElement('style');
    stylesheet.textContent = analysisStyles;
    document.head.prepend(stylesheet);
  }
  mountWorkspace();
  if (isAnalysis) await import('../analysis.js');
  else {
    enhanceStudentList();
    await import('../script.js');
  }
}

start().catch(error => {
  console.error('Astryx workspace could not start', error);
  const message = document.createElement('p');
  message.className = 'notice error';
  message.setAttribute('role', 'alert');
  message.textContent = 'The workspace could not open. Reload the page or return to the classic version.';
  document.querySelector('#astryx-workspace').prepend(message);
});
