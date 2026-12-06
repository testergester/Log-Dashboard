import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import './tokens.css';
import './components.css';
import './showcase.css';
import {
  ActivityCard,
  Alert,
  AppShell,
  AreaChart,
  AttendanceToggle,
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Calendar,
  Card,
  Checkbox,
  Chip,
  CountBadge,
  Divider,
  EduRoot,
  EmptyState,
  Field,
  FilterSelect,
  Hero,
  Icon,
  IconButton,
  Input,
  LessonStatusBadge,
  LinearProgress,
  LinkButton,
  Logo,
  Menu,
  MessageItem,
  Modal,
  NavItem,
  Pagination,
  ProfileChip,
  ProgressItem,
  ProgressRing,
  Radio,
  Rail,
  RankRow,
  Rating,
  ScrollArea,
  SearchField,
  SegmentedControl,
  Select,
  Sidebar,
  Skeleton,
  Spinner,
  StatCard,
  Stepper,
  SvgIcon,
  Switch,
  Table,
  Tabs,
  Textarea,
  ThemeToggle,
  Tooltip,
  TopBar,
  WeekCalendar,
  useToast,
} from './components.jsx';
import {figmaIcons, svgIconNames} from './icons.jsx';

const PERF_SERIES = {
  overall: [
    {label: '1', value: 2.75},
    {label: '2', value: 2.0},
    {label: '3', value: 3.65},
    {label: '4', value: 2.0},
  ],
  attendance: [
    {label: '1', value: 3.1},
    {label: '2', value: 3.4},
    {label: '3', value: 3.2},
    {label: '4', value: 3.8},
  ],
  participation: [
    {label: '1', value: 2.1},
    {label: '2', value: 2.9},
    {label: '3', value: 3.5},
    {label: '4', value: 3.3},
  ],
};

const INITIAL_ROSTER = [
  {id: 's1', name: 'Joshua Ashiru', group: 'Advanced Maths', mark: 'present', points: 1, rate: 96, color: 'green'},
  {id: 's2', name: 'Adeola Ayo', group: 'Life Contingency', mark: 'present', points: 1, rate: 92, color: 'blue'},
  {id: 's3', name: 'Olawuyi Tobi', group: 'Social Insurance', mark: 'late', points: 0, rate: 84, color: 'pink'},
  {id: 's4', name: 'Mayowa Ade', group: 'Pension', mark: 'absent', points: 0, rate: 72, color: 'orange'},
];

const COLOR_SWATCHES = [
  {name: 'Primary Blue', token: '--edu-color-primary', bg: 'var(--edu-color-primary)'},
  {name: 'Pink Accent', token: '--edu-pink', bg: 'var(--edu-pink)'},
  {name: 'Green Accent', token: '--edu-green', bg: 'var(--edu-green)'},
  {name: 'Orange Accent', token: '--edu-orange', bg: 'var(--edu-orange)'},
  {name: 'Danger Red', token: '--edu-red', bg: 'var(--edu-red)'},
  {name: 'Page Canvas', token: '--edu-color-page', bg: 'var(--edu-color-page)'},
  {name: 'Surface', token: '--edu-color-surface', bg: 'var(--edu-color-surface)'},
  {name: 'Surface Muted', token: '--edu-color-surface-muted', bg: 'var(--edu-color-surface-muted)'},
  {name: 'Track / Line', token: '--edu-color-track', bg: 'var(--edu-color-track)'},
  {name: 'Text Primary', token: '--edu-color-text', bg: 'var(--edu-color-text)'},
  {name: 'Text Secondary', token: '--edu-color-text-secondary', bg: 'var(--edu-color-text-secondary)'},
  {name: 'Text Muted', token: '--edu-color-text-muted', bg: 'var(--edu-color-text-muted)'},
];

