import React, {useMemo, useState} from 'react';
import {
  assessmentMax,
  assessmentResult,
  DEFAULT_GRADING_POLICY,
  gradeForScore,
  normalizePolicy,
  quarterCalculation,
  quarterSummary,
} from '../grading-rules.js';
import {createTermbookPdf, downloadPdfBytes, loadBrowserPdfAssets} from '../pdf-export.js';
import {loadSheetJs, parseJournalXls} from '../journal-import.js';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  StatCard,
  Table,
  useToast,
} from '../design-system/index.js';
import {accentFor, todayIso} from './useWorkspace.js';

export function MarkbookView({data, onMutate}) {
  const toast = useToast();
  const activeClasses = useMemo(
    () => (data.classes || []).filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [data.classes],
  );
  const [classId, setClassId] = useState(() => activeClasses[0]?.id || '');
  const selectedClassId = activeClasses.some((c) => c.id === classId) ? classId : activeClasses[0]?.id || '';
  const cls = activeClasses.find((c) => c.id === selectedClassId);

  const settings = data.gradingSettings || DEFAULT_GRADING_POLICY;
  const policy = useMemo(() => normalizePolicy(settings), [settings]);
  const [term, setTerm] = useState(settings.currentTerm || 1);
  const academicYear = settings.academicYear || '2026-2027';

  const [addOpen, setAddOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState('СОР');
  const [newMax, setNewMax] = useState('24');
  const [newSkill, setNewSkill] = useState('Problem Solving');
  const [exporting, setExporting] = useState(false);

  const students = useMemo(
    () => (data.students || []).filter((s) => s.officialGroupId === selectedClassId).sort((a, b) => a.name.localeCompare(b.name)),
    [data.students, selectedClassId],
  );

  const termAssessments = useMemo(
    () => (data.assessments || []).filter((a) => a.classId === selectedClassId && Number(a.term) === Number(term) && a.academicYear === academicYear),
    [data.assessments, selectedClassId, term, academicYear],
  );

  const formativeRecord = useMemo(
    () => (data.termFormative || []).find((tf) => tf.classId === selectedClassId && Number(tf.term) === Number(term) && tf.academicYear === academicYear) || {scores: {}},
    [data.termFormative, selectedClassId, term, academicYear],
  );

  const rows = useMemo(() => {
    return students.map((s) => {
      const calc = quarterCalculation({
        assessments: termAssessments,
        formative: formativeRecord.scores || {},
        term,
        studentId: s.id,
        policy,
      });
      return {student: s, calc};
    });
  }, [students, termAssessments, formativeRecord, term, policy]);

  const summary = useMemo(() => quarterSummary(rows.map((r) => r.calc)), [rows]);

  const handleAddAssessment = async () => {
    try {
      const total = Math.max(3, Number(newMax) || 24);
      const count = Math.max(policy.partsMin || 3, 1);
      const base = Math.floor(total / count);
      const rem = total - base * count;
      const parts = Array.from({length: count}, (_, i) => ({
        name: `Part ${i + 1}`,
        max: base + (i === 0 ? rem : 0),
        skill: newSkill || 'General',
      }));
      await onMutate('saveAssessment', {
        assessment: {
          classId: selectedClassId,
          academicYear,
          term: Number(term),
          type: newType,
          name: newTitle.trim() || `${newType} ${termAssessments.length + 1}`,
          date: todayIso(),
          parts,
        },
      });
      setAddOpen(false);
      setNewTitle('');
      toast({title: 'Assessment added', message: 'You can now enter student scores in the table.', tone: 'success'});
    } catch (e) {
      toast({title: 'Could not add assessment', message: e?.message, tone: 'danger'});
    }
  };

  const handleFormativeChange = async (studentId, raw) => {
    const val = raw === '' ? null : Number(raw);
    if (val !== null && (!Number.isFinite(val) || val < 0 || val > policy.foMax)) return;
    try {
      await onMutate('saveFormativeMark', {
        classId: selectedClassId,
        academicYear,
        term: Number(term),
        studentId,
        score: val,
      });
    } catch (e) {
      toast({title: 'Score rejected', message: e?.message, tone: 'danger'});
    }
  };

  const handleAssessmentScore = async (assessment, studentId, raw) => {
    const max = assessmentMax(assessment);
    const val = raw === '' ? null : Number(raw);
    if (val !== null && (!Number.isFinite(val) || val < 0 || val > max)) return;
    let remaining = val;
    const scores = val === null
      ? assessment.parts.map(() => null)
      : assessment.parts.map((p) => {
          const take = Math.min(Number(p.max), Math.max(0, remaining));
          remaining = Math.round((remaining - take) * 100) / 100;
          return take;
        });
    try {
      await onMutate('saveAssessmentRow', {
        assessmentId: assessment.id,
        studentId,
        scores,
      });
    } catch (e) {
      toast({title: 'Score rejected', message: e?.message, tone: 'danger'});
    }
  };

  const handleExportPdf = async () => {
    if (!cls) return;
    setExporting(true);
    try {
      const assets = await loadBrowserPdfAssets();
      const teacherName = settings.teacherName || 'Teacher';
      const bytes = await createTermbookPdf({
        report: true,
        className: cls.name,
        scopeLabel: 'Whole class',
        term: Number(term),
        settings: {
          school: settings.schoolName || 'Teaching Desk',
          subject: cls.subject,
          year: academicYear,
          teacher: teacherName,
          foMax: policy.foMax,
          totalMax: policy.totalMax,
        },
        teachers: [teacherName],
        students,
        assessments: termAssessments,
        formative: formativeRecord.scores || {},
        quarterResults: Object.fromEntries(rows.map((r) => [r.student.id, r.calc])),
        summary,
      }, assets);
      downloadPdfBytes(bytes, `${cls.name}-Term-${term}.pdf`.replace(/\s+/g, '_'));
      toast({title: 'PDF exported', message: `Downloaded ${cls.name}-Term-${term}.pdf`, tone: 'success'});
    } catch (e) {
      toast({title: 'Export failed', message: e?.message || 'Could not build Termbook PDF.', tone: 'danger'});
    } finally {
      setExporting(false);
    }
  };

  const handleJournalUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const xlsx = await loadSheetJs();
      const parsed = parseJournalXls(new Uint8Array(await file.arrayBuffer()), file.name, xlsx);
      toast({
        title: 'Journal parsed',
        message: `Found ${parsed.names?.length || 0} students in ${file.name}.`,
        tone: 'info',
      });
    } catch (err) {
      toast({title: 'Journal parse error', message: err?.message || 'Unsupported file.', tone: 'danger'});
    } finally {
      e.target.value = '';
    }
  };

  if (!cls) {
    return (
      <Card>
        <EmptyState icon="book" title="No active classes">Add a class in Groups first to use the Markbook.</EmptyState>
      </Card>
    );
  }

  return (
    <div className="nu-stack">
      <div className="nu-row nu-row--between">
        <div>
          <h1 className="edu-display" style={{fontSize: 28}}>Markbook & Grades</h1>
          <p className="edu-small" style={{marginTop: 4}}>
            {academicYear} · Term {term} · ФО ({policy.foMax}) + СОР ({policy.sorTotalMax}) + СОЧ ({policy.sochTotalMax})
          </p>
        </div>
        <div className="nu-row">
          <Select
            aria-label="Class"
            value={selectedClassId}
            onChange={(e) => setClassId(e.target.value)}
            style={{width: 190}}
            options={activeClasses.map((c) => ({value: c.id, label: c.name}))}
          />
          <Select
            aria-label="Term"
            value={String(term)}
            onChange={(e) => setTerm(Number(e.target.value))}
            style={{width: 120}}
            options={[1, 2, 3, 4].map((t) => ({value: String(t), label: `Term ${t}`}))}
          />
          <label className="edu-btn edu-btn--ghost" style={{cursor: 'pointer'}}>
            Import XLS
            <input type="file" accept=".xls,.xlsx,.csv" hidden onChange={handleJournalUpload} />
          </label>
          <Button variant="secondary" icon="download" loading={exporting} onClick={handleExportPdf}>Export PDF</Button>
          <Button icon="plus" onClick={() => setAddOpen(true)}>Add assessment</Button>
        </div>
      </div>

      <div className="nu-grid-4">
        <StatCard label="Students" value={students.length} icon="user" color="blue" />
        <StatCard label="Assessments" value={termAssessments.length} icon="book" color="pink" />
        <StatCard label="Class Average" value={summary.average != null ? `${summary.average.toFixed(1)}%` : '—'} icon="chart" color="green" />
        <StatCard label="Quality (4 & 5)" value={summary.qualityRate != null ? `${Math.round(summary.qualityRate)}%` : '—'} icon="sparkle" color="orange" />
      </div>

      <Card title={`${cls.name} · Term ${term} Gradebook`}>
        {students.length ? (
          <Table
            caption="Term markbook"
            rows={rows}
            rowKey={(r) => r.student.id}
            columns={[
              {
                key: 'student',
                header: 'Student',
                render: ({student}) => (
                  <div className="edu-table__person">
                    <Avatar name={student.name} color={accentFor(student.id)} size="sm" />
                    <span>{student.name}</span>
                  </div>
                ),
              },
              {
                key: 'fo',
                header: `ФО (/${policy.foMax})`,
                numeric: true,
                render: ({student}) => (
                  <Input
                    type="number"
                    min={0}
                    max={policy.foMax}
                    step="0.5"
                    className="nu-score-input"
                    defaultValue={formativeRecord.scores?.[student.id] ?? ''}
                    onBlur={(e) => handleFormativeChange(student.id, e.target.value)}
                    aria-label={`Formative score for ${student.name}`}
                  />
                ),
              },
              ...termAssessments.map((a) => ({
                key: a.id,
                header: `${a.name || a.title} (/${assessmentMax(a)})`,
                numeric: true,
                render: ({student}) => {
                  const res = assessmentResult(a, student.id);
                  return (
                    <Input
                      type="number"
                      min={0}
                      max={assessmentMax(a)}
                      step="0.5"
                      className="nu-score-input"
                      defaultValue={res.earned ?? ''}
                      onBlur={(e) => handleAssessmentScore(a, student.id, e.target.value)}
                      aria-label={`${a.name || a.title} for ${student.name}`}
                    />
                  );
                },
              })),
              {
                key: 'total',
                header: 'Quarter %',
                numeric: true,
                render: ({calc}) => <strong>{calc.roundedScore != null ? `${calc.roundedScore}%` : '—'}</strong>,
              },
              {
                key: 'grade',
                header: 'Grade',
                numeric: true,
                render: ({calc}) => {
                  const g = calc.grade ?? (calc.roundedScore != null ? gradeForScore(calc.roundedScore, policy) : null);
                  if (g == null) return <Badge>Pending</Badge>;
                  return <Badge dot tone={g >= 4 ? 'success' : g === 3 ? 'warning' : 'danger'}>Grade {g}</Badge>;
                },
              },
            ]}
          />
        ) : (
          <EmptyState icon="user" title="No students in this group">
            Enroll students in the Groups tab to record formative and summative scores.
          </EmptyState>
        )}
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Summative Assessment"
        subtitle={`Adds a СОР or СОЧ column to ${cls.name} (Term ${term}).`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button icon="check" onClick={handleAddAssessment}>Create</Button>
          </>
        }
      >
        <Field label="Title">
          <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g. СОР 2 · Algebra" />
        </Field>
        <div className="nu-grid-even">
          <Field label="Type">
            <Select value={newType} onChange={(e) => setNewType(e.target.value)} options={[{value: 'СОР', label: 'СОР (Unit)'}, {value: 'СОЧ', label: 'СОЧ (Term Exam)'}]} />
          </Field>
          <Field label="Max Points">
            <Input type="number" min={1} max={100} value={newMax} onChange={(e) => setNewMax(e.target.value)} />
          </Field>
        </div>
        <Field label="Skill Focus" optional>
          <Input value={newSkill} onChange={(e) => setNewSkill(e.target.value)} placeholder="Problem Solving" />
        </Field>
        <Alert tone="info">Scores entered in the table save automatically on blur.</Alert>
      </Modal>
    </div>
  );
}
