// Client-side Vector A4 PDF exporter for Assessments and Quarter Reports.
// Ported from Termbook's dist/pdf-export.js; loads vendored pdf-lib, fontkit, and LiberationSans locally.

const clean = value => String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/[\u2010-\u2015]/g, '-');
const fmtNum = value => Number(Number(value).toFixed(2)).toString();

let cachedAssetsPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(script);
  });
}

export async function loadBrowserPdfAssets() {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = (async () => {
      if (!globalThis.PDFLib) await loadScript('./vendor/pdf-lib.min.js');
      if (!globalThis.fontkit) await loadScript('./vendor/fontkit.umd.min.js');
      const [regResp, boldResp] = await Promise.all([
        fetch('./fonts/LiberationSans-Regular.ttf'),
        fetch('./fonts/LiberationSans-Bold.ttf'),
      ]);
      if (!regResp.ok || !boldResp.ok) throw new Error('Could not load PDF font assets.');
      return {
        library: globalThis.PDFLib,
        fontkit: globalThis.fontkit,
        regular: new Uint8Array(await regResp.arrayBuffer()),
        bold: new Uint8Array(await boldResp.arrayBuffer()),
      };
    })().catch(err => { cachedAssetsPromise = null; throw err; });
  }
  return cachedAssetsPromise;
}

/**
 * Generates an A4 portrait PDF byte array (Uint8Array) for either:
 * - data.report === true: Official Quarter Report (all term assessments, ФО, Quarter total, Grade 2-5, Quality/Pass/Mean, teacher signature lines)
 * - data.report === false: Single Assessment Record (parts, skills, individual marks, total, percentage, average, signature line)
 */
