import React, {useMemo} from 'react';
import {TeachingAnalysis} from '../analysis-model.js';
import {
  ActivityCard,
  Calendar,
  EmptyState,
  IconButton,
  LinkButton,
  Menu,
  ProfileChip,
  Rail,
  ScrollArea,
  Tooltip,
  useToast,
} from '../design-system/index.js';
import {accentFor, classMeetingsOnDate, formatLongDate, todayIso} from './useWorkspace.js';

export function RightRail({
  data,
  teacherName,
  selectedDate,
  onSelectDate,
  onOpenSession,
  onNavigate,
  onSignOut,
  isDemo,
}) {
  const toast = useToast();
  const activeClasses = useMemo(() => (data.classes || []).filter((c) => c.active), [data.classes]);

  // Count review flags across all active classes
  const flagCount = useMemo(() => {
    const built = TeachingAnalysis.build(data, {groups: activeClasses.map((c) => c.id)});
    return built.students.filter((s) => TeachingAnalysis.signal(s).flagged).length;
  }, [data, activeClasses]);

  // Calendar event dots: mark dates with saved logs/checklists
  const calendarEvents = useMemo(() => {
    const map = {};
    for (const log of data.logs || []) {
      map[log.date] = accentFor(log.classId);
    }
    for (const ch of data.checklists || []) {
      if (!map[ch.date]) map[ch.date] = accentFor(ch.classId);
    }
    return map;
  }, [data.logs, data.checklists]);

  // Upcoming activities for the selected date
  const dayActivities = useMemo(() => {
    const list = [];
    for (const c of activeClasses) {
      const m = classMeetingsOnDate(c, selectedDate);
      if (!m) continue;
      list.push({cls: c, meeting: m});
    }
    return list.sort((a, b) => String(a.meeting.start).localeCompare(String(b.meeting.start)));
  }, [activeClasses, selectedDate]);

  const dayNum = Number(selectedDate.slice(8, 10));

  return (
    <Rail>
      <div className="nu-rail-top">
        <Tooltip content={flagCount ? `${flagCount} student review flags` : 'No student flags'}>
          <IconButton
            label="Review alerts"
            svgIcon="bell"
            dot={flagCount > 0}
            onClick={() => {
              if (flagCount) onNavigate('analysis');
              else toast({title: 'All clear', message: 'No students are currently flagged for review.', tone: 'success'});
            }}
          />
        </Tooltip>

        <Menu
          label="Teacher profile menu"
          trigger={<ProfileChip name={teacherName} color={accentFor(teacherName)} />}
          items={[
            {label: 'Settings & Archives', icon: 'edit', onSelect: () => onNavigate('settings')},
            'separator',
            {label: 'Switch to Astryx UI', icon: 'arrowLeft', onSelect: () => { window.location.href = './astryx.html'; }},
            {label: 'Switch to Classic UI', icon: 'arrowLeft', onSelect: () => { window.location.href = './index.html'; }},
            {label: 'Design System Showcase', icon: 'sparkle', onSelect: () => { window.location.href = './design-system.html'; }},
            'separator',
            {label: isDemo ? 'Exit Preview Mode' : 'Sign Out', icon: 'trash', tone: 'danger', onSelect: onSignOut},
          ]}
        />
      </div>

      <Calendar
        title="My Progress"
        defaultMonth={new Date(`${selectedDate}T12:00:00Z`)}
        today={new Date(`${todayIso()}T12:00:00Z`)}
        selected={selectedDate}
        onSelect={onSelectDate}
        events={calendarEvents}
      />

      <div className="nu-rail-section">
        <div className="nu-rail-section__head">
          <h2 className="edu-section-title">Classes on {selectedDate.slice(5)}</h2>
          <LinkButton onClick={() => onNavigate('groups')}>Groups</LinkButton>
        </div>

        {dayActivities.length ? (
          <ScrollArea maxHeight={440}>
            <div className="nu-rail-grid">
              {dayActivities.map(({cls, meeting}) => {
                const color = accentFor(cls.id);
                return (
                  <button
                    key={cls.id}
                    type="button"
                    className={`nu-rail-tile nu-rail-tile--${color}`}
                    onClick={() => onOpenSession(cls.id, selectedDate)}
                  >
                    <span className="nu-rail-tile__top">
                      <span className="nu-rail-tile__title">{cls.subgroup ? `${cls.name} · G${cls.subgroup}` : cls.name}</span>
                      <span className="nu-rail-tile__dot" aria-hidden="true" />
                    </span>
                    <span className="nu-rail-tile__time">{meeting.start} – {meeting.end}</span>
                    <span className="nu-rail-tile__sub">{meeting.room || cls.subject}</span>
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        ) : (
          <EmptyState icon="calendar" title="No classes">
            Select another day on the calendar to view scheduled meetings.
          </EmptyState>
        )}
      </div>
    </Rail>
  );
}
