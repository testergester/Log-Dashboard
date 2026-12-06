// Markbook, Quarter Report, PEDTECH ФО Advisor, and Grading Settings UI.
// Works identically for Independent Teachers (RTDB), Managed Teachers (scoped School API), and Admins.
import {
  DEFAULT_GRADING_POLICY, DEFAULT_BELL_SCHEDULE, STANDARD_SKILLS, normalizePolicy, normalizeBellSchedule,
  assessmentResult, assessmentMax, quarterCalculation, quarterSummary,
  skillBreakdown, foAdvisor, boundaryProximity, isNumericScore,
} from './grading-rules.js';
import { RowSave } from './row-saves.js';
import { key as encodeKey } from './data-model.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (typeof n === 'number' && Number.isFinite(n)) ? Number(n.toFixed(2)).toString() : '—';

export function attachMarkbook({ getState, onRequest, onReload, onNotice, onOpenOtherClose }) {
  const page = document.querySelector('#markbook-page');
  const openBtn = document.querySelector('#open-markbook-button');
  if (!page || !openBtn) return { render() {}, isOpen: () => false, close() {} };

  let activeTab = 'marks'; // 'marks' | 'report' | 'settings'
  let selectedClassId = '';
  let selectedTerm = 1;
  let selectedAssessmentId = '';
  let pendingOnly = false;
  let searchQuery = '';
  let isOpenState = false;
  let feedback = { text: '', kind: '' }; // '' | 'saving' | 'saved' | 'error'
  let feedbackTimer = null;
  const rowSaves = new Map();

  function setFeedback(text, kind = 'saved', autoClearMs = 4000) {
    clearTimeout(feedbackTimer);
    feedback = { text, kind };
    const el = page.querySelector('#mb-feedback');
    if (el) {
      el.textContent = text;
      el.className = `mb-feedback${kind ? ' is-' + kind : ''}`;
      el.hidden = !text;
    }
    if (text && kind === 'saved' && autoClearMs > 0) {
      feedbackTimer = setTimeout(() => {
        feedback = { text: '', kind: '' };
        const cur = page.querySelector('#mb-feedback');
        if (cur) { cur.textContent = ''; cur.hidden = true; }
      }, autoClearMs);
    }
  }

  function effectivePolicy(state, classId) {
    const base = state.gradingSettings || DEFAULT_GRADING_POLICY;
    const override = classId ? base.classOverrides?.[encodeKey(classId)] : null;
    return normalizePolicy(override ? { ...base, ...override } : base);
  }

  function classStudentsFor(state, classId) {
    const activeIds = new Set(
      (state.enrollments || []).filter(e => e.classId === classId && e.active).map(e => e.studentId)
    );
    return (state.students || [])
      .filter(s => s.officialGroupId === classId || activeIds.has(s.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function classAssessments(state, classId, term) {
    return (state.assessments || [])
      .filter(a => a.classId === classId && Number(a.term) === Number(term) && a.active !== false)
      .sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.name.localeCompare(b.name));
  }

  function formativeFor(state, classId, term) {
    const year = state.gradingSettings?.academicYear || '2026-2027';
    const found = (state.termFormative || []).find(
      tf => tf.classId === classId && Number(tf.term) === Number(term) && (!tf.academicYear || tf.academicYear === year)
    );
    return { revision: found?.revision || 0, scores: found?.scores || {} };
  }

  function dailyStatsFor(state, classId, studentId) {
    const recs = (state.studentRecords || []).filter(r => r.classId === classId && r.studentId === studentId);
    const present = recs.filter(r => r.attendance === 'present').length;
    const late = recs.filter(r => r.attendance === 'late').length;
    const absent = recs.filter(r => r.attendance === 'absent').length;
    const attended = present + late;
    const expected = attended + absent;
    const positiveCount = recs.filter(r => (r.attendance === 'present' || r.attendance === 'late') && Number(r.participation) > 0).length;
    const negativeCount = recs.filter(r => (r.attendance === 'present' || r.attendance === 'late') && Number(r.participation) < 0).length;
    return {
      attendanceRate: expected ? (attended / expected) * 100 : null,
      positiveCount,
      negativeCount,
      expectedCount: expected,
    };
  }

  function syncSelection(state) {
    const classes = (state.classes || []).filter(c => c.active !== false);
    if (!selectedClassId || !classes.some(c => c.id === selectedClassId)) {
      selectedClassId = (state.selectedClassId && classes.some(c => c.id === state.selectedClassId))
        ? state.selectedClassId
        : (classes[0]?.id || '');
    }
    const policy = effectivePolicy(state, selectedClassId);
    if (selectedTerm < 1 || selectedTerm > policy.termsCount) {
      selectedTerm = state.gradingSettings?.currentTerm || 1;
    }
    const list = classAssessments(state, selectedClassId, selectedTerm);
    if (!selectedAssessmentId || !list.some(a => a.id === selectedAssessmentId)) {
      selectedAssessmentId = list[0]?.id || '';
    }
  }

  function canEditAssessmentDefs(state) {
    if (state.mode === 'school-teacher') {
      return state.gradingSettings?.allowTeacherAssessmentDefs !== false;
    }
    return true;
  }

  function render() {
    if (!isOpenState) return;
    const state = getState();
    syncSelection(state);
    const classes = (state.classes || []).filter(c => c.active !== false);
    const policy = effectivePolicy(state, selectedClassId);
    const isSchoolTeacher = state.mode === 'school-teacher';
    const closedTerm = isSchoolTeacher && Number(selectedTerm) !== Number(state.gradingSettings?.currentTerm ?? 1);
    const currentClass = classes.find(c => c.id === selectedClassId);

    const body = page.querySelector('#markbook-body');
    const year = state.gradingSettings?.academicYear || '2026-2027';

    const headerHtml = `
      <div class="mb-toolbar">
        <div class="mb-context-pickers">
          <label><span>Class</span>
            <select id="mb-class-select">
              ${classes.length ? classes.map(c => `<option value="${esc(c.id)}" ${c.id === selectedClassId ? 'selected' : ''}>${esc(c.name)} · ${esc(c.subject)}${c.assignedGroup ? ` (Group ${c.assignedGroup})` : ''}</option>`).join('') : '<option value="">No classes yet</option>'}
            </select>
          </label>
          <label><span>Term · ${esc(year)}</span>
            <select id="mb-term-select">
              ${Array.from({ length: policy.termsCount }, (_, i) => `<option value="${i + 1}" ${selectedTerm === i + 1 ? 'selected' : ''}>Term ${i + 1}${Number(state.gradingSettings?.currentTerm ?? 1) === i + 1 ? ' (Active)' : ''}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="mb-tabs" role="tablist">
          <button type="button" class="mb-tab-btn ${activeTab === 'marks' ? 'is-active' : ''}" data-mb-tab="marks">Markbook</button>
          <button type="button" class="mb-tab-btn ${activeTab === 'report' ? 'is-active' : ''}" data-mb-tab="report">Quarter Report</button>
          <button type="button" class="mb-tab-btn ${activeTab === 'settings' ? 'is-active' : ''}" data-mb-tab="settings">Grading Settings</button>
        </div>
      </div>
      <div id="mb-feedback" class="mb-feedback${feedback.kind ? ' is-' + feedback.kind : ''}" role="status" aria-live="polite" ${feedback.text ? '' : 'hidden'}>${esc(feedback.text)}</div>
      ${closedTerm ? '<p class="notice mb-notice">Viewing a non-active term (read-only for teachers). Only the School Admin can edit closed terms.</p>' : ''}
    `;

    let contentHtml = '';
    if (!currentClass && activeTab !== 'settings') {
      contentHtml = '<p class="mb-empty-text">Add or select an active class to open its Markbook and Quarter Report.</p>';
    } else if (activeTab === 'marks') {
      contentHtml = renderMarksTab(state, currentClass, policy, closedTerm);
    } else if (activeTab === 'report') {
      contentHtml = renderReportTab(state, currentClass, policy, closedTerm);
    } else {
      contentHtml = renderSettingsTab(state, currentClass, policy);
    }

    body.innerHTML = headerHtml + contentHtml;
    wireEvents(state, currentClass, policy, closedTerm);
  }

  function renderMarksTab(state, klass, policy, closedTerm) {
    const list = classAssessments(state, klass.id, selectedTerm);
    const active = list.find(a => a.id === selectedAssessmentId) || list[0] || null;
    const students = classStudentsFor(state, klass.id);
    const canDef = canEditAssessmentDefs(state) && !closedTerm;

    const sorSum = list.filter(a => a.type === 'СОР').reduce((s, a) => s + assessmentMax(a), 0);
    const sochSum = list.filter(a => a.type === 'СОЧ').reduce((s, a) => s + assessmentMax(a), 0);
    const sorPct = Math.min(100, Math.round((sorSum / Math.max(1, policy.sorTotalMax)) * 100));
    const sochPct = Math.min(100, Math.round((sochSum / Math.max(1, policy.sochTotalMax)) * 100));

    const railHtml = `
      <aside class="mb-studio-rail">
        <div class="mb-rail-card">
          <div class="mb-rail-head">
            <span class="eyebrow">TERM ${selectedTerm} STRUCTURE</span>
            <strong>${policy.mode === 'termbook' ? `${fmt(policy.totalMax)}-Point Scale` : 'Flexible Scale'}</strong>
          </div>
          ${policy.mode === 'termbook' ? `
            <div class="mb-gauge-list">
              <div class="mb-gauge">
                <div class="mb-gauge-row"><span>СОР (Unit Summative)</span><strong class="${sorSum === policy.sorTotalMax ? 'is-ok' : sorSum > policy.sorTotalMax ? 'is-over' : ''}">${fmt(sorSum)} / ${fmt(policy.sorTotalMax)}</strong></div>
                <div class="mb-gauge-track"><span class="mb-gauge-fill is-indigo" style="width:${sorPct}%"></span></div>
              </div>
              <div class="mb-gauge">
                <div class="mb-gauge-row"><span>СОЧ (Quarter Exam)</span><strong class="${sochSum === policy.sochTotalMax ? 'is-ok' : sochSum > policy.sochTotalMax ? 'is-over' : ''}">${fmt(sochSum)} / ${fmt(policy.sochTotalMax)}</strong></div>
                <div class="mb-gauge-track"><span class="mb-gauge-fill is-teal" style="width:${sochPct}%"></span></div>
              </div>
              <div class="mb-gauge">
                <div class="mb-gauge-row"><span>ФО (Formative)</span><strong>0 – ${fmt(policy.foMax)}</strong></div>
                <div class="mb-gauge-track"><span class="mb-gauge-fill is-amber" style="width:100%"></span></div>
              </div>
            </div>
          ` : '<p class="field-hint">Flexible mode active: assessments combine into a percentage out of 100.</p>'}
          <div class="mb-cutoffs-strip">
            <span class="mb-cutoff grade-5">5 <b>${policy.gradeCutoffs[5]}+</b></span>
            <span class="mb-cutoff grade-4">4 <b>${policy.gradeCutoffs[4]}–${policy.gradeCutoffs[5] - 1}</b></span>
            <span class="mb-cutoff grade-3">3 <b>${policy.gradeCutoffs[3]}–${policy.gradeCutoffs[4] - 1}</b></span>
            <span class="mb-cutoff grade-2">2 <b>&lt;${policy.gradeCutoffs[3]}</b></span>
          </div>
        </div>
        <div class="mb-rail-card mb-roster-pulse">
          <div class="mb-rail-head">
            <span class="eyebrow">DAILY PEDTECH PULSE</span>
            <strong>${students.length} student${students.length === 1 ? '' : 's'} in ${esc(klass.name)}</strong>
          </div>
          <div class="mb-pulse-list">
            ${students.length ? students.map(s => {
              const st = dailyStatsFor(state, klass.id, s.id);
              const adv = foAdvisor({ ...st, foMax: policy.foMax });
              return `<div class="mb-pulse-row">
                <span class="mb-pulse-name">${esc(s.name)}</span>
                <span class="mb-pulse-meta">${st.attendanceRate !== null ? `${Math.round(st.attendanceRate)}%` : '—'}</span>
                <span class="mb-pulse-fo" title="${esc(adv.summary)}">${adv.suggested !== null ? `~${adv.suggested}/${policy.foMax}` : 'No logs'}</span>
              </div>`;
            }).join('') : '<p class="field-hint">No students enrolled yet.</p>'}
          </div>
        </div>
      </aside>
    `;

    if (!active) {
      return `
        <div class="mb-studio-grid">
          <div class="mb-studio-main">
            <div class="mb-blueprint-hero">
              <div class="mb-blueprint-head">
                <div>
                  <span class="eyebrow">QUICK-START BLUEPRINTS</span>
                  <h2>Set up Term ${selectedTerm} for ${esc(klass.name)} · ${esc(klass.subject)}</h2>
                  <p>Pick a ready-made СОР or СОЧ template with skill-tagged parts — you can tweak any skill or maximum before saving.</p>
                </div>
              </div>
              ${canDef ? `
                <div class="mb-template-grid">
                  <button type="button" class="mb-template-card" data-mb-template="sor1">
                    <span class="mb-tpl-badge is-sor">СОР · 25 pts</span>
                    <strong>СОР 1 · Core Skills</strong>
                    <small>Reading (10) · Writing (8) · Speaking (7)</small>
                    <span class="mb-tpl-cta">Use template →</span>
                  </button>
                  <button type="button" class="mb-template-card" data-mb-template="sor2">
                    <span class="mb-tpl-badge is-sor">СОР · 25 pts</span>
                    <strong>СОР 2 · Language &amp; Listening</strong>
                    <small>Listening (10) · Grammar (8) · Vocabulary (7)</small>
                    <span class="mb-tpl-cta">Use template →</span>
                  </button>
                  <button type="button" class="mb-template-card" data-mb-template="soch">
                    <span class="mb-tpl-badge is-soch">СОЧ · ${fmt(policy.sochTotalMax)} pts</span>
                    <strong>СОЧ ${selectedTerm} · Quarter Exam</strong>
                    <small>Reading (12) · Writing (10) · Listening (10) · Speaking (8)</small>
                    <span class="mb-tpl-cta">Use template →</span>
                  </button>
                  <button type="button" class="mb-template-card is-custom" id="mb-quick-sor">
                    <span class="mb-tpl-badge">Custom</span>
                    <strong>Build from scratch</strong>
                    <small>Choose your own ${policy.partsMin}–${policy.partsMax} parts, skills, and maxima</small>
                    <span class="mb-tpl-cta">Open editor →</span>
                  </button>
                </div>
              ` : '<p class="field-hint">Only your School Admin can create assessment definitions.</p>'}
            </div>
          </div>
          ${railHtml}
        </div>
      `;
    }

    const tabsHtml = `
      <div class="mb-assessment-bar">
        ${list.map(a => `<button type="button" class="mb-assess-pill ${active?.id === a.id ? 'is-active' : ''}" data-mb-assess="${esc(a.id)}"><span>${esc(a.name)}</span><small>${esc(a.type)} · ${fmt(assessmentMax(a))}</small></button>`).join('')}
        ${canDef ? '<button type="button" class="button button-quiet mb-add-assess-btn" id="mb-new-assessment">＋ New assessment</button>' : ''}
      </div>
    `;

    const filtered = students.filter(s => {
      if (searchQuery && !s.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
      if (pendingOnly && assessmentResult(active, s.id).complete) return false;
      return true;
    });
    const completedResults = students.map(s => assessmentResult(active, s.id)).filter(r => r.complete);
    const avgPct = completedResults.length ? completedResults.reduce((s, r) => s + r.percentage, 0) / completedResults.length : null;
    const maxTotal = assessmentMax(active);

    const rowsHtml = filtered.map((s, idx) => {
      const marks = active.marks?.[s.id] || [];
      const res = assessmentResult(active, s.id);
      return `
        <tr data-mb-student="${esc(s.id)}">
          <td>${idx + 1}</td>
          <td><strong>${esc(s.name)}</strong><small class="mb-row-status" data-row-status="${esc(s.id)}"></small></td>
          ${active.parts.map((p, pi) => {
            const val = marks[pi];
            return `<td><input type="number" step="0.1" min="0" max="${p.max}" class="mb-score-input" data-part="${pi}" value="${typeof val === 'number' ? val : ''}" ${closedTerm ? 'disabled' : ''} aria-label="${esc(s.name)} ${esc(p.name)}"></td>`;
          }).join('')}
          <td><strong>${res.complete ? `${fmt(res.total)} / ${fmt(maxTotal)}` : 'Pending'}</strong></td>
          <td>${res.percentage !== null ? `${fmt(res.percentage)}%` : '—'}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="mb-studio-grid">
        <div class="mb-studio-main">
          ${tabsHtml}
          <div class="mb-controls">
            <input type="search" id="mb-search" placeholder="Search students…" value="${esc(searchQuery)}">
            <label class="checkbox-label"><input type="checkbox" id="mb-pending-only" ${pendingOnly ? 'checked' : ''}><span>Needs marks only</span></label>
            <span class="mb-meta">${completedResults.length}/${students.length} complete · Avg: ${avgPct !== null ? fmt(avgPct) + '%' : '—'}</span>
            <button type="button" class="button button-quiet" id="mb-export-assessment-pdf">↓ Export PDF</button>
            ${canDef ? '<button type="button" class="button button-quiet" id="mb-edit-assessment">Edit assessment</button>' : ''}
          </div>
          <div class="mb-table-wrap">
            <table class="mb-table">
              <thead>
                <tr>
                  <th>#</th><th>Student</th>
                  ${active.parts.map(p => `<th>${esc(p.name)}${p.skill ? `<small>${esc(p.skill)}</small>` : ''}<small>max ${fmt(p.max)}</small></th>`).join('')}
                  <th>Total</th><th>%</th>
                </tr>
              </thead>
              <tbody>${rowsHtml || '<tr><td colspan="10">No matching students.</td></tr>'}</tbody>
            </table>
          </div>
          <p class="field-hint">Press <kbd>Enter</kbd> / <kbd>↓</kbd> for next student, <kbd>Tab</kbd> for next part. Blank marks stay Pending (never 0). Rows auto-save when you leave them.</p>
        </div>
        ${railHtml}
      </div>
    `;
  }

  function renderReportTab(state, klass, policy, closedTerm) {
    const list = classAssessments(state, klass.id, selectedTerm);
    const students = classStudentsFor(state, klass.id);
    const { scores: foScores } = formativeFor(state, klass.id, selectedTerm);
    const results = students.map(s => ({
      student: s,
      calc: quarterCalculation({ assessments: list, formative: foScores, term: selectedTerm, studentId: s.id, policy }),
      advisor: foAdvisor({ ...dailyStatsFor(state, klass.id, s.id), foMax: policy.foMax }),
    }));
    const summary = quarterSummary(results.map(r => r.calc));
    const skills = skillBreakdown(list);

    const rowsHtml = results.map((item, idx) => {
      const s = item.student;
      const fo = foScores[s.id];
      const c = item.calc;
      const boundary = c.complete ? boundaryProximity(c.rounded, policy) : null;
      return `
        <tr>
          <td>${idx + 1}</td>
          <td>
            <strong>${esc(s.name)}</strong>
            ${boundary ? `<small class="mb-boundary">${esc(boundary.label)}</small>` : ''}
          </td>
          ${list.map(a => {
            const r = assessmentResult(a, s.id);
            return `<td>${r.complete ? `${fmt(r.total)}/${fmt(r.max)}` : '<span class="mb-pending">Pending</span>'}</td>`;
          }).join('')}
          ${policy.foMax > 0 ? `
            <td>
              <div class="mb-fo-cell">
                <input type="number" step="0.5" min="0" max="${policy.foMax}" class="mb-fo-input" data-fo-student="${esc(s.id)}" value="${typeof fo === 'number' ? fo : ''}" ${closedTerm ? 'disabled' : ''} aria-label="ФО for ${esc(s.name)}">
                ${item.advisor.suggested !== null ? `<button type="button" class="mb-fo-hint" data-apply-fo="${esc(s.id)}" data-fo-val="${item.advisor.suggested}" title="Apply suggested ФО from daily attendance & participation" ${closedTerm ? 'disabled' : ''}>${esc(item.advisor.summary)}</button>` : ''}
              </div>
            </td>
          ` : ''}
          <td>${c.complete ? `<strong>${c.rounded} / ${fmt(c.totalMax)}</strong>${c.raw !== c.rounded ? `<small>${fmt(c.raw)} ↓</small>` : ''}` : `<span class="mb-pending">Pending</span><small>${esc(c.reason)}</small>`}</td>
          <td><strong class="mb-grade grade-${c.complete ? c.grade : 'pending'}">${c.complete ? c.grade : '—'}</strong></td>
        </tr>
      `;
    }).join('');

    return `
      <div class="mb-summary-grid">
        <div class="mb-metric-card"><span>Assessed</span><strong>${summary.assessed} / ${students.length}</strong><small>${summary.pending} pending</small></div>
        <div class="mb-metric-card"><span>Quality (4–5)</span><strong>${summary.quality !== null ? fmt(summary.quality) + '%' : '—'}</strong><small>Grades 4 and 5</small></div>
        <div class="mb-metric-card"><span>Pass rate (3–5)</span><strong>${summary.pass !== null ? fmt(summary.pass) + '%' : '—'}</strong><small>Grades 3, 4, and 5</small></div>
        <div class="mb-metric-card"><span>Mean grade</span><strong>${summary.average !== null ? fmt(summary.average) + ' / 5' : '—'}</strong><small>5: ${summary.counts[5]} · 4: ${summary.counts[4]} · 3: ${summary.counts[3]} · 2: ${summary.counts[2]}</small></div>
      </div>
      ${skills.length ? `
        <div class="mb-skill-strip">
          <strong>Skill mastery (Term ${selectedTerm}):</strong>
          ${skills.map(sk => `<span class="mb-skill-chip ${sk.percentage < 60 ? 'is-low' : sk.percentage >= 85 ? 'is-high' : ''}">${esc(sk.skill)}: ${fmt(sk.percentage)}%</span>`).join('')}
          ${skills.some(sk => sk.percentage < 60) ? '<button type="button" class="button button-quiet" id="mb-seed-reteach">+ Add reteach note to Next Class</button>' : ''}
          <button type="button" class="button button-quiet" id="mb-export-report-pdf">↓ Export Quarter PDF</button>
        </div>
      ` : '<div class="mb-controls"><button type="button" class="button button-quiet" id="mb-export-report-pdf">↓ Export Quarter PDF</button></div>'}
      <div class="mb-table-wrap">
        <table class="mb-table">
          <thead>
            <tr>
              <th>#</th><th>Student</th>
              ${list.map(a => `<th>${esc(a.name)}<small>${esc(a.type)}/${fmt(assessmentMax(a))}</small></th>`).join('')}
              ${policy.foMax > 0 ? `<th>ФО / ${fmt(policy.foMax)}<small>PEDTECH advisor</small></th>` : ''}
              <th>Quarter</th><th>Grade</th>
            </tr>
          </thead>
          <tbody>${rowsHtml || '<tr><td colspan="10">No students in this class.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }

  function renderSettingsTab(state, klass, policy) {
    const gs = state.gradingSettings || DEFAULT_GRADING_POLICY;
    const readOnly = state.mode === 'school-teacher';
    return `
      <form id="mb-settings-form" class="class-form">
        <p class="field-hint">${readOnly ? 'Grading rules and terms are managed by your School Admin.' : 'Defaults match Termbook school rules (4 terms · ФО 10 + СОР 50 + СОЧ 40 = 100 → 86/66/30). Independent teachers and School Admins can customize these variables.'}</p>
        <div class="form-row">
          <div><label>Grading Mode<select name="mode" ${readOnly ? 'disabled' : ''}>
            <option value="termbook" ${gs.mode !== 'flexible' ? 'selected' : ''}>Official Quarter (ФО + СОР + СОЧ)</option>
            <option value="flexible" ${gs.mode === 'flexible' ? 'selected' : ''}>Flexible (Any assessments → %)</option>
          </select></label></div>
          <div><label>Academic Year<input name="academicYear" value="${esc(gs.academicYear || '2026-2027')}" ${readOnly ? 'disabled' : ''} required></label></div>
        </div>
        <div class="form-row">
          <div><label>Terms per Year<input name="termsCount" type="number" min="1" max="6" value="${gs.termsCount || 4}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Active Term<input name="currentTerm" type="number" min="1" max="6" value="${gs.currentTerm || 1}" ${readOnly ? 'disabled' : ''}></label></div>
        </div>
        <div class="form-row">
          <div><label>ФО Max<input name="foMax" type="number" min="0" max="100" value="${gs.foMax ?? 10}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>СОР Total Max<input name="sorTotalMax" type="number" min="1" max="200" value="${gs.sorTotalMax ?? 50}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>СОЧ Total Max<input name="sochTotalMax" type="number" min="1" max="200" value="${gs.sochTotalMax ?? 40}" ${readOnly ? 'disabled' : ''}></label></div>
        </div>
        <div class="form-row">
          <div><label>Grade 5 Cutoff<input name="c5" type="number" min="1" max="100" value="${gs.gradeCutoffs?.[5] ?? 86}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Grade 4 Cutoff<input name="c4" type="number" min="1" max="100" value="${gs.gradeCutoffs?.[4] ?? 66}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Grade 3 Cutoff<input name="c3" type="number" min="1" max="100" value="${gs.gradeCutoffs?.[3] ?? 30}" ${readOnly ? 'disabled' : ''}></label></div>
        </div>
        <div class="form-row">
          <div><label>School Name (for reports)<input name="schoolName" value="${esc(gs.schoolName || state.school?.name || '')}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Teacher Name (for reports)<input name="teacherName" value="${esc(gs.teacherName || state.member?.name || '')}" ${readOnly ? 'disabled' : ''}></label></div>
        </div>
        <h3 class="mb-settings-section-title">Bell Schedule &amp; Lessons</h3>
        <p class="field-hint">Used for your daily/weekly timetable grid and for converting lesson-based school timetable PDFs (e.g. Lesson 1–6) into exact clock times.</p>
        <div class="form-row">
          <div><label>Morning start<input name="dayStart" type="time" value="${esc(gs.dayStart || DEFAULT_BELL_SCHEDULE.dayStart)}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Lesson length (min)<input name="periodMinutes" type="number" min="15" max="180" value="${gs.periodMinutes ?? DEFAULT_BELL_SCHEDULE.periodMinutes}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Break length (min)<input name="breakMinutes" type="number" min="0" max="60" value="${gs.breakMinutes ?? DEFAULT_BELL_SCHEDULE.breakMinutes}" ${readOnly ? 'disabled' : ''}></label></div>
        </div>
        <div class="form-row">
          <div><label>Afternoon (2nd shift) start<input name="afternoonStart" type="time" value="${esc(gs.afternoonStart || DEFAULT_BELL_SCHEDULE.afternoonStart)}" ${readOnly ? 'disabled' : ''}></label></div>
          <div><label>Lessons per shift<input name="periodsPerShift" type="number" min="1" max="10" value="${gs.periodsPerShift ?? DEFAULT_BELL_SCHEDULE.periodsPerShift}" ${readOnly ? 'disabled' : ''}></label></div>
        </div>
        ${!readOnly ? `
          <div class="dialog-actions mb-form-actions">
            <span id="mb-settings-status" class="mb-inline-status${feedback.kind ? ' is-' + feedback.kind : ''}" role="status" aria-live="polite">${esc(feedback.text)}</span>
            <button type="submit" id="mb-settings-save-btn" class="button button-primary">Save grading settings</button>
          </div>
        ` : ''}
      </form>
    `;
  }

  function openAssessmentEditor(state, klass, existing = null, defaultType = 'СОР', preset = null) {
    const policy = effectivePolicy(state, klass.id);
    const ed = document.querySelector('#assessment-editor-dialog');
    if (!ed) return;
    const chosenType = existing?.type || preset?.type || defaultType;
    const parts = existing?.parts || preset?.parts || Array.from({ length: policy.partsMin }, (_, i) => ({
      id: `part_${i + 1}`,
      name: `Part ${i + 1}`,
      skill: STANDARD_SKILLS[i] || '',
      max: chosenType === 'СОЧ' ? (i === 0 ? 16 : 12) : (i === 0 ? 10 : 5),
    }));
    const form = ed.querySelector('#assessment-editor-form');
    ed.querySelector('#assessment-editor-title').textContent = existing ? `Edit ${existing.name}` : `New ${chosenType} assessment`;
    form.innerHTML = `
      <input type="hidden" name="id" value="${esc(existing?.id || '')}">
      <div class="form-row">
        <div><label>Name<input name="name" required maxlength="120" value="${esc(existing?.name || preset?.name || '')}" placeholder="e.g. ${chosenType} 1"></label></div>
        <div><label>Type<select name="type">
          <option value="СОР" ${chosenType === 'СОР' ? 'selected' : ''}>СОР</option>
          <option value="СОЧ" ${chosenType === 'СОЧ' ? 'selected' : ''}>СОЧ</option>
          ${policy.mode === 'flexible' ? `<option value="Quiz" ${existing?.type === 'Quiz' ? 'selected' : ''}>Quiz</option><option value="Exam" ${existing?.type === 'Exam' ? 'selected' : ''}>Exam</option><option value="Homework" ${existing?.type === 'Homework' ? 'selected' : ''}>Homework</option>` : ''}
        </select></label></div>
        <div><label>Date<input name="date" type="date" value="${esc(existing?.date || '')}"></label></div>
      </div>
      <div id="ae-parts-list">
        ${parts.map((p, i) => `
          <div class="form-row ae-part-row">
            <div><label>Part ${i + 1}<input name="partName" value="${esc(p.name)}" required maxlength="80"></label></div>
            <div><label>Skill<input name="partSkill" list="mb-skill-list" value="${esc(p.skill || '')}" maxlength="80" placeholder="e.g. Reading"></label></div>
            <div><label>Max<input name="partMax" type="number" step="0.5" min="0.5" max="200" value="${p.max}" required></label></div>
          </div>
        `).join('')}
      </div>
      <datalist id="mb-skill-list">${STANDARD_SKILLS.map(s => `<option value="${s}"></option>`).join('')}</datalist>
      <p id="ae-status" class="mb-inline-status" role="status" aria-live="polite" hidden></p>
      <div class="dialog-actions">
        <button type="button" class="button button-quiet" id="ae-add-part">+ Add part</button>
        <button type="button" class="button button-quiet" id="ae-cancel">Cancel</button>
        <button type="submit" id="ae-save-btn" class="button button-primary">Save assessment</button>
      </div>
    `;
    form.querySelector('#ae-cancel').onclick = () => ed.close();
    form.querySelector('#ae-add-part').onclick = () => {
      const list = form.querySelector('#ae-parts-list');
      if (list.children.length >= policy.partsMax) return;
      const idx = list.children.length;
      const row = document.createElement('div');
      row.className = 'form-row ae-part-row';
      row.innerHTML = `<div><label>Part ${idx + 1}<input name="partName" value="Part ${idx + 1}" required maxlength="80"></label></div><div><label>Skill<input name="partSkill" list="mb-skill-list" value="${STANDARD_SKILLS[idx] || ''}" maxlength="80"></label></div><div><label>Max<input name="partMax" type="number" step="0.5" min="0.5" max="200" value="5" required></label></div>`;
      list.append(row);
    };
    form.onsubmit = async e => {
      e.preventDefault();
      const saveBtn = form.querySelector('#ae-save-btn');
      const statusEl = form.querySelector('#ae-status');
      const fd = new FormData(form);
      const partRows = [...form.querySelectorAll('.ae-part-row')];
      const nextParts = partRows.map((row, idx) => ({
        id: existing?.parts?.[idx]?.id || `part_${idx + 1}`,
        name: row.querySelector('[name="partName"]').value.trim(),
        skill: row.querySelector('[name="partSkill"]').value.trim(),
        max: Number(row.querySelector('[name="partMax"]').value),
      }));
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      statusEl.hidden = false;
      statusEl.className = 'mb-inline-status is-saving';
      statusEl.textContent = 'Saving assessment…';
      try {
        const saved = await onRequest('saveAssessment', {
          assessment: {
            id: fd.get('id') || undefined,
            classId: klass.id,
            term: selectedTerm,
            academicYear: state.gradingSettings?.academicYear || '2026-2027',
            name: fd.get('name'),
            type: fd.get('type'),
            date: fd.get('date') || '',
            parts: nextParts,
          },
        });
        selectedAssessmentId = saved?.id || selectedAssessmentId;
        ed.close();
        await onReload();
        setFeedback('✓ Assessment saved.', 'saved');
        render();
        onNotice('Assessment saved.');
      } catch (err) {
        statusEl.className = 'mb-inline-status is-error';
        statusEl.textContent = err.message;
        onNotice(err.message, true);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save assessment';
      }
    };
    ed.showModal();
  }

  function wireEvents(state, klass, policy, closedTerm) {
    const body = page.querySelector('#markbook-body');
    body.querySelector('#mb-class-select')?.addEventListener('change', e => {
      selectedClassId = e.target.value;
      selectedAssessmentId = '';
      render();
    });
    body.querySelector('#mb-term-select')?.addEventListener('change', e => {
      selectedTerm = Number(e.target.value);
      selectedAssessmentId = '';
      render();
    });
    body.querySelectorAll('[data-mb-tab]').forEach(btn => btn.addEventListener('click', () => {
      activeTab = btn.dataset.mbTab;
      render();
    }));
    body.querySelectorAll('[data-mb-assess]').forEach(btn => btn.addEventListener('click', () => {
      selectedAssessmentId = btn.dataset.mbAssess;
      render();
    }));
    body.querySelector('#mb-search')?.addEventListener('input', e => {
      searchQuery = e.target.value;
      render();
    });
    body.querySelector('#mb-pending-only')?.addEventListener('change', e => {
      pendingOnly = e.target.checked;
      render();
    });
    body.querySelector('#mb-new-assessment')?.addEventListener('click', () => openAssessmentEditor(state, klass, null, 'СОР'));
    body.querySelector('#mb-quick-sor')?.addEventListener('click', () => openAssessmentEditor(state, klass, null, 'СОР'));
    body.querySelector('#mb-quick-soch')?.addEventListener('click', () => openAssessmentEditor(state, klass, null, 'СОЧ'));
    const presets = {
      sor1: {
        name: 'СОР 1', type: 'СОР',
        parts: [
          { id: 'part_1', name: 'Part 1', skill: 'Reading', max: 10 },
          { id: 'part_2', name: 'Part 2', skill: 'Writing', max: 8 },
          { id: 'part_3', name: 'Part 3', skill: 'Speaking', max: 7 },
        ],
      },
      sor2: {
        name: 'СОР 2', type: 'СОР',
        parts: [
          { id: 'part_1', name: 'Part 1', skill: 'Listening', max: 10 },
          { id: 'part_2', name: 'Part 2', skill: 'Grammar', max: 8 },
          { id: 'part_3', name: 'Part 3', skill: 'Vocabulary', max: 7 },
        ],
      },
      soch: {
        name: `СОЧ ${selectedTerm}`, type: 'СОЧ',
        parts: [
          { id: 'part_1', name: 'Part 1', skill: 'Reading', max: 12 },
          { id: 'part_2', name: 'Part 2', skill: 'Writing', max: 10 },
          { id: 'part_3', name: 'Part 3', skill: 'Listening', max: 10 },
          { id: 'part_4', name: 'Part 4', skill: 'Speaking', max: 8 },
        ],
      },
    };
    body.querySelectorAll('[data-mb-template]').forEach(btn => btn.addEventListener('click', () => {
      const preset = presets[btn.dataset.mbTemplate];
      if (preset) openAssessmentEditor(state, klass, null, preset.type, preset);
    }));
    body.querySelector('#mb-edit-assessment')?.addEventListener('click', () => {
      const active = classAssessments(state, klass.id, selectedTerm).find(a => a.id === selectedAssessmentId);
      if (active) openAssessmentEditor(state, klass, active);
    });

    // Export Assessment PDF (scoped to current user's roster/group)
    body.querySelector('#mb-export-assessment-pdf')?.addEventListener('click', async () => {
      const a = classAssessments(state, klass.id, selectedTerm).find(x => x.id === selectedAssessmentId);
      if (!a) return;
      try {
        onNotice('Generating A4 PDF…');
        const { loadBrowserPdfAssets, createTermbookPdf, downloadPdfBytes } = await import('./pdf-export.js');
        const assets = await loadBrowserPdfAssets();
        const gs = state.gradingSettings || {};
        const teacherName = state.member?.name || gs.teacherName || 'Teacher';
        const scopeLabel = klass.assignedGroup ? (klass.assignedGroup === 'both' ? 'Groups 1 & 2' : `Group ${klass.assignedGroup}`) : '';
        const bytes = await createTermbookPdf({
          report: false,
          className: klass.name,
          scopeLabel,
          term: selectedTerm,
          settings: { school: state.school?.name || gs.schoolName || 'School', subject: klass.subject, year: gs.academicYear || '2026-2027', teacher: teacherName },
          teachers: [teacherName],
          students: classStudentsFor(state, klass.id),
          assessments: [a],
        }, assets);
        downloadPdfBytes(bytes, `${klass.name}-${a.name}-T${selectedTerm}.pdf`.replace(/\s+/g, '_'));
        onNotice('Assessment PDF downloaded.');
      } catch (err) { onNotice(err.message, true); }
    });

    // Export Quarter Report PDF (scoped to current user's group; Admin uses Whole-Class Report for multi-teacher PDF)
    body.querySelector('#mb-export-report-pdf')?.addEventListener('click', async () => {
      if (!klass) return;
      try {
        onNotice('Generating Quarter Report PDF…');
        const { loadBrowserPdfAssets, createTermbookPdf, downloadPdfBytes } = await import('./pdf-export.js');
        const assets = await loadBrowserPdfAssets();
        const gs = state.gradingSettings || {};
        const list = classAssessments(state, klass.id, selectedTerm);
        const students = classStudentsFor(state, klass.id);
        const { scores: foScores } = formativeFor(state, klass.id, selectedTerm);
        const qResults = Object.fromEntries(students.map(s => [s.id, quarterCalculation({ assessments: list, formative: foScores, term: selectedTerm, studentId: s.id, policy })]));
        const teacherName = state.member?.name || gs.teacherName || 'Teacher';
        const scopeLabel = klass.assignedGroup ? (klass.assignedGroup === 'both' ? 'Groups 1 & 2' : `Group ${klass.assignedGroup}`) : '';
        const bytes = await createTermbookPdf({
          report: true,
          className: klass.name,
          scopeLabel,
          term: selectedTerm,
          settings: {
            school: state.school?.name || gs.schoolName || 'School',
            subject: klass.subject,
            year: gs.academicYear || '2026-2027',
            teacher: teacherName,
            foMax: policy.foMax,
            totalMax: policy.totalMax,
          },
          teachers: [teacherName],
          students,
          assessments: list,
          formative: foScores,
          quarterResults: qResults,
          summary: quarterSummary(Object.values(qResults)),
        }, assets);
        downloadPdfBytes(bytes, `${klass.name}-Term${selectedTerm}-Report.pdf`.replace(/\s+/g, '_'));
        onNotice('Quarter Report PDF downloaded.');
      } catch (err) { onNotice(err.message, true); }
    });

    // PEDTECH Reteach Loop: append weak skills (<60%) to Lesson Studio "Notes for next class"
    body.querySelector('#mb-seed-reteach')?.addEventListener('click', () => {
      const list = classAssessments(state, klass.id, selectedTerm);
      const weak = skillBreakdown(list).filter(sk => sk.percentage < 60);
      const box = document.querySelector('#lesson-nextClassNotes');
      if (!box || !weak.length) return;
      const line = `Reteach (Term ${selectedTerm}): ${weak.map(sk => `${sk.skill} (${fmt(sk.percentage)}%)`).join(', ')}`;
      box.value = box.value.trim() ? `${box.value.trim()}\n${line}` : line;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      onNotice('Added reteach reminder to Notes for next class.');
    });

    // Mark entry with RowSave + Enter/Down/Up keyboard navigation
    const active = klass && classAssessments(state, klass.id, selectedTerm).find(a => a.id === selectedAssessmentId);
    if (active && !closedTerm) {
      let currentRev = active.revision || 0;
      body.querySelectorAll('tr[data-mb-student]').forEach(tr => {
        const studentId = tr.dataset.mbStudent;
        const statusEl = tr.querySelector(`[data-row-status="${CSS.escape(studentId)}"]`);
        const inputs = [...tr.querySelectorAll('.mb-score-input')];
        const readRow = () => {
          let valid = true;
          const scores = inputs.map((inp, idx) => {
            const raw = inp.value.trim();
            if (raw === '') { inp.classList.remove('is-invalid'); return null; }
            const num = Number(raw);
            const ok = isNumericScore(num, Number(active.parts[idx].max));
            inp.classList.toggle('is-invalid', !ok);
            if (!ok) valid = false;
            return num;
          });
          return { scores, valid };
        };
        const rs = new RowSave({
          scores: active.marks?.[studentId] || [],
          revision: currentRev,
          notify: () => {
            if (!statusEl) return;
            statusEl.textContent = rs.task ? ' Saving…' : rs.error ? ` ${rs.error.message}` : rs.dirty ? ' Unsaved' : ' Saved';
          },
          save: async scores => {
            const res = await onRequest('saveAssessmentRow', {
              assessmentId: active.id,
              studentId,
              scores,
              expectedRevision: currentRev,
            });
            currentRev = res?.revision ?? (currentRev + 1);
            return { revision: currentRev };
          },
          confirmed: () => { onReload().then(render).catch(() => {}); },
        });
        rowSaves.set(studentId, rs);

        inputs.forEach((inp, pi) => {
          inp.addEventListener('input', () => {
            const { scores, valid } = readRow();
            rs.edit(scores, valid);
          });
          inp.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const allRows = [...body.querySelectorAll('tr[data-mb-student]')];
              const rowIdx = allRows.indexOf(tr);
              const nextTr = allRows[rowIdx + (e.key === 'ArrowUp' ? -1 : 1)];
              nextTr?.querySelectorAll('.mb-score-input')[pi]?.focus();
            }
          });
        });
        tr.addEventListener('focusout', e => {
          if (!tr.contains(e.relatedTarget) && rs.dirty && rs.valid) {
            rs.flush().catch(err => onNotice(err.message, true));
          }
        });
      });
    }

    // ФО formative entry & PEDTECH Advisor 1-click apply
    if (klass && !closedTerm) {
      const saveFo = async (studentId, val) => {
        setFeedback('Saving ФО mark…', 'saving');
        try {
          await onRequest('saveFormativeMark', {
            classId: klass.id,
            academicYear: state.gradingSettings?.academicYear || '2026-2027',
            term: selectedTerm,
            studentId,
            score: val === '' ? null : Number(val),
          });
          await onReload();
          setFeedback('✓ ФО mark saved.', 'saved');
          render();
          onNotice('ФО mark saved.');
        } catch (err) {
          setFeedback(err.message, 'error');
          onNotice(err.message, true);
        }
      };
      body.querySelectorAll('.mb-fo-input').forEach(inp => {
        inp.addEventListener('change', () => saveFo(inp.dataset.foStudent, inp.value.trim()));
      });
      body.querySelectorAll('[data-apply-fo]').forEach(btn => {
        btn.addEventListener('click', () => saveFo(btn.dataset.applyFo, btn.dataset.foVal));
      });
    }

    // Grading settings save with Saving… -> ✓ Saved visual feedback
    body.querySelector('#mb-settings-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const btn = form.querySelector('#mb-settings-save-btn');
      const inline = form.querySelector('#mb-settings-status');
      const fd = new FormData(form);
      if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      if (inline) { inline.textContent = 'Saving grading settings…'; inline.className = 'mb-inline-status is-saving'; }
      setFeedback('Saving grading settings…', 'saving');
      try {
        await onRequest('saveGradingSettings', {
          settings: {
            mode: fd.get('mode'),
            academicYear: fd.get('academicYear'),
            termsCount: Number(fd.get('termsCount')),
            currentTerm: Number(fd.get('currentTerm')),
            foMax: Number(fd.get('foMax')),
            sorTotalMax: Number(fd.get('sorTotalMax')),
            sochTotalMax: Number(fd.get('sochTotalMax')),
            gradeCutoffs: { 5: Number(fd.get('c5')), 4: Number(fd.get('c4')), 3: Number(fd.get('c3')) },
            schoolName: fd.get('schoolName'),
            teacherName: fd.get('teacherName'),
            ...normalizeBellSchedule({
              dayStart: fd.get('dayStart'),
              afternoonStart: fd.get('afternoonStart'),
              periodMinutes: Number(fd.get('periodMinutes')),
              breakMinutes: Number(fd.get('breakMinutes')),
              periodsPerShift: Number(fd.get('periodsPerShift')),
            }),
          },
        });
        await onReload();
        setFeedback('✓ Grading settings saved.', 'saved');
        render();
        onNotice('Grading settings saved.');
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = 'Save grading settings'; }
        if (inline) { inline.textContent = err.message; inline.className = 'mb-inline-status is-error'; }
        setFeedback(err.message, 'error');
        onNotice(err.message, true);
      }
    });
  }

  function openPage() {
    const state = getState();
    if (!state.token || !state.ready) return;
    onOpenOtherClose?.();
    isOpenState = true;
    selectedTerm = state.gradingSettings?.currentTerm || 1;
    selectedClassId = state.selectedClassId || '';
    const workspace = document.querySelector('#workspace');
    const heading = document.querySelector('.page-heading');
    if (workspace) workspace.hidden = true;
    if (heading) heading.hidden = true;
    page.hidden = false;
    openBtn.setAttribute('aria-current', 'page');
    openBtn.classList.add('is-active-page');
    if (location.hash !== '#markbook') history.replaceState(null, '', '#markbook');
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function closePage() {
    if (!isOpenState) return;
    isOpenState = false;
    page.hidden = true;
    const state = getState();
    const workspace = document.querySelector('#workspace');
    const heading = document.querySelector('.page-heading');
    if (workspace) workspace.hidden = !state.token || !state.ready;
    if (heading) heading.hidden = false;
    openBtn.removeAttribute('aria-current');
    openBtn.classList.remove('is-active-page');
    if (location.hash === '#markbook') history.replaceState(null, '', location.pathname + location.search);
  }

  openBtn.addEventListener('click', openPage);
  page.querySelector('#markbook-close')?.addEventListener('click', closePage);
  document.querySelector('#nav-teaching-week')?.addEventListener('click', e => {
    if (isOpenState) { e.preventDefault(); closePage(); }
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#markbook') openPage();
    else closePage();
  });

  return { render, open: openPage, close: closePage, isOpen: () => isOpenState };
}
