import React, {useEffect, useMemo, useState} from 'react';
import {TeachingAnalysis} from '../analysis-model.js';
import {
  ActivityCard,
  Calendar,
  EmptyState,
  IconButton,
  LinkButton,
  Rail,
  ScrollArea,
  Tooltip,
  useToast,
} from '../design-system/index.js';
import {accentFor, classMeetingsListOnDate, formatLongDate, todayIso} from './useWorkspace.js';
import {listDraftKeys, sessionDraftKey} from '../draft-store.js';
import {
  customCardColors,
  isCustomHexColor,
  readClassColors,
  resolveClassColor,
} from './class-colors.js';

export function RightRail({
  data,
  draftScope,
  selectedDate,
  onSelectDate,
  onOpenSession,
  onNavigate,
}) {
  const toast = useToast();
  const [classColors, setClassColors] = useState(() => readClassColors());
  const [draftKeys, setDraftKeys] = useState(() => listDraftKeys(draftScope));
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

  // Upcoming activities for the selected date (supports multiple same-day slots + draft indicator)
  const dayActivities = useMemo(() => {
    const list = [];
    for (const c of activeClasses) {
      const slots = classMeetingsListOnDate(c, selectedDate);
      for (const m of slots) {
        const sk = m.sessionKey || '';
        const hasLog = Boolean((data.logs || []).find((l) => l.classId === c.id && l.date === selectedDate && (l.sessionKey || '') === sk));
        const hasAttendance = Boolean((data.checklists || []).find((ch) => ch.classId === c.id && ch.date === selectedDate && (ch.sessionKey || '') === sk));
        const hasDraft = draftKeys.has(sessionDraftKey({classId: c.id, date: selectedDate, sessionKey: sk}));
        const status = hasLog && hasAttendance ? 'complete' : (hasLog || hasAttendance) ? 'partial' : 'none';
        const statusLabel = hasDraft
          ? 'Unsaved local draft'
          : hasLog && hasAttendance
            ? 'Fully logged'
            : hasAttendance
              ? 'Attendance only'
              : hasLog
                ? 'Lesson log only'
                : 'Not logged';
        list.push({cls: c, meeting: m, sessionKey: sk, status, statusLabel, hasDraft});
      }
    }
    return list.sort((a, b) => String(a.meeting.start).localeCompare(String(b.meeting.start)) || String(a.sessionKey).localeCompare(String(b.sessionKey)));
  }, [activeClasses, data.logs, data.checklists, selectedDate, draftKeys]);

  const dayNum = Number(selectedDate.slice(8, 10));

  return (
    <Rail>
      <div className="nu-rail-top" style={{justifyContent: 'flex-end'}}>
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
              {dayActivities.map(({cls, meeting, sessionKey, status, statusLabel, hasDraft}) => {
                const resolved = resolveClassColor(cls, classColors, accentFor);
                const custom = isCustomHexColor(resolved) ? customCardColors(resolved) : null;
                return (
                  <button
                    key={`${cls.id}_${sessionKey || '1'}`}
                    type="button"
                    className={`nu-rail-tile ${custom ? 'nu-rail-tile--custom' : `nu-rail-tile--${resolved}`}`}
                    style={custom ? custom.cssVars : undefined}
                    onClick={() => onOpenSession(cls.id, selectedDate, sessionKey)}
                  >
                    <span className="nu-rail-tile__top">
                      <span className="nu-rail-tile__title">{cls.subgroup ? `${cls.name} · G${cls.subgroup}` : cls.name}{hasDraft ? ' · Draft' : ''}</span>
                      <span
                        className={`nu-rail-tile__dot nu-rail-tile__dot--${status}`}
                        data-edu-tooltip={statusLabel}
                        aria-label={statusLabel}
                      />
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