function ShowcaseContent() {
  const toast = useToast();
  const [nav, setNav] = useState('dashboard');
  const [metric, setMetric] = useState('overall');
  const [selectedDate, setSelectedDate] = useState('2021-07-08');
  const [search, setSearch] = useState('');

  // Interactive component gallery state
  const [roster, setRoster] = useState(INITIAL_ROSTER);
  const [lessonStatus, setLessonStatus] = useState('Done');
  const [lessonRating, setLessonRating] = useState(4);
  const [lessonTitle, setLessonTitle] = useState('Unit 4 · Annuity valuation');
  const [lessonNotes, setLessonNotes] = useState('Covered deferred annuities and worked two exam problems with the group.');
  const [autoSave, setAutoSave] = useState(true);
  const [tab, setTab] = useState('attendance');
  const [pillTab, setPillTab] = useState('week');
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [loadingBtn, setLoadingBtn] = useState(false);

  const updateStudent = (id, patch) => {
    setRoster((rows) =>
      rows.map((r) => {
        if (r.id !== id) return r;
        const next = {...r, ...patch};
        if (next.mark === 'absent' || next.mark === 'excused') next.points = 0;
        return next;
      }),
    );
  };

  const sidebar = (
    <Sidebar
      logo={<Logo label="Edulog" href="#top" />}
      footer={
        <NavItem icon="logout" tone="danger" onClick={() => toast({title: 'Signed out', message: 'Demo action triggered.', tone: 'danger'})}>
          Sign Out
        </NavItem>
      }
    >
      <NavItem icon="home" active={nav === 'dashboard'} onClick={() => setNav('dashboard')}>
        Home
      </NavItem>
      <NavItem icon="users" active={nav === 'components'} onClick={() => setNav('components')}>
        Components
      </NavItem>
      <NavItem icon="document" active={nav === 'tokens'} onClick={() => setNav('tokens')}>
        Tokens
      </NavItem>
      <NavItem icon="bookmark" active={nav === 'forms'} onClick={() => setNav('forms')}>
        Forms
      </NavItem>
      <NavItem icon="chat" count={4} active={nav === 'feedback'} onClick={() => setNav('feedback')}>
        Feedback
      </NavItem>
      <NavItem icon="setting" active={nav === 'icons'} onClick={() => setNav('icons')}>
        Icons
      </NavItem>
    </Sidebar>
  );

  const rail = (
    <Rail>
      <div className="ds-rail-top">
        <Tooltip content="3 unread alerts">
          <IconButton label="Notifications" svgIcon="bell" dot onClick={() => toast({title: 'Notifications', message: 'You have 3 unread updates.', tone: 'info'})} />
        </Tooltip>
        <Menu
          label="Account menu"
          trigger={<ProfileChip name="Adeola Ayo" color="blue" />}
          items={[
            {label: 'Open Teaching Desk', icon: 'arrowRight', onSelect: () => { window.location.href = './index.html'; }},
            {label: 'Switch to Classic App', icon: 'arrowRight', onSelect: () => { window.location.href = './classic.html'; }},
            {label: 'Open Analysis', icon: 'chart', onSelect: () => { window.location.href = './analysis.html'; }},
            'separator',
            {label: 'Export Lesson PDF', icon: 'download', onSelect: () => toast({title: 'Export started', message: 'Preparing PDF summary…', tone: 'success'})},
          ]}
        />
      </div>

      <Calendar
        title="My Progress"
        defaultMonth={new Date(2021, 6, 1)}
        today={new Date(2021, 6, 8)}
        selected={selectedDate}
        onSelect={setSelectedDate}
        range={['2021-07-09', '2021-07-10']}
        events={{
          '2021-07-08': 'blue',
          '2021-07-13': 'pink',
          '2021-07-18': 'green',
          '2021-07-23': 'orange',
        }}
      />

      <div className="ds-rail-section">
        <div className="ds-rail-section__head">
          <h2 className="edu-section-title">Upcoming Activities</h2>
          <LinkButton onClick={() => setNav('components')}>See all</LinkButton>
        </div>
        <ScrollArea maxHeight={474}>
          <ActivityCard day={8} color="blue" title="Life Contingency Tutorials" when="8th - 10th July 2021" time="8 A.M - 9 A.M" where="Edulog Tutorial College, Blk 56, Lagos State." onClick={() => setSelectedDate('2021-07-08')} />
          <ActivityCard day={13} color="pink" title="Social Insurance Test" when="13th July 2021" time="8 A.M - 9 A.M" where="School Hall, University Road, Lagos State" onClick={() => setSelectedDate('2021-07-13')} />
          <ActivityCard day={18} color="green" title="Adv. Maths Assignment Due" when="18th July 2021" time="8 A.M - 9 A.M" where="**To be submitted via Email" onClick={() => setSelectedDate('2021-07-18')} />
          <ActivityCard day={23} color="orange" title="Dr. Dipo's Tutorial Class" when="23rd July 2021" time="10 A.M - 1 P.M" where="Edulog Tutorial College, Blk 56, Lagos State." onClick={() => setSelectedDate('2021-07-23')} />
        </ScrollArea>
      </div>
    </Rail>
  );

  return (
    <AppShell sidebar={sidebar} rail={rail}>
      <TopBar>
        <SearchField value={search} onChange={(e) => setSearch(e.target.value)} />
        <ThemeToggle />
      </TopBar>

      {nav === 'dashboard' && (
        <>
          <Hero title="Welcome back, Ayo">
            You’ve learned <strong>70%</strong> of your goal this week!
            <br />
            Keep it up and improve your progress.
          </Hero>

          <div className="ds-grid-2">
            <Card
              title="Performance"
              action={
                <FilterSelect
                  label="Performance metric"
                  value={metric}
                  onChange={setMetric}
                  options={[
                    {value: 'overall', label: 'Overall'},
                    {value: 'attendance', label: 'Attendance'},
                    {value: 'participation', label: 'Participation'},
                  ]}
                />
              }
            >
              <AreaChart data={PERF_SERIES[metric]} label="Performance trend" />
            </Card>

            <Card title="Completion Progress">
              <ScrollArea maxHeight={252}>
                <ProgressItem title="Life Contingency" meta="Chapter 3" value={75} />
                <ProgressItem title="Social Insurance" meta="Chapter 4" value={91} />
                <ProgressItem title="Advanced Maths." meta="Module 2" value={25} />
                <ProgressItem title="Pension" meta="Chapter 5" value={97} />
              </ScrollArea>
            </Card>
          </div>

          <div className="ds-grid-2">
            <Card title="Messages" action={<LinkButton onClick={() => setNav('feedback')}>View All</LinkButton>}>
              <MessageItem
                name="Mayowa Ade"
                color="orange"
                time="09:34 am"
                preview="Hey! I just finished the first chapter"
                attachments={[{name: 'First Chapter of Project .doc', type: 'file'}]}
              />
              <MessageItem
                name="Olawuyi Tobi"
                color="pink"
                time="12:30 pm"
                preview="Can you check out the formulas in these Images att…"
                attachments={[
                  {name: 'Image .jpg', type: 'image'},
                  {name: 'Form .jpg', type: 'image'},
                  {name: 'Image 2 .jpg', type: 'image'},
                ]}
              />
              <MessageItem
                name="Joshua Ashiru"
                color="green"
                time="15:30 pm"
                preview="Dear Ayo, You are yet to submit your assignment for chapt…"
              />
            </Card>

            <Card title="Top Performing Student">
              <ScrollArea maxHeight={268}>
                <RankRow rank={1} name="Joshua Ashiru" score="9.6/10 points" color="green" />
                <RankRow rank={2} name="Adeola Ayo" score="9/10 points" color="blue" />
                <RankRow rank={3} name="Olawuyi Tobi" score="8.5/10 points" color="pink" />
                <RankRow rank={4} name="Mayowa Ade" score="7/10 points" color="orange" />
              </ScrollArea>
            </Card>
          </div>
        </>
      )}

      {(nav === 'components' || nav === 'tokens') && (
        <div className="ds-stack">
          <div className="ds-row" style={{justifyContent: 'space-between'}}>
            <div>
              <Breadcrumbs items={[{label: 'Design System', onClick: () => setNav('dashboard')}, {label: nav === 'tokens' ? 'Tokens' : 'Derived Components'}]} />
              <h1 className="edu-display" style={{marginTop: 6}}>{nav === 'tokens' ? 'Design Tokens' : 'Derived Components'}</h1>
            </div>
            <Button icon="plus" onClick={() => setModalOpen(true)}>Record Lesson</Button>
          </div>

          {nav === 'tokens' && (
            <>
              <Card title="Color Palette (Light & Dark)">
                <div className="ds-swatches">
                  {COLOR_SWATCHES.map((s) => (
                    <div key={s.token} className="ds-swatch">
                      <div className="ds-swatch__color" style={{background: s.bg}} />
                      <div className="ds-swatch__meta">
                        <span className="ds-swatch__name">{s.name}</span>
                        <span className="ds-swatch__token">{s.token}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card title="Typography Scale">
                <div className="ds-type-row"><span className="edu-display">Display · 35px Bold</span><span className="ds-type-meta">--edu-text-2xl</span></div>
                <div className="ds-type-row"><span className="edu-heading">Heading · 20px Bold</span><span className="ds-type-meta">--edu-text-lg</span></div>
                <div className="ds-type-row"><span className="edu-title">Card Title · 15px Bold</span><span className="ds-type-meta">--edu-text-md</span></div>
                <div className="ds-type-row"><span className="edu-body">Body copy · 15px Regular with subtle tracking</span><span className="ds-type-meta">--edu-text-md</span></div>
                <div className="ds-type-row"><span className="edu-small">Secondary / Link · 13px</span><span className="ds-type-meta">--edu-text-sm</span></div>
                <div className="ds-type-row"><span className="edu-meta edu-meta--caps">Meta / Overline · 10px Bold Caps</span><span className="ds-type-meta">--edu-text-2xs</span></div>
              </Card>
            </>
          )}

          {nav === 'components' && (
            <>
              <div className="ds-grid-4">
                <StatCard label="Attendance Rate" value="91.4%" delta="+3.2% this week" icon="attendance" color="blue" />
                <StatCard label="Classes Logged" value="18" delta="4 remaining" icon="calendar" color="green" />
                <StatCard label="Review Flags" value="2" delta="Below 80% threshold" down icon="warning" color="orange" />
                <StatCard label="Active Students" value="64" delta="4 groups" icon="user" color="pink" />
              </div>

              <Card
                title="Attendance & Participation Table"
                action={
                  <div className="ds-row">
                    <LessonStatusBadge status={lessonStatus} />
                    <FilterSelect
                      label="Lesson status"
                      value={lessonStatus}
                      onChange={setLessonStatus}
                      options={[
                        {value: 'Done', label: 'Done'},
                        {value: 'Late', label: 'Late'},
                        {value: 'Skipped', label: 'Skipped'},
                        {value: 'Cancelled', label: 'Cancelled'},
                      ]}
                    />
                  </div>
                }
              >
                <Table
                  caption="Class attendance roster"
                  rows={roster}
                  columns={[
                    {
                      key: 'name',
                      header: 'Student',
                      render: (r) => (
                        <div className="edu-table__person">
                          <Avatar name={r.name} color={r.color} size="sm" />
                          <span>{r.name}</span>
                        </div>
                      ),
                    },
                    {key: 'group', header: 'Group'},
                    {
                      key: 'mark',
                      header: 'Attendance',
                      render: (r) => <AttendanceToggle student={r.name} value={r.mark} onChange={(mark) => updateStudent(r.id, {mark})} />,
                    },
                    {
                      key: 'points',
                      header: 'Points',
                      render: (r) => (
                        <Stepper
                          value={r.points}
                          disabled={r.mark === 'absent' || r.mark === 'excused'}
                          onChange={(points) => updateStudent(r.id, {points})}
                        />
                      ),
                    },
                    {
                      key: 'rate',
                      header: 'Rate',
                      numeric: true,
                      render: (r) => <Badge dot tone={r.rate < 80 ? 'danger' : 'success'}>{r.rate}%</Badge>,
                    },
                  ]}
                />
                <Divider />
                <div className="ds-row" style={{justifyContent: 'space-between'}}>
                  <span className="edu-small">Showing {(page - 1) * 4 + 1}–{page * 4} of 24 students</span>
                  <Pagination page={page} totalPages={6} onChange={setPage} />
                </div>
              </Card>

              <Card title="Week Calendar View">
                <WeekCalendar
                  today="2021-07-08"
                  selectedDate={selectedDate}
                  onSelectDate={setSelectedDate}
                  nowMinutes={10 * 60 + 20}
                  startHour={8}
                  endHour={14}
                  onSelectEvent={(ev) => toast({title: ev.title, message: `${ev.date} · ${ev.start}–${ev.end}`, tone: 'info'})}
                  days={[
                    {iso: '2021-07-05', label: 'Mon', dayNum: 5},
                    {iso: '2021-07-06', label: 'Tue', dayNum: 6},
                    {iso: '2021-07-07', label: 'Wed', dayNum: 7},
                    {iso: '2021-07-08', label: 'Thu', dayNum: 8},
                    {iso: '2021-07-09', label: 'Fri', dayNum: 9},
                    {iso: '2021-07-10', label: 'Sat', dayNum: 10},
                  ]}
                  events={[
                    {id: 'w1', date: '2021-07-05', start: '08:00', end: '09:30', title: 'Life Contingency', subtitle: 'Blk 56', color: 'blue', logged: true},
                    {id: 'w2', date: '2021-07-06', start: '09:00', end: '10:30', title: 'Social Insurance', subtitle: 'Hall B', color: 'pink', logged: true},
                    {id: 'w3', date: '2021-07-07', start: '11:00', end: '12:30', title: 'Advanced Maths', subtitle: 'Room 204', color: 'green', logged: true},
                    {id: 'w4', date: '2021-07-08', start: '08:00', end: '09:15', title: 'Life Contingency', subtitle: 'Blk 56', color: 'blue', logged: true},
                    {id: 'w5', date: '2021-07-08', start: '10:30', end: '12:00', title: "Dr. Dipo's Class", subtitle: 'Room 108', color: 'orange'},
                    {id: 'w6', date: '2021-07-09', start: '09:00', end: '10:30', title: 'Pension Studies', subtitle: 'Room 108', color: 'green'},
                    {id: 'w7', date: '2021-07-10', start: '10:00', end: '11:30', title: 'Revision Lab', subtitle: 'Hall A', color: 'pink'},
                  ]}
                />
              </Card>

              <Card title="Buttons & Navigation">
                <div className="ds-stack">
                  <div className="edu-btn-group">
                    <Button variant="primary">Primary</Button>
                    <Button variant="secondary">Secondary</Button>
                    <Button variant="outline">Outline</Button>
                    <Button variant="ghost">Ghost</Button>
                    <Button variant="success" icon="check">Save All</Button>
                    <Button variant="danger-soft" icon="archive">Archive</Button>
                    <Button variant="danger" icon="trash">Delete</Button>
                    <Button pill loading={loadingBtn} onClick={() => { setLoadingBtn(true); setTimeout(() => setLoadingBtn(false), 1200); }}>
                      Sync Now
                    </Button>
                    <Button disabled>Disabled</Button>
                  </div>
                  <div className="ds-row" style={{justifyContent: 'space-between'}}>
                    <Tabs
                      label="Section tabs"
                      value={tab}
                      onChange={setTab}
                      tabs={[
                        {value: 'attendance', label: 'Attendance', count: 4},
                        {value: 'notes', label: 'Lesson Notes'},
                        {value: 'history', label: 'History'},
                      ]}
                    />
                    <Tabs
                      variant="pill"
                      label="Range tabs"
                      value={pillTab}
                      onChange={setPillTab}
                      tabs={[
                        {value: 'day', label: 'Day'},
                        {value: 'week', label: 'Week'},
                        {value: 'month', label: 'Month'},
                      ]}
                    />
                  </div>
                  <div className="ds-row">
                    <Badge tone="info" dot>Info</Badge>
                    <Badge tone="success" dot>Present</Badge>
                    <Badge tone="warning" dot>Late</Badge>
                    <Badge tone="danger" dot>Flagged</Badge>
                    <Badge tone="highlight">Guest</Badge>
                    <CountBadge>12</CountBadge>
                    <Chip icon="file" size="lg" onRemove={() => toast({title: 'Removed', message: 'Attachment removed.'})}>Lesson-Notes.pdf</Chip>
                    <div className="edu-avatar-stack">
                      <Avatar name="Joshua Ashiru" color="green" size="sm" />
                      <Avatar name="Adeola Ayo" color="blue" size="sm" />
                      <Avatar name="Olawuyi Tobi" color="pink" size="sm" />
                      <Avatar name="Mayowa Ade" color="orange" size="sm" />
                    </div>
                  </div>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {nav === 'forms' && (
        <div className="ds-stack">
          <h1 className="edu-display">Form Controls</h1>
          <Card title="Lesson Log Form (Derived Patterns)">
            <div className="ds-grid-forms">
              <Field label="Lesson Title" hint="Up to 200 characters">
                <Input icon="edit" value={lessonTitle} onChange={(e) => setLessonTitle(e.target.value)} />
              </Field>
              <Field label="Lesson Type">
                <Select options={[{value: 'lesson', label: 'Lesson'}, {value: 'quiz', label: 'Quiz'}, {value: 'exam', label: 'Exam'}]} />
              </Field>
              <Field label="Room" error="Overlaps with Social Insurance in Room 204">
                <Input icon="location" defaultValue="Blk 56 · Room 204" />
              </Field>
              <Field label="Lesson Rating" optional>
                <Rating value={lessonRating} onChange={setLessonRating} />
              </Field>
            </div>
            <div style={{marginTop: 16}}>
              <Field label="Lesson Notes" counter={`${lessonNotes.length} / 5000`}>
                <Textarea value={lessonNotes} onChange={(e) => setLessonNotes(e.target.value)} />
              </Field>
            </div>
            <Divider />
            <div className="ds-row" style={{justifyContent: 'space-between'}}>
              <div className="ds-row">
                <Checkbox label="Include guest students" defaultChecked />
                <Checkbox label="Partial selection" indeterminate />
                <Radio name="scope" label="This session" defaultChecked />
                <Radio name="scope" label="All recurring" />
                <Switch label="Auto-save draft" checked={autoSave} onChange={(e) => setAutoSave(e.target.checked)} />
              </div>
              <Button icon="check" onClick={() => toast({title: 'Lesson saved', message: 'Lesson notes and attendance synced.', tone: 'success'})}>
                Save Lesson
              </Button>
            </div>
          </Card>

          <Card title="Progress & Indicators">
            <div className="ds-stack">
              <LinearProgress value={75} label="Unit completion" />
              <LinearProgress value={92} tone="success" label="Attendance" />
              <LinearProgress value={58} tone="warning" label="Participation" />
              <LinearProgress value={24} tone="danger" label="Pending reviews" />
              <div className="ds-row">
                <ProgressRing value={88} size="lg" label="Overall goal" />
                <SegmentedControl
                  label="View mode"
                  value={pillTab}
                  onChange={setPillTab}
                  options={[{value: 'day', label: 'Day'}, {value: 'week', label: 'Week'}, {value: 'month', label: 'Month'}]}
                />
              </div>
            </div>
          </Card>
        </div>
      )}

      {nav === 'feedback' && (
        <div className="ds-stack">
          <h1 className="edu-display">Feedback & States</h1>
          <Card title="Alerts & Toasts">
            <div className="ds-stack">
              <Alert tone="info" title="Draft restored">Your unsaved attendance draft from 10:15 AM is ready to review.</Alert>
              <Alert tone="success" title="Attendance saved">24 student marks and participation points were written to Firebase.</Alert>
              <Alert tone="warning" title="Review threshold">Mayowa Ade dropped below 80% attendance across the selected date range.</Alert>
              <Alert tone="danger" title="Schedule conflict">Two active classes overlap on Thursday 09:00–10:00.</Alert>
              <div className="edu-btn-group">
                <Button variant="secondary" onClick={() => toast({title: 'Info toast', message: 'Synced with latest timetable.', tone: 'info'})}>Show Info Toast</Button>
                <Button variant="success" onClick={() => toast({title: 'Saved', message: 'Lesson log updated.', tone: 'success'})}>Show Success Toast</Button>
                <Button variant="danger-soft" onClick={() => toast({title: 'Save failed', message: 'Check your connection and retry.', tone: 'danger'})}>Show Error Toast</Button>
                <Button variant="outline" onClick={() => setModalOpen(true)}>Open Modal</Button>
              </div>
            </div>
          </Card>

          <div className="ds-grid-2">
            <Card title="Empty State">
              <EmptyState icon="book" title="No lessons logged yet" action={<Button icon="plus" onClick={() => setModalOpen(true)}>Log first lesson</Button>}>
                Pick a class from your timetable to start taking attendance and writing lesson notes.
              </EmptyState>
            </Card>
            <Card title="Loading & Skeletons">
              <div className="ds-stack">
                <div className="ds-row">
                  <Skeleton variant="circle" />
                  <div style={{flex: 1, display: 'flex', flexDirection: 'column', gap: 8}}>
                    <Skeleton width="55%" />
                    <Skeleton width="35%" height={10} />
                  </div>
                </div>
                <Skeleton variant="block" />
                <div className="ds-row">
                  <Spinner />
                  <span className="edu-small">Loading student records…</span>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      {nav === 'icons' && (
        <div className="ds-stack">
          <h1 className="edu-display">Iconography</h1>
          <Card title="Figma Iconly Glyphs (Exact Exports)">
            <div className="ds-icon-grid">
              {Object.keys(figmaIcons).map((name) => (
                <div key={name} className="ds-icon-tile">
                  <Icon name={name} />
                  <span>{name}</span>
                </div>
              ))}
            </div>
          </Card>
          <Card title="Derived Stroke Icons (24px Grid, 1.6px Stroke)">
            <div className="ds-icon-grid">
              {svgIconNames.map((name) => (
                <div key={name} className="ds-icon-tile">
                  <SvgIcon name={name} />
                  <span>{name}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Record Quick Lesson"
        subtitle="Creates a dated lesson record for the selected class."
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button
              icon="check"
              onClick={() => {
                setModalOpen(false);
                toast({title: 'Lesson recorded', message: 'Saved to class history.', tone: 'success'});
              }}
            >
              Save Record
            </Button>
          </>
        }
      >
        <Field label="Class">
          <Select options={[{value: 'lc', label: 'Life Contingency'}, {value: 'si', label: 'Social Insurance'}, {value: 'am', label: 'Advanced Maths'}]} />
        </Field>
        <Field label="Unit & Title">
          <Input placeholder="e.g. Chapter 4 · Mortality tables" />
        </Field>
        <Field label="Notes" optional>
          <Textarea placeholder="Key takeaways or next-class reminders…" style={{minHeight: 90}} />
        </Field>
      </Modal>
    </AppShell>
  );
}

createRoot(document.getElementById('design-system-root')).render(
  <React.StrictMode>
    <EduRoot defaultTheme="light">
      <ShowcaseContent />
    </EduRoot>
  </React.StrictMode>,
);