export async function createTermbookPdf(data, assets) {
  const { PDFDocument, rgb } = assets.library;
  const doc = await PDFDocument.create();
  doc.registerFontkit(assets.fontkit);
  const normal = await doc.embedFont(assets.regular, { subset: true });
  const bold = await doc.embedFont(assets.bold, { subset: true });

  const ink = rgb(0.12, 0.14, 0.17);
  const muted = rgb(0.36, 0.38, 0.4);
  const line = rgb(0.76, 0.78, 0.8);
  const grid = rgb(0.35, 0.35, 0.35);
  const width = 595.28, height = 841.89, margin = 36, usable = width - margin * 2;

  function wrap(value, font, size, available) {
    const lines = [];
    let current = '';
    for (const word of clean(value).split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= available) { current = candidate; continue; }
      if (current) { lines.push(current); current = ''; }
      for (const ch of word) {
        if (current && font.widthOfTextAtSize(current + ch, size) > available) { lines.push(current); current = ''; }
        current += ch;
      }
    }
    if (current || !lines.length) lines.push(current);
    return lines;
  }

  let page, y;
  const text = (val, x, top, size = 9, font = normal, color = ink) => {
    page.drawText(clean(val), { x, y: top - size, size, font, color });
  };
  const centre = (val, x, top, w, size = 9, font = normal) => {
    const lines = wrap(val, font, size, w - 8);
    lines.forEach((ln, i) => text(ln, x + (w - font.widthOfTextAtSize(ln, size)) / 2, top - i * (size + 3), size, font));
    return lines.length * (size + 3);
  };
  const box = (x, top, w, h) => page.drawRectangle({ x, y: top - h, width: w, height: h, borderWidth: 0.5, borderColor: grid });

  const maxOf = a => (a.parts || []).reduce((s, p) => s + Number(p.max || 0), 0);
  const scoreOf = (a, s) => {
    const marks = a.marks?.[s.id] || [];
    const complete = (a.parts || []).length > 0 && a.parts.every((p, i) => typeof marks[i] === 'number' && Number.isFinite(marks[i]) && marks[i] >= 0 && marks[i] <= Number(p.max));
    const max = maxOf(a);
    const total = (a.parts || []).reduce((sum, _, i) => sum + (typeof marks[i] === 'number' ? marks[i] : 0), 0);
    return { complete, total, max, percent: complete && max > 0 ? (total / max) * 100 : null };
  };

  const settings = data.settings || {};
  const teachersList = Array.isArray(data.teachers) && data.teachers.length
    ? data.teachers
    : [settings.teacher || 'Teacher'];
  const teacherLine = teachersList.join(', ');
  const students = data.students || [];
  const assessments = data.assessments || [];

  if (data.report) {
    const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
    const foMax = settings.foMax ?? 10;
    const totalMax = settings.totalMax ?? 100;
    const fmtDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.split('-').reverse().join('.') : 'Date not set';

    function reportPage(section = '') {
      const first = doc.getPageCount() === 0;
      page = doc.addPage([width, height]);
      y = height - margin;
      if (first) {
        const title = `Final report for the ${ordinals[(data.term || 1) - 1] || data.term} quarter`;
        box(margin, y, usable, 34);
        centre(title, margin, y - 10, usable, 15, bold);
        y -= 34;
        const details = [
          `Class ${data.className}${data.scopeLabel ? ` (${data.scopeLabel})` : ''} - ${settings.school || 'School'}`,
          `Academic year ${settings.year || '2026-2027'} - ${settings.subject || 'Subject'}`,
          `Responsible teacher(s): ${teacherLine}`,
        ];
        const h = details.length * 14 + 14;
        box(margin, y, usable, h);
        let top = y - 8;
        for (const d of details) { centre(d, margin, top, usable, 9.5, bold); top -= 14; }
        y -= h + 8;
      }
      if (section) { centre(section, margin, y - 4, usable, 8.5, normal); y -= 20; }
    }

    const blocks = assessments.length ? [] : [[]];
    for (let start = 0; start < assessments.length; start += 4) blocks.push(assessments.slice(start, start + 4));

    blocks.forEach((group, bi) => {
      const last = bi === blocks.length - 1;
      const extra = last ? 3 : 0;
      const numW = 28, nameW = 155;
      const colW = (usable - numW - nameW) / Math.max(1, group.length + extra);
      const cols = [numW, nameW, ...Array(group.length + extra).fill(colW)];

      function drawHeader(continued = false) {
        reportPage(continued ? 'Continued' : (blocks.length > 1 ? `Assessment block ${bi + 1} of ${blocks.length}` : ''));
        const h = 44;
        let x = margin;
        cols.forEach((w, i) => {
          box(x, y, w, h);
          if (i === 0) centre('№', x, y - 16, w, 9, bold);
          else if (i === 1) centre('Student name', x, y - 16, w, 9, bold);
          else if (i < 2 + group.length) {
            const a = group[i - 2];
            centre(`${a.name} / ${fmtNum(maxOf(a))}`, x, y - 6, w, 8, bold);
            centre(fmtDate(a.date), x, y - 28, w, 7, normal);
          } else {
            const lbl = [`ФО / ${fmtNum(foMax)}`, `Quarter / ${fmtNum(totalMax)}`, 'Grade / 5'][i - 2 - group.length];
            centre(lbl, x, y - 15, w, 8, bold);
          }
          x += w;
        });
        y -= h;
      }

      drawHeader();
      students.forEach((s, idx) => {
        const r = data.quarterResults?.[s.id];
        const vals = [String(idx + 1), s.name, ...group.map(a => { const v = scoreOf(a, s); return v.complete ? fmtNum(v.total) : 'Pending'; })];
        if (last) {
          const fo = data.formative?.[s.id];
          vals.push(typeof fo === 'number' ? fmtNum(fo) : 'Pending', r?.complete ? String(r.rounded) : 'Pending', r?.complete ? String(r.grade) : 'Pending');
        }
        const rowH = 22;
        if (y - rowH < 95) drawHeader(true);
        let x = margin;
        vals.forEach((v, i) => {
          box(x, y, cols[i], rowH);
          if (i === 1) text(wrap(v, bold, 8.5, cols[i] - 10)[0], x + 5, y - 6, 8.5, bold);
          else centre(v, x, y - 6, cols[i], 8.5, normal);
          x += cols[i];
        });
        y -= rowH;
      });
    });

    // Summary & signature lines
    if (y < 120) reportPage('Summary');
    y -= 12;
    const sum = data.summary || {};
    const summaryLine = `Assessed: ${sum.assessed ?? 0}/${students.length}   |   Quality (4–5): ${sum.quality != null ? fmtNum(sum.quality) + '%' : '—'}   |   Pass (3–5): ${sum.pass != null ? fmtNum(sum.pass) + '%' : '—'}   |   Mean grade: ${sum.average != null ? fmtNum(sum.average) + '/5' : '—'}`;
    text(summaryLine, margin, y, 9.5, bold);
    y -= 22;
    for (const tName of teachersList) {
      if (y < 65) reportPage('Signatures');
      text(`Teacher: ${tName}   ___________________________   Date: ____.____.20____`, margin, y, 9, normal, muted);
      y -= 18;
    }
  } else {
    // Single Assessment Record PDF
    const a = assessments[0];
    page = doc.addPage([width, height]);
    y = height - margin;
    text(settings.school || 'School', margin, y, 13, bold); y -= 20;
    text(`Assessment Record: ${a?.name || 'Assessment'} (${a?.type || ''})`, margin, y, 16, bold); y -= 22;
    text(`Class: ${data.className}${data.scopeLabel ? ` (${data.scopeLabel})` : ''}  |  Subject: ${settings.subject || ''}  |  Term: ${data.term || 1}`, margin, y, 9.5); y -= 15;
    text(`Teacher(s): ${teacherLine}  |  Date: ${a?.date || 'Not set'}`, margin, y, 9.5); y -= 20;

    const parts = a?.parts || [];
    const numW = 26, nameW = 160, partW = (usable - numW - nameW) / (parts.length + 2);
    const cols = [numW, nameW, ...Array(parts.length + 2).fill(partW)];
    const headers = ['№', 'Student', ...parts.map(p => `${p.name}${p.skill ? ` (${p.skill})` : ''} /${fmtNum(p.max)}`), `Total /${fmtNum(maxOf(a))}`, '%'];

    const drawRow = (vals, isHead = false) => {
      const h = isHead ? 30 : 22;
      if (y - h < 70) { page = doc.addPage([width, height]); y = height - margin; }
      let x = margin;
      if (isHead) page.drawRectangle({ x: margin, y: y - h, width: usable, height: h, color: rgb(0.94, 0.95, 0.96) });
      vals.forEach((v, i) => {
        page.drawRectangle({ x, y: y - h, width: cols[i], height: h, borderWidth: 0.4, borderColor: line });
        if (i === 1 && !isHead) text(wrap(v, bold, 8.5, cols[i] - 8)[0], x + 5, y - 6, 8.5, bold);
        else centre(v, x, y - 6, cols[i], isHead ? 7.8 : 8.5, isHead ? bold : normal);
        x += cols[i];
      });
      y -= h;
    };

    drawRow(headers, true);
    students.forEach((s, idx) => {
      const res = scoreOf(a, s);
      const marks = a.marks?.[s.id] || [];
      drawRow([
        String(idx + 1), s.name,
        ...parts.map((_, pi) => typeof marks[pi] === 'number' ? fmtNum(marks[pi]) : '—'),
        res.complete ? fmtNum(res.total) : 'Pending',
        res.percent != null ? `${fmtNum(res.percent)}%` : '—',
      ]);
    });
    y -= 20;
    text(`Teacher: ${teacherLine}   ___________________________   Date: ____.____.20____`, margin, y, 9, normal, muted);
  }

  // Page numbering footer
  const count = doc.getPageCount();
  for (let i = 0; i < count; i++) {
    const p = doc.getPage(i);
    p.drawText(`Page ${i + 1} of ${count}`, { x: width - margin - 55, y: 18, size: 8, font: normal, color: muted });
  }

  return doc.save();
}

