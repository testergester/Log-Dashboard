import React, {useMemo, useState} from 'react';
import {TeachingAnalysis} from '../analysis-model.js';
import {buildAnalysisRecordsCsv, buildAnalysisSummaryCsv, downloadCsv} from '../csv-export.js';
import {recordStep} from '../crash-log.js';
import {
  AreaChart,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Chip,
  EmptyState,
  Input,
  LinearProgress,
  Modal,
  ScrollArea,
  Select,
  StatCard,
  SvgIcon,
  Table,
  useToast,
} from '../design-system/index.js';
import {accentFor, addDays, todayIso} from './useWorkspace.js';

export function AnalysisView({data, searchQuery}) {
  const toast = useToast();
  const activeClasses = useMemo(
    () => (data.classes || []).filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );
  const classById = useMemo(() => new Map((data.classes || []).map((c) => [c.id, c])), [data.classes]);
  const studentById = useMemo(() => new Map([...(data.archivedStudents || []), ...(data.students || [])].map((s) => [s.id, s])), [data.students, data.archivedStudents]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [startDate, setStartDate] = useState(() => addDays(todayIso(), -60));
  const [endDate, setEndDate] = useState(() => todayIso());
  const [term, setTerm] = useState(() => Number(data.gradingSettings?.currentTerm || 1));
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [detailStudent, setDetailStudent] = useState(null);
  const [includeNotesInPdf, setIncludeNotesInPdf] = useState(true);
  const [exportingPdfId, setExportingPdfId] = useState('');

  const effectiveClassIds = selectedIds.length ? selectedIds : activeClasses.map((c) => c.id);

  const report = useMemo(() => {
    return TeachingAnalysis.build(data, {
      groups: effectiveClassIds,
      start: startDate,
      end: endDate,
      term,
    });
  }, [data, effectiveClassIds, startDate, endDate, term]);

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

  const handleExportSummaryCsv = () => {
    const csv = buildAnalysisSummaryCsv({students, classById, term});
    downloadCsv(csv, `analysis-summary-${startDate}_to_${endDate}.csv`);
    recordStep('export', {target: 'analysis-summary-csv'});
    toast({title: 'CSV exported', message: `Exported ${students.length} student summaries.`, tone: 'success'});
  };

  const handleExportRecordsCsv = () => {
    const csv = buildAnalysisRecordsCsv({records: report.records || [], classById, studentById});
    downloadCsv(csv, `analysis-records-${startDate}_to_${endDate}.csv`);
    recordStep('export', {target: 'analysis-records-csv'});
    toast({title: 'CSV exported', message: `Exported ${(report.records || []).length} attendance records.`, tone: 'success'});
  };

  const handleExportStudentPdf = async (stu) => {
    if (!stu) return;
    setExportingPdfId(stu.id);
    try {
      const {createStudentProgressPdf, downloadPdfBytes, loadBrowserPdfAssets} = await import('../pdf-export.js');
      const assets = await loadBrowserPdfAssets();
      const cls = classById.get(stu.primaryClassId) || null;
      const gs = data.gradingSettings || {};
      const classAssessments = (data.assessments || []).filter(
        (a) => a.classId === stu.primaryClassId && Number(a.term) === Number(term) && a.active !== false,
      );
      const tf = (data.termFormative || []).find(
        (x) => x.classId === stu.primaryClassId && Number(x.term) === Number(term),
      );
      const bytes = await createStudentProgressPdf({
        student: stu,
        className: cls?.name || stu.primaryClassId || 'Class',
        subject: cls?.subject || '',
        term,
        startDate,
        endDate,
        generatedDate: todayIso(),
        includeNotes: includeNotesInPdf,
        records: stu.records || [],
        assessments: classAssessments,
        formativeScore: tf?.scores?.[stu.id],
        quarter: stu.quarter,
        skills: stu.skills || [],
        settings: {
          school: gs.schoolName || 'Teaching Desk',
          year: gs.academicYear || '2026-2027',
          teacher: gs.teacherName || 'Teacher',
          foMax: gs.foMax ?? 10,
          totalMax: 100,
        },
      }, assets);
      const safeName = String(stu.name || 'student').replace(/[^A-Za-z0-9_-]+/g, '_');
      downloadPdfBytes(bytes, `Progress-Report-${safeName}-Term${term}.pdf`);
      recordStep('export', {target: 'student-progress-pdf'});
      toast({title: 'Report ready', message: `Downloaded parent/student PDF for ${stu.name}.`, tone: 'success'});
    } catch (e) {
      toast({title: 'PDF export failed', message: e?.message || 'Could not generate report.', tone: 'danger'});
    } finally {
      setExportingPdfId('');
    }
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
          <Select
            aria-label="Term"
            value={String(term)}
            onChange={(e) => setTerm(Number(e.target.value))}
            style={{width: 115}}
            options={[1, 2, 3, 4].map((t) => ({value: String(t), label: `Term ${t}`}))}
          />
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{width: 155}} aria-label="Start date" />
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{width: 155}} aria-label="End date" />
          <Button variant={onlyFlagged ? 'danger' : 'secondary'} onClick={() => setOnlyFlagged((v) => !v)}>
            {onlyFlagged ? 'Showing flagged only' : `Flagged (${flaggedCount})`}
          </Button>
          <Button variant="outline" icon="download" onClick={handleExportSummaryCsv} disabled={!students.length}>
            Summary CSV
          </Button>
          <Button variant="ghost" icon="download" onClick={handleExportRecordsCsv} disabled={!(report.records || []).length}>
            Records CSV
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
          label="Quarter Quality"
          value={report.quarterSummary?.quality != null ? `${Math.round(report.quarterSummary.quality)}%` : '—'}
          delta={report.quarterSummary?.assessed ? `Mean ${report.quarterSummary.average?.toFixed(2) ?? '—'}/5` : `Term ${term}`}
          icon="book"
          color="pink"
        />
      </div>

      <div className="nu-grid-even">
        <Card title={`PEDTECH Attendance × Mastery (Term ${term})`}>
          <div className="nu-stack nu-stack--sm">
            <div className="nu-quad-tile nu-quad-tile--orange">
              <div className="nu-quad-tile__left">
                <span className="nu-quad-tile__icon" aria-hidden="true"><SvgIcon name="warning" /></span>
                <div className="nu-quad-tile__body">
                  <span className="nu-quad-tile__label">Attendance Barrier</span>
                  <span className="nu-quad-tile__hint">Low attendance + low/pending mastery</span>
                </div>
              </div>
              <strong className="nu-quad-tile__value">{report.quadrants?.attendanceBarrier ?? 0}</strong>
            </div>
            <div className="nu-quad-tile nu-quad-tile--pink">
              <div className="nu-quad-tile__left">
                <span className="nu-quad-tile__icon" aria-hidden="true"><SvgIcon name="danger" /></span>
                <div className="nu-quad-tile__body">
                  <span className="nu-quad-tile__label">Skill Gap</span>
                  <span className="nu-quad-tile__hint">Present, struggling on skills/marks</span>
                </div>
              </div>
              <strong className="nu-quad-tile__value">{report.quadrants?.skillGap ?? 0}</strong>
            </div>
            <div className="nu-quad-tile nu-quad-tile--blue">
              <div className="nu-quad-tile__left">
                <span className="nu-quad-tile__icon" aria-hidden="true"><SvgIcon name="info" /></span>
                <div className="nu-quad-tile__body">
                  <span className="nu-quad-tile__label">Boundary Watch</span>
                  <span className="nu-quad-tile__hint">Within 4 pts of next grade cutoff</span>
                </div>
              </div>
              <strong className="nu-quad-tile__value">{report.quadrants?.boundaryWatch ?? 0}</strong>
            </div>
            <div className="nu-quad-tile nu-quad-tile--green">
              <div className="nu-quad-tile__left">
                <span className="nu-quad-tile__icon" aria-hidden="true"><SvgIcon name="check" /></span>
                <div className="nu-quad-tile__body">
                  <span className="nu-quad-tile__label">Quality (4–5)</span>
                  <span className="nu-quad-tile__hint">Meeting or exceeding target mastery</span>
                </div>
              </div>
              <strong className="nu-quad-tile__value">{report.quadrants?.quality ?? 0}</strong>
            </div>
          </div>
        </Card>

        <Card title={`Skill Mastery Heatmap (Term ${term})`}>
          {report.skills?.length ? (
            <div className="nu-stack" style={{gap: 12}}>
              {report.skills.map((sk) => {
                const pct = Math.round(sk.percentage ?? 0);
                return (
                  <div key={sk.skill} className="nu-stack" style={{gap: 4}}>
                    <div className="nu-row nu-row--between">
                      <strong>{sk.skill}</strong>
                      <span className="edu-small">{pct}% ({sk.count} marks)</span>
                    </div>
                    <LinearProgress
                      value={pct}
                      tone={pct < 60 ? 'danger' : pct >= 85 ? 'success' : 'primary'}
                      label={sk.skill}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState icon="book" title="No skill marks yet">
              Add skill-tagged СОР or СОЧ assessments in Markbook to see skill mastery here.
            </EmptyState>
          )}
        </Card>
      </div>

      <Card title="Daily Attendance Trend (%)">
        <div className="nu-trend-chart">
          <AreaChart data={dailyChart} min={0} max={100} step={25} width={920} height={200} pad={{l: 42, r: 12, t: 12, b: 26}} label="Daily attendance trend" />
        </div>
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
                key: 'quarter',
                header: `Term ${term}`,
                numeric: true,
                render: (s) =>
                  s.quarter?.complete
                    ? `${s.quarter.rounded}/${s.quarter.totalMax || 100} · G${s.quarter.grade}`
                    : '—',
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
                  <div className="nu-row" style={{justifyContent: 'flex-end', gap: 6}}>
                    <Button size="sm" variant="outline" loading={exportingPdfId === s.id} onClick={() => handleExportStudentPdf(s)}>
                      Parent PDF
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDetailStudent(s)}>History</Button>
                  </div>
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
        footer={
          <div className="nu-row nu-row--between" style={{width: '100%', flexWrap: 'wrap', gap: 8}}>
            <Checkbox
              checked={includeNotesInPdf}
              onChange={(e) => setIncludeNotesInPdf(e.target.checked)}
              label="Include teacher notes in PDF"
            />
            <div className="nu-row" style={{gap: 8}}>
              <Button
                variant="secondary"
                icon="download"
                loading={exportingPdfId === detailStudent?.id}
                onClick={() => handleExportStudentPdf(detailStudent)}
              >
                Parent / Student Report (PDF)
              </Button>
              <Button onClick={() => setDetailStudent(null)}>Close</Button>
            </div>
          </div>
        }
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
