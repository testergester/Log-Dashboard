// Shared constants, PDF/image utilities, and draft validation for TimetableImportModal.

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
export const CREATE_NEW_TARGET = '__create__';

export const WEEKDAY_OPTIONS = [
  {value: '1', label: 'Mon'},
  {value: '2', label: 'Tue'},
  {value: '3', label: 'Wed'},
  {value: '4', label: 'Thu'},
  {value: '5', label: 'Fri'},
  {value: '6', label: 'Sat'},
  {value: '7', label: 'Sun'},
];

export const ACTIVITY_OPTIONS = [
  {value: 'regular', label: 'Regular class'},
  {value: 'eca', label: 'ECA'},
  {value: 'master_class', label: 'Master class'},
  {value: 'fakultativ', label: 'Fakultativ'},
];

export const SUBGROUP_OPTIONS = [
  {value: '', label: 'Whole class'},
  {value: '1', label: 'Group 1'},
  {value: '2', label: 'Group 2'},
];

export const BREAK_OPTIONS = [
  {value: '0', label: 'Off (no break)'},
  {value: '5', label: '5 min'},
  {value: '10', label: '10 min'},
  {value: '15', label: '15 min'},
  {value: '20', label: '20 min'},
  {value: '30', label: '30 min'},
];

let pdfjsPromise = null;
export async function loadPdfJs() {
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

export async function renderPdfPageToPng(pdfDoc, pageNum) {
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

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Validates extracted timetable drafts against existing active/archived classes.
 * Supports multiple non-overlapping meetings on the same weekday (up to 28 per class).
 */
export function validateDrafts(drafts, activeClasses, allClasses = activeClasses) {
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
    if (meetings.length > 28) return {ok: false, error: `${name}: at most 28 weekly meetings are allowed.`};
    for (const m of meetings) {
      const wd = Number(m.weekday);
      if (!Number.isInteger(wd) || wd < 1 || wd > 7) return {ok: false, error: `${name}: choose a valid weekday.`};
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