/**
 * Generates a privacy-safe single-student A4 portrait Progress Report PDF for parents & students.
 * Includes only this student's attendance, participation, academic assessments/skills, and optional teacher notes.
 */
export async function createStudentProgressPdf(data, assets) {
  const { PDFDocument, rgb } = assets.library;
  const doc = await PDFDocument.create();
  doc.registerFontkit(assets.fontkit);
  const normal = await doc.embedFont(assets.regular, { subset: true });
  const bold = await doc.embedFont(assets.bold, { subset: true });

  const ink = rgb(0.12, 0.14, 0.17);
  const muted = rgb(0.38, 0.4, 0.44);
  const accent = rgb(0.0, 0.42, 0.9);
  const softFill = rgb(0.94, 0.96, 0.99);
  const border = rgb(0.76, 0.79, 0.84);
  const width = 595.28, height = 841.89, margin = 36, usable = width - margin * 2;

  function wrap(value, font, size, available) {
    const lines = [];
    let current = '';
    for (const word of clean(value).split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= available) { current = candidate; continue; }
      if (current) { lines.push(current); current = ''; }
      for (const ch of word) {
        if (current && font.widthOfTextAtSize(current + ch, size) > available) { lines.push(current); current = ''; }
        current += ch;
      }
    }
    if (current || !lines.length) lines.push(current);
    return lines;
  }

  let page = doc.addPage([width, height]);
  let y = height - margin;
  const ensureSpace = (needed) => {
    if (y - needed < 56) {
      page = doc.addPage([width, height]);
      y = height - margin;
    }
  };
  const drawText = (val, x, top, size = 9, font = normal, color = ink) => {
    page.drawText(clean(val), { x, y: top - size, size, font, color });
  };
  const sectionTitle = (title) => {
    ensureSpace(34);
    drawText(title, margin, y, 11.5, bold, accent);
    y -= 16;
    page.drawLine({ start: { x: margin, y: y + 2 }, end: { x: margin + usable, y: y + 2 }, thickness: 0.8, color: border });
    y -= 8;
  };

  const settings = data.settings || {};
  const student = data.student || {};
  const includeNotes = data.includeNotes !== false;
  const records = Array.isArray(data.records) ? data.records : (student.records || []);
  const assessments = Array.isArray(data.assessments) ? data.assessments : [];
  const skills = Array.isArray(data.skills) ? data.skills : (student.skills || []);
  const quarter = data.quarter || student.quarter || null;
  const periodLabel = data.startDate || data.endDate
    ? `${data.startDate || 'Start'} to ${data.endDate || 'Present'}`
    : 'All loaded dates';

  // Header Banner
  page.drawRectangle({ x: margin, y: y - 48, width: usable, height: 48, color: softFill, borderColor: border, borderWidth: 0.6 });
  drawText('Student Progress Report', margin + 12, y - 10, 15, bold, ink);
  drawText(`${settings.school || 'Teaching Desk'}  |  Academic Year ${settings.year || '2026-2027'}  |  Term ${data.term || 1}`, margin + 12, y - 30, 9, normal, muted);
  y -= 58;

  // Student Info Grid
  const infoLines = [
    [`Student: ${student.name || 'Student'}`, `Class / Group: ${data.className || '—'}`],
    [`Subject: ${data.subject || settings.subject || '—'}`, `Teacher: ${settings.teacher || 'Teacher'}`],
    [`Reporting Period: ${periodLabel}`, `Generated: ${data.generatedDate || new Date().toISOString().slice(0, 10)}`],
  ];
  for (const [left, right] of infoLines) {
    drawText(left, margin, y, 9.5, bold, ink);
    drawText(right, margin + usable / 2, y, 9.5, normal, ink);
    y -= 15;
  }
  y -= 8;

  // 1. Attendance & Participation Summary
  sectionTitle('1. Attendance & Participation Summary');
  const attendancePct = student.attendance != null ? `${Math.round(student.attendance)}%` : '—';
  const pointsStr = (student.points ?? 0) > 0 ? `+${student.points}` : String(student.points ?? 0);
  const kpis = [
    ['Attendance Rate', attendancePct],
    ['Attended / Expected', `${student.attended ?? 0} / ${student.expected ?? 0}`],
    ['Present / Late', `${student.present ?? 0} / ${student.late ?? 0}`],
    ['Absent / Excused', `${student.absent ?? 0} / ${student.excused ?? 0}`],
    ['Participation Points', pointsStr],
  ];
  const cardW = usable / kpis.length;
  kpis.forEach(([lbl, val], idx) => {
    const x = margin + idx * cardW;
    page.drawRectangle({ x, y: y - 38, width: cardW - 4, height: 38, color: softFill, borderColor: border, borderWidth: 0.5 });
    drawText(lbl, x + 6, y - 6, 7.5, normal, muted);
    drawText(val, x + 6, y - 20, 11, bold, ink);
  });
  y -= 50;

  // 2. Academic Performance (Termbook / Markbook)
  if (assessments.length || quarter || typeof data.formativeScore === 'number') {
    sectionTitle(`2. Academic Performance (Term ${data.term || 1})`);
    if (assessments.length) {
      const cols = [usable * 0.42, usable * 0.14, usable * 0.16, usable * 0.16, usable * 0.12];
      const drawAssRow = (vals, isHead = false) => {
        const rowH = 20;
        ensureSpace(rowH + 4);
        let x = margin;
        if (isHead) page.drawRectangle({ x: margin, y: y - rowH, width: usable, height: rowH, color: softFill });
        vals.forEach((v, i) => {
          page.drawRectangle({ x, y: y - rowH, width: cols[i], height: rowH, borderColor: border, borderWidth: 0.4 });
          const txt = wrap(v, isHead ? bold : normal, 8.2, cols[i] - 8)[0];
          drawText(txt, x + 4, y - 6, 8.2, isHead ? bold : normal, ink);
          x += cols[i];
        });
        y -= rowH;
      };
      drawAssRow(['Assessment', 'Type', 'Date', 'Score', '%'], true);
      for (const a of assessments) {
        const parts = a.parts || [];
        const max = parts.reduce((s, p) => s + Number(p.max || 0), 0);
        const marks = a.marks?.[student.id] || [];
        const complete = parts.length > 0 && parts.every((p, idx) => typeof marks[idx] === 'number' && Number.isFinite(marks[idx]));
        const total = parts.reduce((s, _, idx) => s + (typeof marks[idx] === 'number' ? marks[idx] : 0), 0);
        const pct = complete && max > 0 ? `${fmtNum((total / max) * 100)}%` : '—';
        drawAssRow([
          a.name || 'Assessment',
          a.type || '',
          a.date || '—',
          complete ? `${fmtNum(total)} / ${fmtNum(max)}` : 'Pending',
          pct,
        ]);
      }
      y -= 8;
    }

    const foMax = settings.foMax ?? 10;
    const totalMax = quarter?.totalMax || settings.totalMax || 100;
    const foText = typeof data.formativeScore === 'number' ? `${fmtNum(data.formativeScore)} / ${fmtNum(foMax)}` : 'Pending';
    const qText = quarter?.complete ? `${quarter.rounded} / ${fmtNum(totalMax)}  (Grade ${quarter.grade})` : 'In progress';
    ensureSpace(22);
    drawText(`Formative (ФО): ${foText}    |    Term Result: ${qText}`, margin, y, 9.5, bold, ink);
    y -= 18;

    if (skills.length) {
      ensureSpace(18 + skills.length * 14);
      drawText('Skill Breakdown:', margin, y, 9, bold, muted);
      y -= 14;
      for (const sk of skills) {
        ensureSpace(15);
        const pct = sk.percentage != null ? `${Math.round(sk.percentage)}%` : '—';
        drawText(`• ${sk.skill}: ${pct} (${sk.count || 0} marks)`, margin + 8, y, 8.5, normal, ink);
        y -= 13;
      }
      y -= 6;
    }
  }

  // 3. Dated Attendance & Observations
  sectionTitle(includeNotes ? '3. Lesson Attendance & Teacher Observations' : '3. Lesson Attendance History');
  if (records.length) {
    const cols = includeNotes
      ? [72, 66, 48, usable - 186]
      : [110, 120, usable - 230];
    const headers = includeNotes
      ? ['Date', 'Attendance', 'Points', 'Teacher Note']
      : ['Date', 'Attendance', 'Participation Points'];

    const drawRecRow = (vals, isHead = false) => {
      const noteLines = includeNotes && !isHead ? wrap(vals[3] || '—', normal, 8, cols[3] - 8).slice(0, 3) : [vals[vals.length - 1]];
      const rowH = isHead ? 20 : Math.max(19, noteLines.length * 11 + 8);
      ensureSpace(rowH + 4);
      let x = margin;
      if (isHead) page.drawRectangle({ x: margin, y: y - rowH, width: usable, height: rowH, color: softFill });
      vals.forEach((v, i) => {
        page.drawRectangle({ x, y: y - rowH, width: cols[i], height: rowH, borderColor: border, borderWidth: 0.4 });
        if (includeNotes && !isHead && i === 3) {
          noteLines.forEach((ln, li) => drawText(ln, x + 4, y - 5 - li * 11, 8, normal, ink));
        } else {
          drawText(wrap(v, isHead ? bold : normal, 8.2, cols[i] - 8)[0], x + 4, y - 6, 8.2, isHead ? bold : normal, ink);
        }
        x += cols[i];
      });
      y -= rowH;
    };

    drawRecRow(headers, true);
    for (const r of records.slice(0, 60)) {
      const pts = Number(r.participation || 0);
      const ptsLabel = pts > 0 ? `+${pts}` : String(pts);
      const dateLbl = r.sessionKey ? `${r.date} (#${r.sessionKey})` : (r.date || '');
      const rowVals = includeNotes
        ? [dateLbl, r.attendance || '', ptsLabel, r.note || '—']
        : [dateLbl, r.attendance || '', ptsLabel];
      drawRecRow(rowVals);
    }
  } else {
    drawText('No attendance records found in this reporting period.', margin, y, 9, normal, muted);
    y -= 18;
  }

  // Signatures
  ensureSpace(48);
  y -= 16;
  drawText(`Teacher: ${settings.teacher || 'Teacher'}   _______________________`, margin, y, 9, normal, muted);
  drawText('Parent / Guardian: _______________________', margin + usable / 2, y, 9, normal, muted);

  const count = doc.getPageCount();
  for (let i = 0; i < count; i++) {
    const p = doc.getPage(i);
    p.drawText(`Page ${i + 1} of ${count}`, { x: width - margin - 55, y: 18, size: 8, font: normal, color: muted });
  }
  return doc.save();
}

export function downloadPdfBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
