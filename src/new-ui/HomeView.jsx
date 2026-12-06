import React, {useEffect, useMemo, useState} from 'react';
import {TeachingAnalysis} from '../analysis-model.js';
import {
  Alert,
  AreaChart,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FilterSelect,
  Hero,
  IconButton,
  Input,
  LessonStatusBadge,
  LinkButton,
  MessageItem,
  Modal,
  ProgressItem,
  RankRow,
  ScrollArea,
  SegmentedControl,
  useToast,
  WeekCalendar,
} from '../design-system/index.js';
import {
  accentFor,
  addDays,
  classMeetingsListOnDate,
  formatDayShort,
  formatLongDate,
  todayIso,
  weekDatesOf,
} from './useWorkspace.js';
import {listDraftKeys, sessionDraftKey} from '../draft-store.js';
import {
  customCardColors,
  isCustomHexColor,
  readClassColors,
  resolveClassColor,
} from './class-colors.js';

const SCHEDULE_VIEW_PREF_KEY = 'dashfirebase:schedule-view';
const MOBILE_VIEWPORT_QUERY = '(max-width: 820px)';

function readScheduleViewPref() {
  try {
    const saved = window.localStorage.getItem(SCHEDULE_VIEW_PREF_KEY);
    return saved === 'day' || saved === 'week' ? saved : null;
  } catch {
    return null;
  }
}

