import React, {useEffect, useMemo, useRef, useState} from 'react';
import * as fb from '../firebase-client.js';
import {buildBellPeriods, computeAfternoonStart, DEFAULT_BELL_SCHEDULE} from '../grading-rules.js';
import {importClasses, matchTimetableDraftsToClasses} from '../timetable-format.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '../design-system/index.js';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const CREATE_NEW_TARGET = '__create__';

const WEEKDAY_OPTIONS = [
  {value: '1', label: 'Mon'},
  {value: '2', label: 'Tue'},
  {value: '3', label: 'Wed'},
  {value: '4', label: 'Thu'},
  {value: '5', label: 'Fri'},
  {value: '6', label: 'Sat'},
  {value: '7', label: 'Sun'},
];

const ACTIVITY_OPTIONS = [
  {value: 'regular', label: 'Regular class'},
  {value: 'eca', label: 'ECA'},
  {value: 'master_class', label: 'Master class'},
  {value: 'fakultativ', label: 'Fakultativ'},
];

const SUBGROUP_OPTIONS = [
  {value: '', label: 'Whole class'},
  {value: '1', label: 'Group 1'},
  {value: '2', label: 'Group 2'},
];

const BREAK_OPTIONS = [
  {value: '0', label: 'Off (no break)'},
  {value: '5', label: '5 min'},
  {value: '10', label: '10 min'},
  {value: '15', label: '15 min'},
  {value: '20', label: '20 min'},
  {value: '30', label: '30 min'},
];

let pdfjsPromise = null;
async function loadPdfJs() {
  if (!pdfjsPromise) {
    const pdfUrl = new URL('./vendor/pdf.min.mjs', window.location.href).href;
    const workerUrl = new URL('./vendor/pdf.worker.min.mjs', window.location.href).href;
    pdfjsPromise = import(/* @vite-ignore */ pdfUrl).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
      return lib;
    }).catch((err) => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

async function renderPdfPageToPng(pdfDoc, pageNum) {
  const page = await pdfDoc.getPage(pageNum);
  const base = page.getViewport({scale: 1});
  const targetScale = 200 / 72; // 200 DPI (pdf.js base is 72 DPI)
  const maxDim = 2800;
  const scale = Math.min(targetScale, maxDim / Math.max(base.width, base.height));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({canvasContext: ctx, viewport}).promise;
  return canvas.toDataURL('image/png');
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function validateDrafts(drafts, activeClasses, allClasses = activeClasses) {
  const selected = drafts.filter((d) => d.included);
  if (!selected.length) return {ok: false, error: 'Include at least one class to save.'};

  const updatingIds = new Set(selected.filter((d) => d.targetMode === 'update' && d.targetClassId).map((d) => d.targetClassId));
  const usedUpdateTargets = new Set();
  const usedNewIds = new Set();
  const activeIds = new Set(activeClasses.map((c) => c.id));
  const archivedIds = new Set((allClasses || []).filter((c) => c && !c.active).map((c) => c.id));
  const allSlots = [];

  for (const c of activeClasses) {
    if (updatingIds.has(c.id) || c.scheduled === false) continue;
    const ms = Array.isArray(c.meetings) ? c.meetings : Object.values(c.meetings || {});
    for (const m of ms) {
      allSlots.push({label: c.name, weekday: Number(m.weekday), start: m.start, end: m.end});
    }
  }

  for (const d of selected) {
    const name = String(d.name || '').trim();
    const subject = String(d.subject || '').trim();
    if (!name) return {ok: false, error: 'Every included class needs a name.'};
    if (!subject) return {ok: false, error: `${name}: enter a subject.`};

    if (d.targetMode === 'update') {
      if (!d.targetClassId || !activeIds.has(d.targetClassId)) {
        return {ok: false, error: `${name}: choose a valid existing class to update.`};
      }
      if (usedUpdateTargets.has(d.targetClassId)) {
        return {ok: false, error: `More than one imported row targets existing class "${name}".`};
      }
      usedUpdateTargets.add(d.targetClassId);
    } else {
      const reqId = String(d.requestedId || name).trim().replace(/[^A-Za-z0-9._ -]/g, '').slice(0, 80);
      if (!reqId || !/^[A-Za-z0-9]/.test(reqId)) {
        return {ok: false, error: `${name}: class ID must start with a letter or digit.`};
      }
      if (archivedIds.has(reqId)) {
        return {ok: false, error: `${name}: class ID "${reqId}" belongs to an archived class. Restore or permanently delete it in Settings → Archives, or rename this class.`};
      }
      if (activeIds.has(reqId) || usedNewIds.has(reqId)) {
        return {ok: false, error: `${name}: class ID "${reqId}" already exists. Choose "Update existing" or rename.`};
      }
      usedNewIds.add(reqId);
    }

    const meetings = d.meetings || [];
    if (!meetings.length) return {ok: false, error: `${name}: add at least one weekly meeting.`};
    const seenDays = new Set();
    for (const m of meetings) {
      const wd = Number(m.weekday);
      if (!Number.isInteger(wd) || wd < 1 || wd > 7) return {ok: false, error: `${name}: choose a valid weekday.`};
      if (seenDays.has(wd)) return {ok: false, error: `${name}: choose each weekday only once.`};
      seenDays.add(wd);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(m.start || '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(m.end || '') || m.start >= m.end) {
        return {ok: false, error: `${name}: end time must be after start time (HH:MM).`};
      }
      for (const prev of allSlots) {
        if (prev.weekday === wd && m.start < prev.end && m.end > prev.start) {
          return {ok: false, error: `${name} (${m.start}–${m.end}) overlaps with ${prev.label} (${prev.start}–${prev.end}).`};
        }
      }
      allSlots.push({label: name, weekday: wd, start: m.start, end: m.end});
    }
  }

  return {ok: true, error: ''};
}

function ChoiceCard({selected, title, hint, onClick}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 4,
        width: '100%',
        padding: '12px 14px',
        borderRadius: 12,
        textAlign: 'left',
        cursor: 'pointer',
        border: `1.5px solid ${selected ? 'var(--edu-color-primary, #0077ff)' : 'var(--edu-color-border, #e4ebf5)'}`,
        background: selected ? 'var(--edu-color-primary-soft, #f0f7ff)' : 'var(--edu-color-surface, #ffffff)',
        color: 'var(--edu-color-text, #333333)',
        transition: 'border-color 140ms ease, background 140ms ease',
      }}
    >
      <strong style={{fontSize: 14, color: selected ? 'var(--edu-color-primary, #0077ff)' : 'inherit'}}>{title}</strong>
      {hint && <span className="edu-small">{hint}</span>}
    </button>
  );
}

