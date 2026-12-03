import React, {useMemo, useState} from 'react';
import {TeachingAnalysis} from '../analysis-model.js';
import {
  AreaChart,
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  Input,
  Modal,
  ScrollArea,
  StatCard,
  Table,
} from '../design-system/index.js';
import {accentFor, addDays, todayIso} from './useWorkspace.js';

export function AnalysisView({data, searchQuery}) {
  const activeClasses = useMemo(
    () => (data.classes || []).filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );
  const [selectedIds, setSelectedIds] = useState([]);
  const [startDate, setStartDate] = useState(() => addDays(todayIso(), -60));
  const [endDate, setEndDate] = useState(() => todayIso());
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [detailStudent, setDetailStudent] = useState(null);

  const effectiveClassIds = selectedIds.length ? selectedIds : activeClasses.map((c) => c.id);

  const report = useMemo(() => {
    return TeachingAnalysis.build(data, {
      groups: effectiveClassIds,
      start: startDate,
      end: endDate,
    });
  }, [data, effectiveClassIds, startDate, endDate]);

  const students = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return report.students
      .map((s) => ({...s, sig: TeachingAnalysis.signal(s)}))
      .filter((s) => {
        if (onlyFlagged && !s.sig.flagged) return false;
        if (q && !`${s.name} ${s.sig.label}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => Number(b.sig.flagged) - Number(a.sig.flagged) || a.name.localeCompare(b.name));
  }, [report.students, onlyFlagged, searchQuery]);

  const flaggedCount = useMemo(
    () => report.students.filter((s) => TeachingAnalysis.signal(s).flagged).length,
    [report.students],
  );

  const dailyChart = useMemo(() => {
    const list = (report.days || []).slice(-8);
    if (!list.length) return [{label: '—', value: 0}];
    return list.map((d) => ({
      label: d.date.slice(5),
      value: d.attendance != null ? Math.round(d.attendance) : 0,
    }));
  }, [report.days]);

  const toggleGroup = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="nu-stack">
      <div className="nu-row nu-row--between">
        <div>
          <h1 className="edu-display" style={{fontSize: 28}}>Teaching Analysis</h1>
          <p className="edu-small" style={{marginTop: 4}}>
            Attendance &lt; 80% or negative participation points automatically trigger a review flag.
          </p>
        </div>
        <div className="nu-row">
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{width: 155}} aria-label="Start date" />
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{width: 155}} aria-label="End date" />
          <Button variant={onlyFlagged ? 'danger' : 'secondary'} onClick={() => setOnlyFlagged((v) => !v)}>
            {onlyFlagged ? 'Showing flagged only' : `Flagged (${flaggedCount})`}
          </Button>
        </div>
      </div>

      {/* Group filter chips */}
      <div className="nu-row">
        <Chip size="lg" aria-pressed={selectedIds.length === 0} onClick={() => setSelectedIds([])}>
          All groups
        </Chip>
        {activeClasses.map((c) => (
          <Chip key={c.id} size="lg" aria-pressed={selectedIds.includes(c.id)} onClick={() => toggleGroup(c.id)}>
            {c.name}
          </Chip>
        ))}
      </div>

      {/* KPI Row */}
      <div className="nu-grid-4">
        <StatCard
          label="Attendance Rate"
          value={report.attendance != null ? `${Math.round(report.attendance)}%` : '—'}
          icon="attendance"
          color="blue"
        />
        <StatCard
          label="Total Points"
          value={report.points > 0 ? `+${report.points}` : String(report.points ?? 0)}
          icon="sparkle"
          color="green"
        />
        <StatCard
          label="Review Flags"
          value={flaggedCount}
          down={flaggedCount > 0}
          delta={flaggedCount ? 'Needs follow-up' : 'All on track'}
          icon="warning"
          color="orange"
        />
        <StatCard
          label="Days Recorded"
          value={report.days?.length || 0}
          icon="calendar"
          color="pink"
        />
      </div>

      <Card title="Daily Attendance Trend (%)">
        <AreaChart data={dailyChart} min={0} max={100} step={25} label="Daily attendance trend" />
      </Card>

      <Card title={`Students (${students.length})`}>
        {students.length ? (
          <Table
            caption="Student attendance and participation analysis"
            rows={students}
            columns={[
              {
                key: 'name',
                header: 'Student',
                render: (s) => (
                  <div className="edu-table__person">
                    <Avatar name={s.name} color={accentFor(s.id)} size="sm" />
                    <span>{s.name}</span>
                  </div>
                ),
              },
              {
                key: 'attended',
                header: 'Attended',
                numeric: true,
                render: (s) => `${s.attended ?? 0} / ${s.expected ?? 0}`,
              },
              {
                key: 'rate',
                header: 'Attendance %',
                numeric: true,
                render: (s) => (s.attendance != null ? `${Math.round(s.attendance)}%` : '—'),
              },
              {
                key: 'points',
                header: 'Points',
                numeric: true,
                render: (s) => (s.points > 0 ? `+${s.points}` : String(s.points ?? 0)),
              },
              {
                key: 'signal',
                header: 'Status',
                render: (s) => (
                  <Badge dot tone={s.sig.flagged ? 'danger' : s.count ? 'success' : undefined}>
                    {s.sig.label}
                  </Badge>
                ),
              },
              {
                key: 'history',
                header: '',
                numeric: true,
                render: (s) => (
                  <Button size="sm" variant="ghost" onClick={() => setDetailStudent(s)}>History</Button>
                ),
              },
            ]}
          />
        ) : (
          <EmptyState icon="chart" title="No student records in this range">
            Adjust the date range or save attendance checklists to see analysis here.
          </EmptyState>
        )}
      </Card>

      <Modal
        open={Boolean(detailStudent)}
        onClose={() => setDetailStudent(null)}
        title={detailStudent?.name || 'Student History'}
        subtitle={detailStudent ? `${detailStudent.attendance != null ? `${Math.round(detailStudent.attendance)}% attendance` : 'No rate'} · ${detailStudent.points} points` : ''}
        footer={<Button onClick={() => setDetailStudent(null)}>Close</Button>}
      >
        {detailStudent?.records?.length ? (
          <ScrollArea maxHeight={340}>
            {detailStudent.records.map((r, i) => (
              <div key={`${r.date}_${i}`} className="nu-history-item">
                <div className="nu-history-item__head">
                  <strong>{r.date}</strong>
                  <div className="nu-row" style={{gap: 6}}>
                    <Badge dot tone={r.attendance === 'present' ? 'success' : r.attendance === 'late' ? 'warning' : r.attendance === 'absent' ? 'danger' : 'info'}>
                      {r.attendance}
                    </Badge>
                    <Badge>{r.participation > 0 ? `+${r.participation}` : r.participation} pts</Badge>
                  </div>
                </div>
                {r.note && <p className="nu-history-item__body">{r.note}</p>}
              </div>
            ))}
          </ScrollArea>
        ) : (
          <p className="edu-small">No dated marks found for this student in the selected range.</p>
        )}
      </Modal>
    </div>
  );
}