function writeScheduleViewPref(mode) {
  try {
    if (mode === 'day' || mode === 'week') window.localStorage.setItem(SCHEDULE_VIEW_PREF_KEY, mode);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function isMobileNow() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(MOBILE_VIEWPORT_QUERY).matches
    : false;
}

export function HomeView({
  data,
  draftScope,
  teacherName,
  selectedDate,
  onSelectDate,
  searchQuery,
  onOpenSession,
  onNavigate,
  onOpenAddClass,
  onEditClass,
  onOpenImportTimetable,
  onMutate,
}) {
  const toast = useToast();
  const [metric, setMetric] = useState('attendance');
  const [userViewPref, setUserViewPref] = useState(() => readScheduleViewPref());
  const [isMobileViewport, setIsMobileViewport] = useState(() => isMobileNow());
  const viewMode = userViewPref || (isMobileViewport ? 'day' : 'week');
  const setViewMode = (nextMode) => {
    if (nextMode !== 'day' && nextMode !== 'week') return;
    setUserViewPref(nextMode);
    writeScheduleViewPref(nextMode);
  };
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmCheck, setDeleteConfirmCheck] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [classColors, setClassColors] = useState(() => readClassColors());
  const [draftKeys, setDraftKeys] = useState(() => listDraftKeys(draftScope));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    const syncViewport = (e) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener?.('change', syncViewport);
    const syncPref = (e) => {
      if (e.key === SCHEDULE_VIEW_PREF_KEY) setUserViewPref(readScheduleViewPref());
    };
    window.addEventListener('storage', syncPref);
    return () => {
      mq.removeEventListener?.('change', syncViewport);
      window.removeEventListener('storage', syncPref);
    };
  }, []);

  useEffect(() => {
    setDraftKeys(listDraftKeys(draftScope));
    const syncDrafts = () => setDraftKeys(listDraftKeys(draftScope));
    window.addEventListener('dashfirebase:drafts-changed', syncDrafts);
    window.addEventListener('storage', syncDrafts);
    return () => {
      window.removeEventListener('dashfirebase:drafts-changed', syncDrafts);
      window.removeEventListener('storage', syncDrafts);
    };
  }, [draftScope]);

  useEffect(() => {
    const sync = () => setClassColors(readClassColors());
    window.addEventListener('dashfirebase:class-colors', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('dashfirebase:class-colors', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const activeClasses = useMemo(
    () => (data.classes || []).filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );

  const weekDates = useMemo(() => weekDatesOf(selectedDate), [selectedDate]);

  const meetingsForDate = (iso) => {
    const q = searchQuery.trim().toLowerCase();
    const list = [];
    const seen = new Set();
    for (const c of activeClasses) {
      const slots = classMeetingsListOnDate(c, iso);
      for (const m of slots) {
        if (q && !`${c.name} ${c.subject} ${m.room || ''}`.toLowerCase().includes(q)) continue;
        const sk = m.sessionKey || '';
        const log = (data.logs || []).find((l) => l.classId === c.id && l.date === iso && (l.sessionKey || '') === sk);
        const checklist = (data.checklists || []).find((ch) => ch.classId === c.id && ch.date === iso && (ch.sessionKey || '') === sk);
        seen.add(`${c.id}|${sk}`);
        list.push({cls: c, meeting: m, sessionKey: sk, log, checklist});
      }
    }
    // Also include previously recorded or extra unscheduled sessions on this date
    for (const log of data.logs || []) {
      if (log.date !== iso) continue;
      const sk = log.sessionKey || '';
      if (seen.has(`${log.classId}|${sk}`)) continue;
      if (q && !`${log.className} ${log.subject} ${log.room || ''}`.toLowerCase().includes(q)) continue;
      const cls = (data.classes || []).find((c) => c.id === log.classId) || {
        id: log.classId, name: log.className, subject: log.subject, room: log.room, active: false,
      };
      const checklist = (data.checklists || []).find((ch) => ch.classId === log.classId && ch.date === iso && (ch.sessionKey || '') === sk);
      seen.add(`${log.classId}|${sk}`);
      list.push({cls, meeting: {start: log.start, end: log.end, room: log.room, sessionKey: sk}, sessionKey: sk, log, checklist});
    }
    for (const ch of data.checklists || []) {
      if (ch.date !== iso) continue;
      const sk = ch.sessionKey || '';
      if (seen.has(`${ch.classId}|${sk}`)) continue;
      const cls = (data.classes || []).find((c) => c.id === ch.classId) || {
        id: ch.classId, name: ch.classInfo?.name || ch.classId, subject: ch.classInfo?.subject || '', room: ch.classInfo?.room || '', active: false,
      };
      if (q && !`${cls.name} ${cls.subject} ${cls.room || ''}`.toLowerCase().includes(q)) continue;
      seen.add(`${ch.classId}|${sk}`);
      list.push({cls, meeting: {start: ch.classInfo?.start || '08:00', end: ch.classInfo?.end || '08:45', room: ch.classInfo?.room || '', sessionKey: sk}, sessionKey: sk, log: null, checklist: ch});
    }
    return list.sort((a, b) => String(a.meeting.start || '').localeCompare(String(b.meeting.start || '')) || String(a.sessionKey).localeCompare(String(b.sessionKey)));
  };

  const todayMeetings = useMemo(() => meetingsForDate(selectedDate), [activeClasses, data.logs, data.checklists, selectedDate, searchQuery]);

  // Calendar-style Week view data (Mon–Sat, or Mon–Sun if Sunday has classes)
  const weekCalData = useMemo(() => {
    const sundayHasEvents = meetingsForDate(weekDates[6]).length > 0;
    const visibleDates = sundayHasEvents ? weekDates : weekDates.slice(0, 6);
    const days = visibleDates.map((iso) => ({
      iso,
      label: formatDayShort(iso),
      dayNum: Number(iso.slice(8, 10)),
    }));
    const events = [];
    for (const iso of visibleDates) {
      for (const {cls, meeting, sessionKey, log, checklist} of meetingsForDate(iso)) {
        const hasLog = Boolean(log);
        const hasAttendance = Boolean(checklist);
        const status = hasLog && hasAttendance ? 'complete' : (hasLog || hasAttendance) ? 'partial' : 'none';
        const statusLabel =
          hasLog && hasAttendance
            ? 'Fully logged'
            : hasAttendance
              ? 'Attendance only'
              : hasLog
                ? 'Lesson log only'
                : 'Not logged';
        const resolvedColor = resolveClassColor(cls, classColors, accentFor);
        const custom = isCustomHexColor(resolvedColor) ? customCardColors(resolvedColor) : null;
        events.push({
          id: `${cls.id}_${iso}_${sessionKey || '1'}`,
          classId: cls.id,
          date: iso,
          sessionKey: sessionKey || '',
          start: meeting.start || '08:00',
          end: meeting.end || '09:00',
          title: cls.subgroup ? `${cls.name} · G${cls.subgroup}` : cls.name,
          subtitle: meeting.room || cls.subject,
          color: custom ? 'custom' : resolvedColor,
          customStyle: custom ? custom.cssVars : undefined,
          status,
          statusLabel,
          logged: hasLog && hasAttendance,
        });
      }
    }
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date());
    const hh = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    return {days, events, nowMinutes: hh * 60 + mm};
  }, [weekDates, activeClasses, data.logs, data.checklists, searchQuery, classColors]);

  // Weekly goal percentage: logged meetings / scheduled meetings this week
  const weekStats = useMemo(() => {
    let total = 0;
    let logged = 0;
    for (const d of weekDates) {
      const m = meetingsForDate(d);
      total += m.length;
      logged += m.filter((x) => x.log || x.checklist).length;
    }
    return {total, logged, pct: total ? Math.round((logged / total) * 100) : 0};
  }, [weekDates, activeClasses, data.logs, data.checklists]);

  // Performance chart series from recent checklists (last 6 dates)
  const chartSeries = useMemo(() => {
    const byDate = new Map();
    for (const ch of data.checklists || []) {
      const arr = byDate.get(ch.date) || [];
      arr.push(...(ch.records || []));
      byDate.set(ch.date, arr);
    }
    const dates = [...byDate.keys()].sort().slice(-6);
    if (!dates.length) {
      return [
        {label: 'Wk 1', value: 0},
        {label: 'Wk 2', value: 0},
        {label: 'Wk 3', value: 0},
        {label: 'Wk 4', value: 0},
      ];
    }
    return dates.map((d) => {
      const summary = TeachingAnalysis.summarize(byDate.get(d));
      const short = d.slice(5);
      if (metric === 'attendance') {
        return {label: short, value: summary.attendance == null ? 0 : Math.round(summary.attendance)};
      }
      return {label: short, value: summary.points};
    });
  }, [data.checklists, metric]);

  // Completion / attendance progress per active class
  const classProgress = useMemo(() => {
    return activeClasses.map((c) => {
      const recs = (data.studentRecords || []).filter((r) => r.classId === c.id);
      const summary = TeachingAnalysis.summarize(recs);
      const logsCount = (data.logs || []).filter((l) => l.classId === c.id).length;
      const pct = summary.attendance != null ? Math.round(summary.attendance) : logsCount > 0 ? 100 : 0;
      return {
        id: c.id,
        title: c.name,
        meta: `${c.subject} · ${logsCount} ${logsCount === 1 ? 'lesson' : 'lessons'}`,
        value: pct,
      };
    });
  }, [activeClasses, data.studentRecords, data.logs]);

  // Top performing students
  const topStudents = useMemo(() => {
    const built = TeachingAnalysis.build(data, {groups: activeClasses.map((c) => c.id)});
    return built.students
      .filter((s) => s.count > 0)
      .sort((a, b) => (b.attendance ?? -1) - (a.attendance ?? -1) || b.points - a.points)
      .slice(0, 6);
  }, [data, activeClasses]);

  // Recent lesson logs
  const recentLogs = useMemo(() => {
    return [...(data.logs || [])]
      .sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 4);
  }, [data.logs]);

  const firstName = teacherName.split(' ')[0] || 'Teacher';
  const scheduledClasses = useMemo(
    () => activeClasses.filter((c) => c.scheduled !== false),
    [activeClasses],
  );

  const openDeleteTimetable = () => {
    setDeleteConfirmCheck(false);
    setDeleteOpen(true);
  };

  const handleConfirmDeleteTimetable = async () => {
    if (!deleteConfirmCheck || deleting || !scheduledClasses.length) return;
    setDeleting(true);
    try {
      await onMutate('clearTimetable', {});
      toast({
        title: 'Timetable deleted',
        message: `Cleared the weekly schedule for ${scheduledClasses.length} class${scheduledClasses.length === 1 ? '' : 'es'}. Your classes and students are untouched.`,
        tone: 'info',
      });
      setDeleteOpen(false);
      setEditingSchedule(false);
    } catch (e) {
      toast({title: 'Delete failed', message: e?.message || 'Could not clear timetable.', tone: 'danger'});
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="nu-stack">
      <Hero title={`Welcome back, ${firstName}`}>
        You’ve logged <strong>{weekStats.pct}%</strong> ({weekStats.logged} of {weekStats.total}) of your classes this week.
        <br />
        {todayMeetings.length
          ? `${todayMeetings.length} ${todayMeetings.length === 1 ? 'class is' : 'classes are'} scheduled for ${formatLongDate(selectedDate)}.`
          : `No classes scheduled for ${formatLongDate(selectedDate)}.`}
      </Hero>

      {/* Schedule controls + Week strip */}
      <Card
        className="nu-schedule-card"
        title={`Schedule · ${formatLongDate(selectedDate)}`}
        action={
          <div className="nu-row" style={{gap: 6}}>
            {scheduledClasses.length > 0 && (
              <IconButton
                size="sm"
                variant={editingSchedule ? 'primary' : 'filled'}
                svgIcon={editingSchedule ? 'check' : 'edit'}
                label={editingSchedule ? 'Done editing schedule' : 'Edit schedule'}
                title={editingSchedule ? 'Done editing' : 'Edit class timings'}
                aria-pressed={editingSchedule}
                onClick={() => setEditingSchedule((v) => !v)}
              />
            )}
            {scheduledClasses.length > 0 && (
              <IconButton
                size="sm"
                variant="danger-soft"
                svgIcon="trash"
                label="Delete timetable"
                title="Delete timetable"
                onClick={openDeleteTimetable}
              />
            )}
          </div>
        }
      >
        <div className="nu-stack nu-stack--sm">
          <div className="nu-row">
            <IconButton size="sm" variant="filled" svgIcon="chevronLeft" label="Previous week" onClick={() => onSelectDate(addDays(selectedDate, -7))} />
            <Button size="sm" variant="secondary" onClick={() => onSelectDate(todayIso())}>Today</Button>
            <IconButton size="sm" variant="filled" svgIcon="chevronRight" label="Next week" onClick={() => onSelectDate(addDays(selectedDate, 7))} />
            <SegmentedControl
              size="sm"
              label="Schedule view"
              value={viewMode}
              onChange={setViewMode}
              options={[{value: 'day', label: 'Day'}, {value: 'week', label: 'Week'}]}
            />
            <Button size="sm" variant="secondary" icon="upload" onClick={onOpenImportTimetable}>Import timetable</Button>
            <Button size="sm" icon="plus" onClick={onOpenAddClass}>Add class</Button>
          </div>
          {viewMode === 'day' && (
            <div className="nu-week-strip">
              {weekDates.map((d) => {
                const count = meetingsForDate(d).length;
                return (
                  <button
                    key={d}
                    type="button"
                    className="nu-week-day"
                    aria-current={d === selectedDate ? 'date' : undefined}
                    onClick={() => onSelectDate(d)}
                  >
                    <span className="nu-week-day__name">{formatDayShort(d)}</span>
                    <span className="nu-week-day__num">{Number(d.slice(8, 10))}</span>
                    <span className="nu-week-day__count">{count} {count === 1 ? 'class' : 'classes'}</span>
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === 'day' ? (
            todayMeetings.length ? (
              <div className="nu-grid-even">
                {todayMeetings.map(({cls, meeting, sessionKey, log, checklist}) => {
                  const resolvedColor = resolveClassColor(cls, classColors, accentFor);
                  const custom = isCustomHexColor(resolvedColor) ? customCardColors(resolvedColor) : null;
                  const hasExplicitColor = Boolean(cls.color || classColors[cls.id]);
                  const presetBg = !custom && hasExplicitColor
                    ? `var(--edu-${resolvedColor}-tint, var(--edu-color-surface-muted))`
                    : 'var(--edu-color-surface-muted)';
                  const hasDraft = draftKeys.has(sessionDraftKey({classId: cls.id, date: selectedDate, sessionKey}));
                  return (
                  <div
                    key={`${cls.id}_${sessionKey || '1'}`}
                    className={`nu-class-card${custom ? ' nu-day-card--custom' : ''}`}
                    style={custom ? custom.cssVars : {background: presetBg}}
                  >
                    <div className="nu-class-card__head">
                      <div>
                        <div className="nu-row" style={{gap: 6}}>
                          <div className="edu-title">{cls.name}</div>
                          {cls.subgroup && (
                            <Badge tone={cls.subgroup === 1 ? 'success' : 'warning'}>Group {cls.subgroup}</Badge>
                          )}
                          {sessionKey && <Badge>Session {sessionKey}</Badge>}
                          {hasDraft && <Badge tone="warning">Draft</Badge>}
                        </div>
                        <div className="edu-meta">{cls.subject} · {meeting.start}–{meeting.end}{meeting.room ? ` · ${meeting.room}` : ''}</div>
                      </div>
                      {editingSchedule ? (
                        <IconButton
                          size="sm"
                          variant="filled"
                          rounded
                          svgIcon="edit"
                          label={`Edit ${cls.name} schedule`}
                          title="Edit class schedule"
                          style={!custom ? {background: 'var(--edu-color-surface)', border: '1px solid var(--edu-color-border)'} : undefined}
                          onClick={() => onEditClass?.(cls)}
                        />
                      ) : log ? (
                        <LessonStatusBadge status={log.lessonStatus || 'Done'} />
                      ) : (
                        <Badge tone="info">Unlogged</Badge>
                      )}
                    </div>
                    <div className="nu-row nu-row--between" style={{marginTop: 'auto', paddingTop: 4}}>
                      <span className="edu-small">
                        {checklist ? `${checklist.recordCount} marks saved` : 'Attendance not taken yet'}
                      </span>
                      <Button size="sm" variant={log ? 'secondary' : 'primary'} onClick={() => onOpenSession(cls.id, selectedDate, sessionKey)}>
                        {log || checklist ? 'Open session' : 'Take attendance'}
                      </Button>
                    </div>
                  </div>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon="calendar"
                title="No classes on this date"
                action={<Button icon="plus" onClick={onOpenAddClass}>Add a class</Button>}
              >
                Pick another day from the strip or calendar, or add a recurring class to your timetable.
              </EmptyState>
            )
          ) : (
            <WeekCalendar
              days={weekCalData.days}
              events={weekCalData.events}
              selectedDate={selectedDate}
              today={todayIso()}
              bellSchedule={data.gradingSettings || {}}
              nowMinutes={weekCalData.nowMinutes}
              onSelectDate={onSelectDate}
              onSelectEvent={(ev) => onOpenSession(ev.classId, ev.date, ev.sessionKey || '')}
              onEditEvent={
                editingSchedule
                  ? (ev) => {
                      const cls = activeClasses.find((c) => c.id === ev.classId);
                      if (cls) onEditClass?.(cls);
                    }
                  : undefined
              }
              onPrevWeek={() => onSelectDate(addDays(selectedDate, -7))}
              onNextWeek={() => onSelectDate(addDays(selectedDate, 7))}
            />
          )}
        </div>
      </Card>

      {/* Edulog Dashboard Row 1: Performance + Completion Progress */}
      <div className="nu-grid-2">
        <Card
          title="Performance"
          action={
            <FilterSelect
              label="Chart metric"
              value={metric}
              onChange={setMetric}
              options={[
                {value: 'attendance', label: 'Attendance %'},
                {value: 'points', label: 'Participation'},
              ]}
            />
          }
        >
          <AreaChart
            data={chartSeries}
            min={metric === 'attendance' ? 0 : Math.min(0, ...chartSeries.map((d) => d.value))}
            max={metric === 'attendance' ? 100 : Math.max(5, ...chartSeries.map((d) => d.value))}
            step={metric === 'attendance' ? 25 : 2}
            label="Recent teaching performance"
          />
        </Card>

        <Card title="Completion Progress" action={<LinkButton onClick={() => onNavigate('groups')}>All groups</LinkButton>}>
          {classProgress.length ? (
            <ScrollArea maxHeight={252}>
              {classProgress.map((item) => (
                <ProgressItem key={item.id} title={item.title} meta={item.meta} value={item.value} />
              ))}
            </ScrollArea>
          ) : (
            <EmptyState icon="book" title="No active classes">Add classes to track attendance progress here.</EmptyState>
          )}
        </Card>
      </div>

      {/* Edulog Dashboard Row 2: Recent Lesson Notes + Top Performing Students */}
      <div className="nu-grid-2">
        <Card title="Recent Lesson Notes" action={<LinkButton onClick={() => onNavigate('analysis')}>View All</LinkButton>}>
          {recentLogs.length ? (
            recentLogs.map((log) => (
              <div
                key={`${log.classId}_${log.date}`}
                style={{cursor: 'pointer'}}
                onClick={() => onOpenSession(log.classId, log.date)}
              >
                <MessageItem
                  name={`${log.className} · ${log.lessonTitle || log.unit || log.lessonType}`}
                  color={accentFor(log.classId)}
                  time={log.date}
                  preview={log.notes || log.nextClassNotes || `${log.lessonStatus || 'Done'} · ${log.subject}`}
                  attachments={log.unit ? [{name: log.unit, type: 'file', href: '#'}] : []}
                />
              </div>
            ))
          ) : (
            <EmptyState icon="book" title="No lessons logged yet">
              Open a scheduled class above to record your first lesson note.
            </EmptyState>
          )}
        </Card>

        <Card title="Top Performing Students" action={<LinkButton onClick={() => onNavigate('analysis')}>Analysis</LinkButton>}>
          {topStudents.length ? (
            <ScrollArea maxHeight={268}>
              {topStudents.map((s, idx) => (
                <RankRow
                  key={s.id}
                  rank={idx + 1}
                  name={s.name}
                  score={`${s.attendance != null ? `${Math.round(s.attendance)}%` : '—'} · ${s.points >= 0 ? `+${s.points}` : s.points} pts`}
                  color={accentFor(s.id)}
                />
              ))}
            </ScrollArea>
          ) : (
            <EmptyState icon="user" title="No attendance records yet">
              Save attendance checklists to rank top performing students.
            </EmptyState>
          )}
        </Card>
      </div>

      {/* Delete Timetable Confirmation Modal */}
      <Modal
        open={deleteOpen}
        onClose={() => !deleting && setDeleteOpen(false)}
        title="Delete Timetable"
        subtitle={`Removes ${weekStats.total} weekly session${weekStats.total === 1 ? '' : 's'} across ${scheduledClasses.length} class${scheduledClasses.length === 1 ? '' : 'es'}.`}
        footer={
          <>
            <Button variant="ghost" disabled={deleting} onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              loading={deleting}
              disabled={!deleteConfirmCheck}
              onClick={handleConfirmDeleteTimetable}
            >
              Delete timetable
            </Button>
          </>
        }
      >
        <div className="nu-stack" style={{gap: 12}}>
          <Alert tone="warning" title="Only the weekly timetable will be deleted">
            Your classes, students, attendance records, lesson logs, and grades will stay completely intact in Groups and Markbook. You can upload a new timetable or re-schedule any class anytime.
          </Alert>

          <div className="nu-row" style={{flexWrap: 'wrap', gap: 6}}>
            {scheduledClasses.map((c) => (
              <Badge key={c.id}>{c.name} · {c.subject}</Badge>
            ))}
          </div>

          <label className="nu-row" style={{gap: 8, cursor: 'pointer'}}>
            <input
              type="checkbox"
              checked={deleteConfirmCheck}
              disabled={deleting}
              onChange={(e) => setDeleteConfirmCheck(e.target.checked)}
            />
            <span className="edu-small">
              Yes, delete the weekly timetable for all {scheduledClasses.length} scheduled class{scheduledClasses.length === 1 ? '' : 'es'}
            </span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