export function TimetableImportModal({open, onClose, data, onMutate}) {
  const toast = useToast();
  const fileInputRef = useRef(null);

  const allClasses = data.classes || [];
  const activeClasses = useMemo(
    () => allClasses.filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)),
    [allClasses],
  );
  const bellDefaults = data.gradingSettings || DEFAULT_BELL_SCHEDULE;

  // Wizard step: 'program' | 'q1' | 'q2' | 'q3' | 'q4' | 'upload'
  const [step, setStep] = useState('program');
  const [profile, setProfile] = useState('step'); // 'step' | 'custom'

  // Custom questionnaire answers (one by one, 3 choices + 1 custom input each)
  const [timeChoice, setTimeChoice] = useState('hours'); // 'hours' | 'periods_break' | 'periods_nobreak'
  const [customTiming, setCustomTiming] = useState('');
  const [groupMode, setGroupMode] = useState('split_labels'); // 'whole' | 'split_labels' | 'all_one'
  const [forcedGroup, setForcedGroup] = useState(1);
  const [customGroupNote, setCustomGroupNote] = useState('');
  const [subjectChoice, setSubjectChoice] = useState('english'); // 'english' | 'multiple' | 'math' | 'custom'
  const [customSubject, setCustomSubject] = useState('');
  const [mergeMode, setMergeMode] = useState('activities'); // 'all' | 'none' | 'activities'
  const [customNote, setCustomNote] = useState('');

  // Input source: 'file' (PDF or screenshot) | 'text'
  const [sourceTab, setSourceTab] = useState('file');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(1);
  const [textInput, setTextInput] = useState('');
  const [dragging, setDragging] = useState(false);

  // Mutually exclusive Time Mode & Bell schedule
  const [timeMode, setTimeMode] = useState('periods');
  const [dayStart, setDayStart] = useState(() => bellDefaults.dayStart || DEFAULT_BELL_SCHEDULE.dayStart);
  const [periodMinutes, setPeriodMinutes] = useState(() => String(bellDefaults.periodMinutes ?? DEFAULT_BELL_SCHEDULE.periodMinutes));
  const [breakMinutes, setBreakMinutes] = useState(() => String(bellDefaults.breakMinutes ?? DEFAULT_BELL_SCHEDULE.breakMinutes));
  const [afternoonCustomized, setAfternoonCustomized] = useState(() => Boolean(bellDefaults.afternoonStart));
  const [afternoonStart, setAfternoonStart] = useState(() =>
    bellDefaults.afternoonStart ||
    computeAfternoonStart({
      dayStart: bellDefaults.dayStart || DEFAULT_BELL_SCHEDULE.dayStart,
      periodMinutes: bellDefaults.periodMinutes ?? DEFAULT_BELL_SCHEDULE.periodMinutes,
      breakMinutes: bellDefaults.breakMinutes ?? DEFAULT_BELL_SCHEDULE.breakMinutes,
      periodsPerShift: bellDefaults.periodsPerShift ?? DEFAULT_BELL_SCHEDULE.periodsPerShift,
    }),
  );

  useEffect(() => {
    if (afternoonCustomized) return;
    setAfternoonStart(computeAfternoonStart({
      dayStart,
      periodMinutes: Number(periodMinutes) || DEFAULT_BELL_SCHEDULE.periodMinutes,
      breakMinutes: Number(breakMinutes) || 0,
      periodsPerShift: 6,
    }));
  }, [dayStart, periodMinutes, breakMinutes, afternoonCustomized]);

  // Extraction & review state
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [drafts, setDrafts] = useState([]);

  const bellPreview = useMemo(() => {
    const built = buildBellPeriods({
      dayStart,
      afternoonStart,
      periodMinutes: Number(periodMinutes) || 45,
      breakMinutes: Number(breakMinutes) || 0,
      periodsPerShift: 6,
    });
    const fmt = (list) => list.map((p) => `L${p.number} ${p.start}–${p.end}`).join(' · ');
    return {
      morning: fmt(built.morning),
      afternoon: fmt(built.afternoon),
      schedule: built.schedule,
    };
  }, [dayStart, afternoonStart, periodMinutes, breakMinutes]);

  const resolvedSingleSubject = useMemo(() => {
    if (profile === 'step') return 'English';
    if (customSubject.trim()) return customSubject.trim();
    if (subjectChoice === 'english') return 'English';
    if (subjectChoice === 'math') return 'Mathematics';
    return '';
  }, [profile, subjectChoice, customSubject]);

  const resetAll = () => {
    setStep('program');
    setImageDataUrl('');
    setFileName('');
    setPdfDoc(null);
    setPdfPage(1);
    setPdfPageCount(1);
    setTextInput('');
    setError('');
    setWarnings([]);
    setDrafts([]);
  };

  const handleClose = () => {
    if (reading || saving) return;
    resetAll();
    onClose?.();
  };

  const selectStepProgram = () => {
    setProfile('step');
    setTimeMode('periods');
    setStep('upload');
  };

  const selectCustomProgram = () => {
    setProfile('custom');
    setStep('q1');
  };

  const chooseTimeOption = (choice) => {
    setTimeChoice(choice);
    if (choice === 'hours') {
      setTimeMode('hours');
    } else if (choice === 'periods_break') {
      setTimeMode('periods');
      if (Number(breakMinutes) === 0) setBreakMinutes('5');
    } else {
      setTimeMode('periods');
      setBreakMinutes('0');
    }
  };

  const loadFile = async (file) => {
    if (!file) return;
    setError('');
    if (file.size > MAX_FILE_BYTES) {
      setError('Choose a PDF or image smaller than 8 MB.');
      return;
    }
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (isPdf) {
      setReading(true);
      try {
        const pdfjs = await loadPdfJs();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = await pdfjs.getDocument({data: bytes}).promise;
        const png = await renderPdfPageToPng(doc, 1);
        setPdfDoc(doc);
        setPdfPage(1);
        setPdfPageCount(doc.numPages);
        setImageDataUrl(png);
        setFileName(file.name);
      } catch (e) {
        setError(e?.message || 'Could not render this PDF file.');
      } finally {
        setReading(false);
      }
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError('Upload a PDF, PNG, JPEG, or WebP file.');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setPdfDoc(null);
      setPdfPage(1);
      setPdfPageCount(1);
      setImageDataUrl(dataUrl);
      setFileName(file.name || 'Screenshot.png');
    } catch (e) {
      setError(e?.message || 'Could not read image.');
    }
  };

  const changePdfPage = async (nextPage) => {
    if (!pdfDoc || nextPage < 1 || nextPage > pdfPageCount) return;
    setReading(true);
    try {
      const png = await renderPdfPageToPng(pdfDoc, nextPage);
      setPdfPage(nextPage);
      setImageDataUrl(png);
    } catch (e) {
      setError(e?.message || 'Could not render PDF page.');
    } finally {
      setReading(false);
    }
  };

  useEffect(() => {
    if (!open || step !== 'upload' || sourceTab !== 'file') return undefined;
    const onPaste = (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((it) => it.kind === 'file' && ALLOWED_IMAGE_TYPES.has(it.type));
      if (!imgItem) return;
      const f = imgItem.getAsFile();
      if (f) {
        e.preventDefault();
        loadFile(f);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, step, sourceTab]);

  const canExtract = sourceTab === 'file' ? Boolean(imageDataUrl) : Boolean(textInput.trim());

  const handleExtract = async () => {
    if (!canExtract || reading) return;
    setReading(true);
    setError('');
    setWarnings([]);
    try {
      const token = await fb.getIdToken();
      const questionnaire = profile === 'custom'
        ? {
            timeMode,
            customTiming: customTiming.trim(),
            groupMode,
            forcedGroup,
            customGroupNote: customGroupNote.trim(),
            subjectMode: subjectChoice === 'multiple' && !customSubject.trim() ? 'multiple' : 'single',
            singleSubject: resolvedSingleSubject,
            mergeMode,
            customNote: customNote.trim(),
          }
        : undefined;

      const body = {
        profile,
        timeMode,
        ...(timeMode === 'periods' ? {bellSchedule: bellPreview.schedule} : {}),
        ...(questionnaire ? {questionnaire} : {}),
        ...(sourceTab === 'file' ? {image: imageDataUrl} : {text: textInput}),
      };
      const resp = await fetch('/api/timetable/extract', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify(body),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not extract timetable.');

      const matched = matchTimetableDraftsToClasses(json.classes || [], activeClasses).map((c) => {
        const sub = c.subgroup ?? (profile === 'custom' && groupMode === 'all_one' && (c.activityType || 'regular') === 'regular' ? forcedGroup : null);
        return {
          ...c,
          uid: crypto.randomUUID(),
          included: true,
          subgroup: sub,
          subject: c.subject || resolvedSingleSubject || 'English',
        };
      });
      setDrafts(matched);
      setWarnings(json.warnings || []);
      if (!matched.length) {
        setError('No scheduled classes were found in this timetable.');
      }
    } catch (e) {
      setError(e?.message || 'Timetable extraction failed.');
    } finally {
      setReading(false);
    }
  };

  const validation = useMemo(() => {
    if (saving) return {ok: true, error: ''};
    if (!drafts.length) return {ok: false, error: ''};
    return validateDrafts(drafts, activeClasses, allClasses);
  }, [saving, drafts, activeClasses, allClasses]);

  const draftStats = useMemo(() => {
    const selected = drafts.filter((d) => d.included);
    const updates = selected.filter((d) => d.targetMode === 'update').length;
    const creates = selected.length - updates;
    const meetings = selected.reduce((sum, d) => sum + (d.meetings?.length || 0), 0);
    return {selected: selected.length, updates, creates, meetings};
  }, [drafts]);

  const updateDraft = (uid, updater) => {
    setDrafts((prev) => prev.map((d) => (d.uid === uid ? updater(d) : d)));
  };

  const handleSave = async () => {
    if (!validation.ok || saving) return;
    setSaving(true);
    setError('');
    try {
      const selected = drafts.filter((d) => d.included).map((d) => {
        const cleanId = d.targetMode === 'update'
          ? d.targetClassId
          : (String(d.requestedId || d.name).trim().replace(/[^A-Za-z0-9._ -]/g, '').slice(0, 80) || undefined);
        return {
          ...(d.targetMode === 'update' ? {id: cleanId} : {requestedId: cleanId}),
          name: String(d.name || '').trim(),
          subject: String(d.subject || '').trim(),
          activityType: d.activityType || 'regular',
          subgroup: d.subgroup === 1 || d.subgroup === 2 ? d.subgroup : null,
          meetings: d.meetings,
        };
      });
      const payload = importClasses(selected);
      await onMutate('importTimetable', {classes: payload, allowUpdate: true});
      const parts = [];
      if (draftStats.updates) parts.push(`updated ${draftStats.updates} existing class${draftStats.updates === 1 ? '' : 'es'}`);
      if (draftStats.creates) parts.push(`added ${draftStats.creates} new class${draftStats.creates === 1 ? '' : 'es'}`);
      toast({
        title: 'Timetable populated',
        message: parts.join(' · ') + ` (${draftStats.meetings} weekly sessions).`,
        tone: 'success',
      });
      resetAll();
      onClose?.();
    } catch (e) {
      setError(e?.message || 'Could not save timetable.');
    } finally {
      setSaving(false);
    }
  };

  const stepTitle = {
    program: 'Import Timetable',
    q1: 'Timetable Setup · Question 1 of 4',
    q2: 'Timetable Setup · Question 2 of 4',
    q3: 'Timetable Setup · Question 3 of 4',
    q4: 'Timetable Setup · Question 4 of 4',
    upload: profile === 'step' ? 'Import STEP Programme Timetable' : 'Upload & Extract Timetable',
  }[step];

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size={step === 'upload' ? 'lg' : undefined}
      title={stepTitle}
    >
      {/* STEP 0: Are you in the STEP Programme? */}
      {step === 'program' && (
        <div className="nu-stack" style={{gap: 14}}>
          <div className="edu-title" style={{fontSize: 16}}>Are you in the STEP Programme?</div>
          <p className="edu-small" style={{marginTop: -6}}>
            STEP teachers get a ready-made setup tailored to Official STEP Weekly Timetables. Other teachers answer 4 quick questions so any school layout is read accurately.
          </p>
          <div className="nu-stack" style={{gap: 10}}>
            <ChoiceCard
              selected={false}
              title="Yes — I am in the STEP Programme"
              hint="Uses the STEP timetable prompt (Morning/Afternoon Lesson 1–6, 9B-1 / 11A-1 subgroups, ECA & MC merging)."
              onClick={selectStepProgram}
            />
            <ChoiceCard
              selected={false}
              title="No — Another school / custom timetable"
              hint="Answer 4 quick questions (time format, groups, subjects, merging) before uploading."
              onClick={selectCustomProgram}
            />
          </div>
          <div className="nu-row" style={{justifyContent: 'flex-end'}}>
            <Button variant="ghost" onClick={handleClose}>Cancel</Button>
          </div>
        </div>
      )}

      {/* QUESTION 1 OF 4: Time format */}
      {step === 'q1' && (
        <div className="nu-stack" style={{gap: 12}}>
          <div className="edu-title" style={{fontSize: 15}}>How are times shown on your timetable?</div>
          <div className="nu-stack" style={{gap: 8}}>
            <ChoiceCard
              selected={timeChoice === 'hours'}
              title="Exact clock hours"
              hint="e.g. 08:30–09:15 (Hours mode active, Periods disabled)"
              onClick={() => chooseTimeOption('hours')}
            />
            <ChoiceCard
              selected={timeChoice === 'periods_break'}
              title="Periods with a break"
              hint="e.g. Lesson 1–6, 45 min each with a 5 min break"
              onClick={() => chooseTimeOption('periods_break')}
            />
            <ChoiceCard
              selected={timeChoice === 'periods_nobreak'}
              title="Periods with no break"
              hint="Back-to-back lessons (Break: Off / 0 min)"
              onClick={() => chooseTimeOption('periods_nobreak')}
            />
          </div>
          <Field label="Custom timing (optional)" optional>
            <Input
              value={customTiming}
              onChange={(e) => setCustomTiming(e.target.value)}
              placeholder="e.g. 40 min lessons, 10 min break, starts 08:30"
            />
          </Field>
          <div className="nu-row nu-row--between" style={{paddingTop: 4}}>
            <Button variant="ghost" onClick={() => setStep('program')}>← Back</Button>
            <Button onClick={() => setStep('q2')}>Next →</Button>
          </div>
        </div>
      )}

      {/* QUESTION 2 OF 4: Classes & subgroups */}
      {step === 'q2' && (
        <div className="nu-stack" style={{gap: 12}}>
          <div className="edu-title" style={{fontSize: 15}}>Are your classes split into Group 1 / Group 2?</div>
          <div className="nu-stack" style={{gap: 8}}>
            <ChoiceCard
              selected={groupMode === 'whole'}
              title="Whole classes"
              hint="No Group 1 / Group 2 split"
              onClick={() => setGroupMode('whole')}
            />
            <ChoiceCard
              selected={groupMode === 'split_labels'}
              title="Split groups marked in labels"
              hint="e.g. 11A-1, 9B-2, 8E (1-guruh)"
              onClick={() => setGroupMode('split_labels')}
            />
            <ChoiceCard
              selected={groupMode === 'all_one'}
              title={`All classes on this timetable are Group ${forcedGroup}`}
              hint="Assign every Regular class to one subgroup"
              onClick={() => setGroupMode('all_one')}
            />
          </div>
          {groupMode === 'all_one' && (
            <div className="nu-row" style={{gap: 8}}>
              <span className="edu-small">Which group?</span>
              {[1, 2].map((num) => (
                <Button
                  key={num}
                  size="sm"
                  variant={forcedGroup === num ? 'primary' : 'outline'}
                  onClick={() => setForcedGroup(num)}
                  style={{borderRadius: 999}}
                >
                  Group {num}
                </Button>
              ))}
            </div>
          )}
          <Field label="Custom group label format (optional)" optional>
            <Input
              value={customGroupNote}
              onChange={(e) => setCustomGroupNote(e.target.value)}
              placeholder="e.g. 11A G1 / G2 or Group A / B"
            />
          </Field>
          <div className="nu-row nu-row--between" style={{paddingTop: 4}}>
            <Button variant="ghost" onClick={() => setStep('q1')}>← Back</Button>
            <Button onClick={() => setStep('q3')}>Next →</Button>
          </div>
        </div>
      )}

      {/* QUESTION 3 OF 4: Subject(s) */}
      {step === 'q3' && (
        <div className="nu-stack" style={{gap: 12}}>
          <div className="edu-title" style={{fontSize: 15}}>What subject(s) appear on this timetable?</div>
          <div className="nu-stack" style={{gap: 8}}>
            <ChoiceCard
              selected={subjectChoice === 'english' && !customSubject.trim()}
              title="English only"
              hint="Apply English to all Regular classes automatically"
              onClick={() => { setSubjectChoice('english'); setCustomSubject(''); }}
            />
            <ChoiceCard
              selected={subjectChoice === 'multiple' && !customSubject.trim()}
              title="Multiple subjects"
              hint="Read each class's subject directly from its cell"
              onClick={() => { setSubjectChoice('multiple'); setCustomSubject(''); }}
            />
            <ChoiceCard
              selected={subjectChoice === 'math' && !customSubject.trim()}
              title="Mathematics only"
              hint="Apply Mathematics to all Regular classes automatically"
              onClick={() => { setSubjectChoice('math'); setCustomSubject(''); }}
            />
          </div>
          <Field label="Or type another subject (optional)" optional>
            <Input
              value={customSubject}
              onChange={(e) => setCustomSubject(e.target.value)}
              placeholder="e.g. Physics, ICT, History, Uzbek language"
            />
          </Field>
          <div className="nu-row nu-row--between" style={{paddingTop: 4}}>
            <Button variant="ghost" onClick={() => setStep('q2')}>← Back</Button>
            <Button onClick={() => setStep('q4')}>Next →</Button>
          </div>
        </div>
      )}

      {/* QUESTION 4 OF 4: Back-to-back periods & extra notes */}
      {step === 'q4' && (
        <div className="nu-stack" style={{gap: 12}}>
          <div className="edu-title" style={{fontSize: 15}}>How should consecutive back-to-back periods be handled?</div>
          <div className="nu-stack" style={{gap: 8}}>
            <ChoiceCard
              selected={mergeMode === 'all'}
              title="Merge into one continuous session"
              hint="Combine adjacent cells of the same class or activity"
              onClick={() => setMergeMode('all')}
            />
            <ChoiceCard
              selected={mergeMode === 'none'}
              title="Keep each period separate"
              hint="Do not merge back-to-back periods"
              onClick={() => setMergeMode('none')}
            />
            <ChoiceCard
              selected={mergeMode === 'activities'}
              title="Merge only clubs / ECA / electives"
              hint="Keep regular classes separate, merge ECA & Master classes"
              onClick={() => setMergeMode('activities')}
            />
          </div>
          <Field label="Optional extraction hint" optional>
            <Input
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="e.g. Room numbers are in brackets; ignore Duty cells"
            />
          </Field>
          <div className="nu-row nu-row--between" style={{paddingTop: 4}}>
            <Button variant="ghost" onClick={() => setStep('q3')}>← Back</Button>
            <Button onClick={() => setStep('upload')}>Continue to Upload →</Button>
          </div>
        </div>
      )}

      {/* FINAL STEP: Upload, Extract & Review */}
      {step === 'upload' && (
        <div className="nu-stack" style={{gap: 14}}>
          {/* Profile badge + Back to questions */}
          <div className="nu-row nu-row--between" style={{flexWrap: 'wrap', gap: 8}}>
            <div className="nu-row" style={{gap: 6, flexWrap: 'wrap'}}>
              <Badge tone="info">{profile === 'step' ? 'STEP Programme prompt' : 'Custom timetable prompt'}</Badge>
              <Badge>{timeMode === 'hours' ? 'Hours mode' : `Periods (${periodMinutes}m · Break ${Number(breakMinutes) === 0 ? 'Off' : breakMinutes + 'm'})`}</Badge>
              {profile === 'custom' && resolvedSingleSubject && <Badge>{resolvedSingleSubject}</Badge>}
            </div>
            <Button size="sm" variant="ghost" disabled={reading || saving} onClick={() => setStep(profile === 'step' ? 'program' : 'q1')}>
              ← Change answers
            </Button>
          </div>

          {/* Input source selector + Periods/Hours toggle */}
          <div className="nu-row nu-row--between" style={{flexWrap: 'wrap', gap: 10}}>
            <div className="nu-row" role="tablist" aria-label="Timetable input format" style={{gap: 6}}>
              <Button
                size="sm"
                role="tab"
                aria-selected={sourceTab === 'file'}
                variant={sourceTab === 'file' ? 'primary' : 'outline'}
                icon="upload"
                disabled={reading || saving}
                onClick={() => {
                  if (sourceTab === 'file') fileInputRef.current?.click();
                  else setSourceTab('file');
                }}
                style={{borderRadius: 999}}
              >
                PDF / Screenshot
              </Button>
              <Button
                size="sm"
                role="tab"
                aria-selected={sourceTab === 'text'}
                variant={sourceTab === 'text' ? 'primary' : 'outline'}
                disabled={reading || saving}
                onClick={() => setSourceTab('text')}
                style={{borderRadius: 999}}
              >
                Paste Text
              </Button>
            </div>

            <div className="nu-row" role="group" aria-label="Timetable time mode" style={{gap: 6}}>
              <span className="edu-small" style={{fontWeight: 600}}>Time format:</span>
              <Button
                size="sm"
                variant={timeMode === 'periods' ? 'primary' : 'outline'}
                aria-pressed={timeMode === 'periods'}
                disabled={reading || saving}
                onClick={() => setTimeMode('periods')}
                style={{borderRadius: 999}}
              >
                Periods
              </Button>
              <Button
                size="sm"
                variant={timeMode === 'hours' ? 'primary' : 'outline'}
                aria-pressed={timeMode === 'hours'}
                disabled={reading || saving}
                onClick={() => setTimeMode('hours')}
                style={{borderRadius: 999}}
              >
                Hours
              </Button>
            </div>
          </div>

          {/* Bell schedule controls when Periods mode is active */}
          {timeMode === 'periods' ? (
            <Card title="Periods schedule (Hours mode disabled)">
              <div className="nu-grid-4">
                <Field label="Morning start">
                  <Input type="time" value={dayStart} disabled={reading || saving} onChange={(e) => setDayStart(e.target.value)} />
                </Field>
                <Field label="2nd shift start">
                  <Input
                    type="time"
                    value={afternoonStart}
                    disabled={reading || saving}
                    onChange={(e) => {
                      setAfternoonCustomized(true);
                      setAfternoonStart(e.target.value);
                    }}
                  />
                </Field>
                <Field label="Period length (min)">
                  <Input
                    type="number"
                    min={15}
                    max={180}
                    value={periodMinutes}
                    disabled={reading || saving}
                    onChange={(e) => setPeriodMinutes(e.target.value)}
                  />
                </Field>
                <Field label="Break">
                  <Select
                    value={breakMinutes}
                    disabled={reading || saving}
                    onChange={(e) => setBreakMinutes(e.target.value)}
                    options={BREAK_OPTIONS}
                  />
                </Field>
              </div>
              <div className="edu-small" style={{marginTop: 8, lineHeight: 1.5}}>
                <strong>Morning:</strong> {bellPreview.morning}
                <br />
                <strong>Afternoon:</strong> {bellPreview.afternoon}
              </div>
            </Card>
          ) : (
            <Alert tone="info" title="Hours mode active (Periods mode disabled)">
              Exact 24-hour clock times will be read directly from your uploaded PDF, screenshot, or text.
            </Alert>
          )}

          {/* File upload / Text input area */}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf,image/png,image/jpeg,image/webp"
            disabled={reading || saving}
            onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = ''; }}
            style={{display: 'none'}}
          />

          {sourceTab === 'file' ? (
            !imageDataUrl ? (
              <div
                role="button"
                tabIndex={0}
                onClick={() => !reading && !saving && fileInputRef.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click(); } }}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); loadFile(e.dataTransfer?.files?.[0]); }}
                style={{
                  border: `2px dashed ${dragging ? 'var(--edu-color-primary, #0077ff)' : 'var(--edu-color-border-strong, #c9d6ea)'}`,
                  borderRadius: 14,
                  padding: '24px 20px',
                  textAlign: 'center',
                  cursor: reading || saving ? 'wait' : 'pointer',
                  background: dragging ? 'var(--edu-blue-tint, #f0f7ff)' : 'var(--edu-color-surface-sunken, #f7faff)',
                  display: 'grid',
                  gap: 6,
                  justifyItems: 'center',
                }}
              >
                <div className="edu-title" style={{fontSize: 15}}>
                  Drop a timetable PDF or screenshot here, paste with ⌘V / Ctrl+V, or click to browse
                </div>
                <div className="edu-small">
                  Supports PDF, PNG, JPEG, and WebP up to 8 MB · PDF pages render locally as PNG before extraction
                </div>
              </div>
            ) : (
              <Card
                title={fileName || 'Timetable preview'}
                action={
                  <div className="nu-row" style={{gap: 6}}>
                    {pdfDoc && pdfPageCount > 1 && (
                      <>
                        <Button size="sm" variant="outline" disabled={reading || pdfPage <= 1} onClick={() => changePdfPage(pdfPage - 1)}>← Prev</Button>
                        <span className="edu-small">Page {pdfPage} / {pdfPageCount}</span>
                        <Button size="sm" variant="outline" disabled={reading || pdfPage >= pdfPageCount} onClick={() => changePdfPage(pdfPage + 1)}>Next →</Button>
                      </>
                    )}
                    <Button size="sm" variant="outline" icon="upload" disabled={reading || saving} onClick={() => fileInputRef.current?.click()}>
                      Change file
                    </Button>
                  </div>
                }
              >
                <img
                  src={imageDataUrl}
                  alt="Uploaded timetable preview"
                  style={{width: '100%', maxHeight: 240, objectFit: 'contain', borderRadius: 10, background: '#fff'}}
                />
              </Card>
            )
          ) : (
            <Field label="Paste your timetable text">
              <Textarea
                value={textInput}
                disabled={reading || saving}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={'Example:\nMonday: Lesson 2 9B-1, Lesson 3 8E-1, Lesson 4 10B-1...\nor:\nMon 08:30-09:15 Grade 9D English Room 204'}
                style={{minHeight: 130}}
              />
            </Field>
          )}

          <div className="nu-row" style={{justifyContent: 'flex-end'}}>
            <Button icon="check" loading={reading} disabled={!canExtract || saving} onClick={handleExtract}>
              {drafts.length ? 'Re-extract' : 'Extract'}
            </Button>
          </div>

          {error && <Alert tone="danger" title="Timetable import">{error}</Alert>}
          {warnings.length > 0 && <Alert tone="warning" title="Extraction notes">{warnings.join(' · ')}</Alert>}

          {/* Editable Review */}
          {drafts.length > 0 && (
            <div className="nu-stack" style={{gap: 12}}>
              <Alert tone={saving ? 'info' : (validation.ok ? 'success' : 'warning')} title={saving ? 'Populating timetable' : 'Extracted schedule review'}>
                {saving
                  ? `Saving ${draftStats.selected} class(es) and ${draftStats.meetings} weekly sessions…`
                  : validation.ok
                    ? `${draftStats.selected} class(es) selected · ${draftStats.updates} existing schedule(s) to update · ${draftStats.creates} new class(es) to create · ${draftStats.meetings} weekly sessions.`
                    : validation.error}
              </Alert>

              <div className="nu-stack" style={{gap: 10, maxHeight: '42vh', overflowY: 'auto'}}>
                {drafts.map((d) => (
                  <Card
                    key={d.uid}
                    title={d.name || d.requestedId || 'Untitled class'}
                    action={
                      <div className="nu-row" style={{gap: 8}}>
                        <Badge tone={d.targetMode === 'update' ? 'info' : 'success'}>
                          {d.targetMode === 'update' ? `Updates ${d.matchedExistingName || d.targetClassId}` : 'New class'}
                        </Badge>
                        {d.subgroup && (
                          <Badge tone={d.subgroup === 1 ? 'success' : 'warning'}>Group {d.subgroup}</Badge>
                        )}
                        <label className="nu-row" style={{gap: 6, cursor: 'pointer'}}>
                          <input
                            type="checkbox"
                            checked={d.included}
                            disabled={saving}
                            onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, included: e.target.checked}))}
                          />
                          <span className="edu-small">Include</span>
                        </label>
                      </div>
                    }
                  >
                    <div className="nu-stack" style={{gap: 10, opacity: d.included ? 1 : 0.5}}>
                      <div className="nu-grid-4">
                        <Field label="Target">
                          <Select
                            value={d.targetMode === 'update' ? d.targetClassId : CREATE_NEW_TARGET}
                            disabled={saving || !d.included}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === CREATE_NEW_TARGET) {
                                updateDraft(d.uid, (cur) => ({...cur, targetMode: 'create', targetClassId: '', matchedExistingName: ''}));
                              } else {
                                const found = activeClasses.find((c) => c.id === val);
                                updateDraft(d.uid, (cur) => ({
                                  ...cur,
                                  targetMode: 'update',
                                  targetClassId: val,
                                  matchedExistingName: found?.name || val,
                                  name: found?.name || cur.name,
                                }));
                              }
                            }}
                            options={[
                              {value: CREATE_NEW_TARGET, label: 'Create new class'},
                              ...activeClasses.map((c) => ({value: c.id, label: `Update: ${c.name} · ${c.subject}`})),
                            ]}
                          />
                        </Field>
                        <Field label="Class name">
                          <Input
                            value={d.name}
                            disabled={saving || !d.included}
                            onChange={(e) => {
                              const nextName = e.target.value;
                              updateDraft(d.uid, (cur) => ({
                                ...cur,
                                name: nextName,
                                ...(cur.targetMode === 'create' ? {requestedId: ''} : {}),
                              }));
                            }}
                          />
                        </Field>
                        <Field label="Subject">
                          <Input
                            value={d.subject}
                            disabled={saving || !d.included}
                            onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, subject: e.target.value}))}
                          />
                        </Field>
                        <Field label="Type / Group">
                          <div className="nu-row" style={{gap: 6}}>
                            <Select
                              value={d.activityType || 'regular'}
                              disabled={saving || !d.included}
                              onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, activityType: e.target.value}))}
                              options={ACTIVITY_OPTIONS}
                              style={{flex: 1}}
                            />
                            <Select
                              value={d.subgroup ? String(d.subgroup) : ''}
                              disabled={saving || !d.included}
                              onChange={(e) => updateDraft(d.uid, (cur) => ({...cur, subgroup: e.target.value ? Number(e.target.value) : null}))}
                              options={SUBGROUP_OPTIONS}
                              style={{width: 110}}
                            />
                          </div>
                        </Field>
                      </div>

                      <div className="nu-stack" style={{gap: 6}}>
                        {(d.meetings || []).map((m, idx) => (
                          <div key={idx} className="nu-row" style={{gap: 6, flexWrap: 'wrap'}}>
                            <Select
                              value={String(m.weekday || 1)}
                              disabled={saving || !d.included}
                              onChange={(e) => updateDraft(d.uid, (cur) => ({
                                ...cur,
                                meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, weekday: Number(e.target.value)} : mt)),
                              }))}
                              options={WEEKDAY_OPTIONS}
                              style={{width: 90}}
                            />
                            <Input
                              type="time"
                              value={m.start || ''}
                              disabled={saving || !d.included}
                              onChange={(e) => updateDraft(d.uid, (cur) => ({
                                ...cur,
                                meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, start: e.target.value} : mt)),
                              }))}
                              style={{width: 120}}
                            />
                            <span className="edu-small">–</span>
                            <Input
                              type="time"
                              value={m.end || ''}
                              disabled={saving || !d.included}
                              onChange={(e) => updateDraft(d.uid, (cur) => ({
                                ...cur,
                                meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, end: e.target.value} : mt)),
                              }))}
                              style={{width: 120}}
                            />
                            <Input
                              value={m.room || ''}
                              disabled={saving || !d.included}
                              placeholder="Room"
                              onChange={(e) => updateDraft(d.uid, (cur) => ({
                                ...cur,
                                meetings: cur.meetings.map((mt, i) => (i === idx ? {...mt, room: e.target.value} : mt)),
                              }))}
                              style={{flex: 1, minWidth: 90}}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={saving || !d.included || d.meetings.length <= 1}
                              onClick={() => updateDraft(d.uid, (cur) => ({
                                ...cur,
                                meetings: cur.meetings.filter((_, i) => i !== idx),
                              }))}
                            >
                              ×
                            </Button>
                          </div>
                        ))}
                        <div>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={saving || !d.included || (d.meetings?.length || 0) >= 7}
                            onClick={() => updateDraft(d.uid, (cur) => ({
                              ...cur,
                              meetings: [...(cur.meetings || []), {weekday: 1, start: '08:00', end: '08:45', room: ''}],
                            }))}
                          >
                            + Add meeting
                          </Button>
                        </div>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          <div className="nu-row" style={{justifyContent: 'flex-end', gap: 8, paddingTop: 4}}>
            <Button variant="ghost" disabled={reading || saving} onClick={handleClose}>Cancel</Button>
            <Button icon="check" loading={saving} disabled={!validation.ok || reading || saving} onClick={handleSave}>
              {saving ? 'Saving…' : `Populate timetable (${draftStats.selected})`}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
