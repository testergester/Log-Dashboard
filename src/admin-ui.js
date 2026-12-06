// School Admin (Headteacher) Dashboard UI for Option 1 (School-Managed Mode).
// Manages teacher accounts/credentials, classes, split groups, teacher timetables,
// grading rule variables, transfer approvals, and whole-class reports.
import * as schoolClient from './school-client.js';
import { SUBJECT_NAMES, quarterCalculation, quarterSummary } from './grading-rules.js';
import { buildAuditLogCsv, downloadCsv } from './csv-export.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function attachAdminDashboard({ getState, onReload, onNotice }) {
  const dialog = document.querySelector('#school-admin-dialog');
  const openBtn = document.querySelector('#school-admin-button');
  if (!dialog || !openBtn) return { render() {} };

  let activeTab = 'teachers'; // 'teachers' | 'classes' | 'settings' | 'transfers' | 'audit'
  let auditFilter = 'all';
  let loadedAuditEvents = null;
  let createdBanner = '';

  function render() {
    if (!dialog.open) return;
    const state = getState();
    const body = dialog.querySelector('#school-admin-body');
    if (state.mode !== 'school-admin') {
      body.innerHTML = '<p class="mb-empty-text">School Admin access required.</p>';
      return;
    }

    const school = state.school || {};
    const gs = state.gradingSettings || {};
    const teachers = state.teachers || [];
    const classes = state.classes || [];
    const assignments = state.assignments || [];
    const transfers = (state.transfers || []).filter(t => t.status === 'pending');

    const navHtml = `
      <div class="mb-toolbar">
        <div><strong>${esc(school.name || 'School')}</strong> <small>School #${esc(school.schoolNumber || '')} · ${esc(school.city || '')}</small></div>
        <div class="mb-tabs">
          <button type="button" class="button ${activeTab === 'teachers' ? 'button-primary' : 'button-quiet'}" data-adm-tab="teachers">Teachers (${teachers.length})</button>
          <button type="button" class="button ${activeTab === 'classes' ? 'button-primary' : 'button-quiet'}" data-adm-tab="classes">Classes & Timetables</button>
          <button type="button" class="button ${activeTab === 'settings' ? 'button-primary' : 'button-quiet'}" data-adm-tab="settings">Grading Rules</button>
          <button type="button" class="button ${activeTab === 'transfers' ? 'button-primary' : 'button-quiet'}" data-adm-tab="transfers">Transfers (${transfers.length}) & Reports</button>
          <button type="button" class="button ${activeTab === 'audit' ? 'button-primary' : 'button-quiet'}" data-adm-tab="audit">Audit Log</button>
        </div>
      </div>
      ${createdBanner ? `<div class="notice">${esc(createdBanner)}</div>` : ''}
    `;

    let html = '';
    if (activeTab === 'teachers') {
      html = `
        <form id="adm-create-teacher" class="class-form">
          <h3>Create Managed Teacher Account</h3>
          <div class="form-row">
            <div><label>Full name<input name="name" required maxlength="150" placeholder="e.g. Dilnoza Karimova"></label></div>
            <div><label>Username<input name="username" required maxlength="40" placeholder="e.g. d.karimova"></label></div>
          </div>
          <div class="form-row">
            <div><label>Subject<select name="subject">${SUBJECT_NAMES.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></label></div>
            <div><label>Initial password (min 8 chars)<input name="password" type="text" required minlength="8" maxlength="128" placeholder="Share once with teacher"></label></div>
          </div>
          <button type="submit" class="button button-primary">Create teacher account</button>
        </form>
        <h3>School Teachers</h3>
        <div class="mb-table-wrap">
          <table class="mb-table">
            <thead><tr><th>Name</th><th>Username</th><th>Subject</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${teachers.map(t => `
                <tr>
                  <td><strong>${esc(t.name)}</strong></td>
                  <td><code>${esc(t.username || '')}</code></td>
                  <td>${esc(t.subject || '')}</td>
                  <td>${esc(t.status)}${t.mustChangePassword ? ' · awaiting first login' : ''}</td>
                  <td>
                    <button type="button" class="button button-quiet" data-adm-toggle-teacher="${esc(t.uid)}" data-next-status="${t.status === 'active' ? 'suspended' : 'active'}">${t.status === 'active' ? 'Suspend' : 'Activate'}</button>
                    <button type="button" class="button button-quiet" data-adm-reset-pw="${esc(t.uid)}">Reset password</button>
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="5">No teachers created yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    } else if (activeTab === 'classes') {
      html = `
        <form id="adm-create-class" class="class-form">
          <h3>Add School Class</h3>
          <div class="form-row">
            <div><label>Class name<input name="name" required maxlength="120" placeholder="e.g. 5 D"></label></div>
            <div><label>Subject<select name="subject">${SUBJECT_NAMES.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></label></div>
            <div><label class="checkbox-label"><input type="checkbox" name="split"><span>Split into Group 1 & Group 2</span></label></div>
          </div>
          <button type="submit" class="button button-primary">Add class</button>
        </form>
        <form id="adm-assign-teacher" class="class-form">
          <h3>Assign Teacher, Group & Weekly Timetable</h3>
          <div class="form-row">
            <div><label>Teacher<select name="teacherUid" required>${teachers.filter(t => t.status === 'active').map(t => `<option value="${esc(t.uid)}">${esc(t.name)} (${esc(t.subject)})</option>`).join('')}</select></label></div>
            <div><label>Class<select name="classId" required>${classes.filter(c => c.active !== false).map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.subject)}</option>`).join('')}</select></label></div>
            <div><label>Teaching Group<select name="group">
              <option value="">Whole class</option>
              <option value="1">Group 1</option>
              <option value="2">Group 2</option>
              <option value="both">Groups 1 and 2</option>
            </select></label></div>
          </div>
          <div class="form-row">
            <div><label>Weekday<select name="weekday">${WEEKDAYS.map((d, i) => `<option value="${i + 1}">${d}</option>`).join('')}</select></label></div>
            <div><label>Starts<input name="start" type="time" value="08:00" required></label></div>
            <div><label>Ends<input name="end" type="time" value="08:45" required></label></div>
            <div><label>Room<input name="room" maxlength="120" placeholder="201"></label></div>
          </div>
          <button type="submit" class="button button-primary">Save assignment & timetable</button>
        </form>
        <h3>Active Assignments</h3>
        <div class="mb-table-wrap">
          <table class="mb-table">
            <thead><tr><th>Teacher</th><th>Class</th><th>Subject</th><th>Group</th><th>Schedule</th></tr></thead>
            <tbody>
              ${assignments.map(a => `
                <tr>
                  <td>${esc(a.teacherName)}</td>
                  <td>${esc(a.className)}</td>
                  <td>${esc(a.subject)}</td>
                  <td>${a.group === 'both' ? 'Groups 1 & 2' : a.group ? 'Group ' + a.group : 'Whole class'}</td>
                  <td>${Object.values(a.meetings || {}).map(m => `${WEEKDAYS[m.weekday - 1]?.slice(0, 3)} ${m.start}–${m.end}`).join(', ') || 'Unscheduled'}</td>
                </tr>
              `).join('') || '<tr><td colspan="5">No active assignments yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    } else if (activeTab === 'settings') {
      html = `
        <form id="adm-settings-form" class="class-form">
          <h3>School Grading Variables & Term Rules</h3>
          <div class="form-row">
            <div><label>Academic Year<input name="academicYear" value="${esc(gs.academicYear || '2026-2027')}" required></label></div>
            <div><label>Terms Count<input name="termsCount" type="number" min="1" max="6" value="${gs.termsCount || 4}"></label></div>
            <div><label>Active Term<input name="currentTerm" type="number" min="1" max="6" value="${gs.currentTerm || 1}"></label></div>
          </div>
          <div class="form-row">
            <div><label>ФО Max<input name="foMax" type="number" min="0" max="100" value="${gs.foMax ?? 10}"></label></div>
            <div><label>СОР Total Max<input name="sorTotalMax" type="number" min="1" max="200" value="${gs.sorTotalMax ?? 50}"></label></div>
            <div><label>СОЧ Total Max<input name="sochTotalMax" type="number" min="1" max="200" value="${gs.sochTotalMax ?? 40}"></label></div>
          </div>
          <div class="form-row">
            <div><label>Grade 5 Cutoff<input name="c5" type="number" value="${gs.gradeCutoffs?.[5] ?? 86}"></label></div>
            <div><label>Grade 4 Cutoff<input name="c4" type="number" value="${gs.gradeCutoffs?.[4] ?? 66}"></label></div>
            <div><label>Grade 3 Cutoff<input name="c3" type="number" value="${gs.gradeCutoffs?.[3] ?? 30}"></label></div>
          </div>
          <label class="checkbox-label">
            <input type="checkbox" name="allowTeacherAssessmentDefs" ${gs.allowTeacherAssessmentDefs !== false ? 'checked' : ''}>
            <span>Allow assigned teachers to create СОР / СОЧ sheets within these limits</span>
          </label>
          <button type="submit" class="button button-primary">Save school settings</button>
        </form>
      `;
    } else if (activeTab === 'audit') {
      const allAudit = Array.isArray(loadedAuditEvents) ? loadedAuditEvents : (state.auditEvents || []);
      const filteredAudit = auditFilter === 'all'
        ? allAudit
        : allAudit.filter(e => (e.entity || (String(e.action || '').startsWith('mark.') || String(e.action || '').startsWith('formative.') || String(e.action || '').startsWith('assessment.') ? 'grades' : String(e.action || '').startsWith('attendance.') ? 'attendance' : String(e.action || '').startsWith('student') || String(e.action || '').startsWith('transfer.') ? 'student' : 'structure')) === auditFilter);
      html = `
        <div class="mb-toolbar" style="margin-bottom:12px">
          <div class="mb-tabs">
            ${[['all','All'],['grades','Grades'],['attendance','Attendance'],['student','Students'],['structure','Structure']].map(([k,lbl]) =>
              `<button type="button" class="button ${auditFilter === k ? 'button-primary' : 'button-quiet'}" data-adm-audit-filter="${k}">${lbl}</button>`
            ).join('')}
          </div>
          <div>
            <button type="button" class="button button-quiet" id="adm-refresh-audit">Refresh</button>
            <button type="button" class="button button-primary" id="adm-export-audit-csv" ${filteredAudit.length ? '' : 'disabled'}>Export Audit CSV</button>
          </div>
        </div>
        <div class="mb-table-wrap">
          <table class="mb-table">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Summary / Target</th></tr></thead>
            <tbody>
              ${filteredAudit.map(e => `
                <tr>
                  <td>${e.createdAt ? esc(new Date(e.createdAt).toLocaleString()) : ''}</td>
                  <td><strong>${esc(e.actorName || e.actorUid || '')}</strong> <small>${esc(e.actorRole || '')}</small></td>
                  <td><code>${esc(e.action || '')}</code></td>
                  <td>${esc(e.summary || e.path || '')}</td>
                </tr>
              `).join('') || '<tr><td colspan="4">No audit events recorded for this filter.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    } else {
      html = `
        <h3>Pending Student Transfers</h3>
        ${transfers.length ? transfers.map(t => `
          <div class="mb-insight-card">
            <strong>${esc(t.studentName)}</strong> (${esc(t.fromClassId)} → ${esc(t.toClassId)})
            <p>${esc(t.reason)} · Requested by ${esc(t.requestedByName)}</p>
            <button type="button" class="button button-primary" data-adm-transfer="${esc(t.id)}" data-decision="approved">Approve</button>
            <button type="button" class="button button-quiet" data-adm-transfer="${esc(t.id)}" data-decision="rejected">Reject</button>
          </div>
        `).join('') : '<p class="field-hint">No pending transfer requests.</p>'}
        <h3>Whole-Class Quarter Report (All Responsible Teachers)</h3>
        <div class="form-row">
          <div><label>Class<select id="adm-report-class">${classes.map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.subject)}</option>`).join('')}</select></label></div>
          <div><label>Term<input id="adm-report-term" type="number" min="1" max="${gs.termsCount || 4}" value="${gs.currentTerm || 1}"></label></div>
          <div><button type="button" class="button button-primary" id="adm-load-report">Preview whole-class report</button></div>
        </div>
        <div id="adm-whole-report"></div>
      `;
    }

    body.innerHTML = navHtml + html;

    body.querySelectorAll('[data-adm-tab]').forEach(btn => btn.addEventListener('click', async () => {
      activeTab = btn.dataset.admTab;
      if (activeTab === 'audit' && loadedAuditEvents === null) {
        try {
          const res = await schoolClient.listAuditLog({ limit: 300 });
          loadedAuditEvents = res.auditEvents || [];
        } catch {
          loadedAuditEvents = state.auditEvents || [];
        }
      }
      render();
    }));

    body.querySelectorAll('[data-adm-audit-filter]').forEach(btn => btn.addEventListener('click', () => {
      auditFilter = btn.dataset.admAuditFilter;
      render();
    }));

    body.querySelector('#adm-refresh-audit')?.addEventListener('click', async () => {
      try {
        const res = await schoolClient.listAuditLog({ entity: auditFilter === 'all' ? '' : auditFilter, limit: 300 });
        loadedAuditEvents = res.auditEvents || [];
        render();
      } catch (err) { onNotice(err.message, true); }
    });

    body.querySelector('#adm-export-audit-csv')?.addEventListener('click', () => {
      const list = Array.isArray(loadedAuditEvents) ? loadedAuditEvents : (state.auditEvents || []);
      downloadCsv(buildAuditLogCsv(list), `school-audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
    });

    body.querySelector('#adm-create-teacher')?.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      try {
        const res = await schoolClient.createTeacher({
          name: fd.get('name'), username: fd.get('username'),
          subject: fd.get('subject'), password: fd.get('password'),
        });
        createdBanner = `Created ${res.teacher.name}. Share School #${res.credentials.schoolNumber}, username "${res.credentials.username}", and the initial password.`;
        await onReload();
        render();
      } catch (err) { onNotice(err.message, true); }
    });

    body.querySelectorAll('[data-adm-toggle-teacher]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        await schoolClient.updateTeacher({ teacherUid: btn.dataset.admToggleTeacher, status: btn.dataset.nextStatus });
        await onReload();
        render();
      } catch (err) { onNotice(err.message, true); }
    }));

    body.querySelectorAll('[data-adm-reset-pw]').forEach(btn => btn.addEventListener('click', async () => {
      const pw = prompt('Enter a new initial password (min 8 characters):');
      if (!pw) return;
      try {
        await schoolClient.resetTeacherPassword({ teacherUid: btn.dataset.admResetPw, password: pw });
        onNotice('Password reset. The teacher must change it on next sign-in.');
        await onReload();
        render();
      } catch (err) { onNotice(err.message, true); }
    }));

    body.querySelector('#adm-create-class')?.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      try {
        await schoolClient.saveSchoolClass({ name: fd.get('name'), subject: fd.get('subject'), split: fd.get('split') === 'on' });
        await onReload();
        render();
        onNotice('School class saved.');
      } catch (err) { onNotice(err.message, true); }
    });

    body.querySelector('#adm-assign-teacher')?.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      try {
        await schoolClient.assignTeacher({
          teacherUid: fd.get('teacherUid'),
          classId: fd.get('classId'),
          group: fd.get('group') || null,
          meetings: [{ weekday: Number(fd.get('weekday')), start: fd.get('start'), end: fd.get('end'), room: fd.get('room') }],
        });
        await onReload();
        render();
        onNotice('Teacher assigned with weekly schedule.');
      } catch (err) { onNotice(err.message, true); }
    });

    body.querySelector('#adm-settings-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      try {
        await schoolClient.saveSettings({
          academicYear: fd.get('academicYear'),
          termsCount: Number(fd.get('termsCount')),
          currentTerm: Number(fd.get('currentTerm')),
          foMax: Number(fd.get('foMax')),
          sorTotalMax: Number(fd.get('sorTotalMax')),
          sochTotalMax: Number(fd.get('sochTotalMax')),
          gradeCutoffs: { 5: Number(fd.get('c5')), 4: Number(fd.get('c4')), 3: Number(fd.get('c3')) },
          allowTeacherAssessmentDefs: fd.get('allowTeacherAssessmentDefs') === 'on',
        });
        await onReload();
        render();
        onNotice('School grading settings saved.');
      } catch (err) { onNotice(err.message, true); }
    });

    body.querySelectorAll('[data-adm-transfer]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        await schoolClient.decideTransfer({ transferId: btn.dataset.admTransfer, decision: btn.dataset.decision });
        await onReload();
        render();
        onNotice(`Transfer ${btn.dataset.decision}.`);
      } catch (err) { onNotice(err.message, true); }
    }));

    body.querySelector('#adm-load-report')?.addEventListener('click', async () => {
      const classId = body.querySelector('#adm-report-class')?.value;
      const term = Number(body.querySelector('#adm-report-term')?.value || 1);
      if (!classId) return;
      try {
        const rep = await schoolClient.wholeClassReport({ classId, term });
        const calcs = rep.students.map(s => ({
          student: s,
          calc: quarterCalculation({ assessments: rep.assessments, formative: rep.formative, term: rep.term, studentId: s.id, policy: rep.settings }),
        }));
        const sum = quarterSummary(calcs.map(c => c.calc));
        const teachersText = rep.responsibleTeachers.map(t => `${t.name}${t.group ? ` (Group ${t.group})` : ''}`).join(', ') || 'Unassigned';
        body.querySelector('#adm-whole-report').innerHTML = `
          <div class="mb-insight-card">
            <strong>${esc(rep.schoolClass.name)} · Term ${rep.term} (${esc(rep.academicYear)})</strong>
            <p>Responsible teacher(s): ${esc(teachersText)} · Quality: ${sum.quality !== null ? sum.quality.toFixed(1) + '%' : '—'} · Pass: ${sum.pass !== null ? sum.pass.toFixed(1) + '%' : '—'}</p>
            <button type="button" class="button button-primary" id="adm-export-whole-pdf">↓ Export Whole-Class PDF</button>
          </div>
          <table class="mb-table">
            <thead><tr><th>#</th><th>Student</th><th>ФО</th><th>Quarter</th><th>Grade</th></tr></thead>
            <tbody>${calcs.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.student.name)}</td><td>${rep.formative[c.student.id] ?? 'Pending'}</td><td>${c.calc.complete ? c.calc.rounded : 'Pending'}</td><td>${c.calc.complete ? c.calc.grade : '—'}</td></tr>`).join('')}</tbody>
          </table>
        `;
        body.querySelector('#adm-export-whole-pdf')?.addEventListener('click', async () => {
          try {
            onNotice('Generating Whole-Class PDF…');
            const { loadBrowserPdfAssets, createTermbookPdf, downloadPdfBytes } = await import('./pdf-export.js');
            const assets = await loadBrowserPdfAssets();
            const qResults = Object.fromEntries(calcs.map(c => [c.student.id, c.calc]));
            const teacherLabels = rep.responsibleTeachers.map(t => `${t.name}${t.group ? ` (Group ${t.group})` : ''}`);
            const bytes = await createTermbookPdf({
              report: true,
              className: rep.schoolClass.name,
              scopeLabel: 'Whole class',
              term: rep.term,
              settings: {
                school: rep.school?.name || 'School',
                subject: rep.schoolClass.subject,
                year: rep.academicYear,
                foMax: rep.settings?.foMax ?? 10,
                totalMax: rep.settings?.totalMax ?? 100,
              },
              teachers: teacherLabels.length ? teacherLabels : ['School Admin'],
              students: rep.students,
              assessments: rep.assessments,
              formative: rep.formative,
              quarterResults: qResults,
              summary: sum,
            }, assets);
            downloadPdfBytes(bytes, `${rep.schoolClass.name}-WholeClass-Term${rep.term}.pdf`.replace(/\s+/g, '_'));
            onNotice('Whole-class Quarter Report PDF downloaded.');
          } catch (e) { onNotice(e.message, true); }
        });
      } catch (err) { onNotice(err.message, true); }
    });
  }

  openBtn.addEventListener('click', () => {
    createdBanner = '';
    dialog.showModal();
    render();
  });
  dialog.querySelector('#school-admin-close')?.addEventListener('click', () => dialog.close());

  return { render };
}
