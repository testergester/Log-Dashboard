import {store, schoolClient, initializeAccess} from './app-access.js';
import {TeachingAnalysis} from './analysis-model.js';
import {attachArchives} from './archives.js';
import {installCrashLog, recordError, recordStep} from './crash-log.js';
import {buildAnalysisSummaryCsv, downloadCsv} from './csv-export.js';
"use strict";
installCrashLog({page: 'analysis', version: '2.0.0'});
(() => {
  const $ = s => document.querySelector(s);
  let token = '', accountEpoch=0;
  let data = null, summary = null, selectedStudent = "", busy = false;
  const selectedGroups = new Set();
  let showAllStudents = false, groupsInitialized = false;
  const initialStudentCount = 5;
  const quantity = (number, word) => number + " " + word + (number === 1 ? "" : "s");
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const percent = value => value === null ? "—" : Math.round(value) + "%";
  const signed = value => value > 0 ? "+" + value : String(value);
  const dateLabel = value => new Intl.DateTimeFormat("en", {timeZone:"UTC", month:"short",day:"numeric",year:"numeric"}).format(new Date(value + "T12:00:00Z"));
  const needsAttention = s => TeachingAnalysis.signal(s).flagged;
  const groupName = id => data.classes.find(g => g.id === id)?.name || data.logs.find(g => g.classId === id)?.className || id;
  function notice(message, error = false) { if(message)window.CrashLog?.step("notice",{level:error?"error":"info"}); $("#global-notice").textContent = message; $("#global-notice").hidden = !message; $("#global-notice").classList.toggle("error", error); }
  function accessError(message) { if(message)window.CrashLog?.step("access-notice",{level:"error"}); $("#access-error").textContent = message; $("#access-error").hidden = !message; }
  function access(){
    if(!token||!data)$('#student-detail').close();
    $('#access-panel').hidden=Boolean(token);$('#analysis-workspace').hidden=!token||!data;
    $('#refresh-analysis').hidden=!token;$('#sign-out-button').hidden=!token;
    $('#firebase-setup-hint').hidden=store.configured;
    $('#connection-state').textContent=token?(store.connected()?'Connected':'Offline'):store.configured?'Sign in required':'Setup required';
  }
  async function request(action,fields){return store.request(action,fields);}
  function handleError(error) {
    if (/session expired/i.test(error.message)) {
      token = ""; data = null; summary = null; selectedStudent = "";
       access(); notice(""); accessError("Your session expired. Please sign in again.");
    } else notice(error.message, true);
  }
  async function load() {
    const start=$('#analysis-start').value,end=$('#analysis-end').value;
    if(start&&end&&start>end){render();return;}
    if (busy) return;
    busy = true; $("#refresh-analysis").disabled = true; $("#refresh-analysis").textContent = "Refreshing…"; $("#analysis-workspace").setAttribute("aria-busy", "true"); notice("Loading your teaching records…");
    const requestedToken = token,requestedEpoch=accountEpoch;
    try {
      const user = store.currentUser();
      let wantsSchool = schoolClient.getPreferredMode() === 'school';
      if (!wantsSchool && user?.getIdTokenResult) {
        try {
          const tok = await user.getIdTokenResult();
          if (tok?.claims?.role === 'teacher' && tok?.claims?.schoolId) wantsSchool = true;
        } catch { /* fall back to independent */ }
      }
      const next = wantsSchool
        ? await schoolClient.snapshot()
        : await request("load", {token: requestedToken,range:($('#analysis-start').value||$('#analysis-end').value)?{start:$('#analysis-start').value||'0000-01-01',end:$('#analysis-end').value||'9999-12-31'}:undefined});
      if (token !== requestedToken || requestedEpoch!==accountEpoch) return;
      if (!Array.isArray(next.classes) || !Array.isArray(next.logs)) throw Error("The database returned unexpected data.");
      const keys = ["students","enrollments","studentRecords","checklists"];
      const studentReady = keys.every(key => Array.isArray(next[key]));
      if (!studentReady && keys.some(key => next[key] !== undefined)) throw Error("Student records could not be loaded.");
      data = {...next, studentReady};
      renderGroups(); access(); render();
      notice(studentReady ? "" : "Student records could not be loaded.", !studentReady);
    } catch(error) { window.CrashLog?.record(error); if (token === requestedToken && requestedEpoch===accountEpoch) handleError(error); }
    finally {
      busy = false; $("#refresh-analysis").disabled = false; $("#refresh-analysis").textContent = "↻ Refresh records"; $("#analysis-workspace").setAttribute("aria-busy", "false");
      if (token && (token !== requestedToken||requestedEpoch!==accountEpoch)) load();
    }
  }
  function renderGroups() {
    const activeClasses = (data.classes || []).filter(g => g.active !== false);
    const ids = [...new Set(activeClasses.map(g => g.id))];
    ids.sort((a,b) => groupName(a).localeCompare(groupName(b)));
    selectedGroups.forEach(id => {if (!ids.includes(id)) selectedGroups.delete(id);});
    if (!groupsInitialized && ids.length) selectedGroups.add(ids[0]);
    groupsInitialized = true;
    const options = $("#group-options"); options.replaceChildren();
    ids.forEach(id => {
      const label = document.createElement("label"), input = document.createElement("input"), span = document.createElement("span");
      input.type = "checkbox"; input.value = id; input.checked = selectedGroups.has(id);
      span.textContent = groupName(id) + (groupName(id) !== id ? " · " + id : "");
      input.addEventListener("change", () => {input.checked ? selectedGroups.add(id) : selectedGroups.delete(id); selectedStudent = ""; showAllStudents = false; render();});
      label.dataset.groupLabel = span.textContent.toLowerCase();
      label.append(input,span); options.append(label);
    });
    if (!ids.length) options.textContent = "No active groups yet. Add or restore a group in the teaching week.";
  }
  function metric(label, value, hint) { return `<div class="analysis-metric"><span>${label}</span><strong>${escape(value)}</strong><small>${escape(hint)}</small></div>`; }
  function empty(message) { return `<p class="analysis-empty">${escape(message)}</p>`; }
  function render() {
    if (!data) return;
    const start = $("#analysis-start").value, end = $("#analysis-end").value;
    const invalid = Boolean(start && end && start > end);
    $("#analysis-date-error").hidden = !invalid;
    $("#analysis-date-error").textContent = invalid ? "Choose a To date on or after the From date. Results still use the last valid date range." : "";
    $("#analysis-start").setAttribute("aria-invalid", String(invalid));
    $("#analysis-end").setAttribute("aria-invalid", String(invalid));
    if (invalid) return; // Keep the last valid results visible while correcting dates.
    $("#analysis-content").hidden = !selectedGroups.size;
    if (data.studentReady) notice("");
    summary = TeachingAnalysis.build(data, {groups:[...selectedGroups],start,end});
    $("#analysis-scope").textContent = quantity(summary.meetings, "saved checklist") + " · " + quantity(summary.logs.length, "lesson record");
    const recorded = summary.students.filter(s => s.count).length;
    $("#record-coverage").textContent = `${recorded} of ${summary.students.length} students have records in this selection. ` +
      (summary.meetings < 3 ? "Limited history — these results describe saved meetings, not a trend." : "Missing checklists are excluded from attendance.");
    $("#analysis-metrics").innerHTML = metric("Students", summary.students.length, recorded + " with saved records") + metric("Attendance rate", percent(summary.attendance), summary.attended + " attended / " + summary.expected + " expected · " + summary.late + " late · " + summary.excused + " excused") + metric("Participation points", summary.count ? signed(summary.points) : "—", quantity(summary.absent, "absence") + " · " + quantity(summary.positive, "positive mark")) + metric("Quarter quality", summary.quarterSummary?.quality != null ? percent(summary.quarterSummary.quality) : "—", summary.quarterSummary ? `Pass ${percent(summary.quarterSummary.pass)} · Mean ${summary.quarterSummary.average != null ? summary.quarterSummary.average.toFixed(2) : '—'}/5` : "Add СОР/СОЧ marks in Markbook");
    renderTrend(); renderInsights(); renderPedtech(); renderStudents(); renderDetail(false); renderNotes();
    if (!selectedGroups.size) notice("Choose at least one group to see its analysis.");
  }
  function renderPedtech() {
    const termEl = $("#pedtech-term-label");
    if (termEl) termEl.textContent = `Term ${summary.term || 1}`;
    const heat = $("#skill-heatmap");
    if (heat) {
      heat.innerHTML = summary.skills?.length
        ? `<div class="trend-list">${summary.skills.map(sk => `<div class="trend-row"><span>${escape(sk.skill)}</span><div class="trend-bar"><span class="${sk.percentage < 60 ? 'is-low' : sk.percentage >= 85 ? 'is-high' : ''}" style="width:${Math.min(100, Math.round(sk.percentage || 0))}%"></span></div><strong>${percent(sk.percentage)}</strong><small>${sk.count} marks</small></div>`).join("")}</div><p class="analysis-footnote">Aggregated across skill-tagged СОР and СОЧ assessment parts. Skills below 60% highlight reteach priorities.</p>`
        : empty("Add skill-tagged assessment parts in Markbook to see the class skill heatmap.");
    }
    const matrix = $("#pedtech-matrix");
    if (matrix) {
      const q = summary.quadrants || {};
      matrix.innerHTML = `<div class="pedtech-quadrants">
        <div class="pedtech-quad is-warn"><span>Attendance barrier</span><strong>${q.attendanceBarrier || 0}</strong><small>Low attendance + low/pending mastery</small></div>
        <div class="pedtech-quad is-danger"><span>Skill gap</span><strong>${q.skillGap || 0}</strong><small>Present, but struggling on assessments/skills</small></div>
        <div class="pedtech-quad is-info"><span>Boundary watch</span><strong>${q.boundaryWatch || 0}</strong><small>Within 4 pts of next grade cutoff</small></div>
        <div class="pedtech-quad is-good"><span>Quality (4–5)</span><strong>${q.quality || 0}</strong><small>Meeting or exceeding target mastery</small></div>
      </div>`;
    }
  }
  function renderTrend() {
    $("#attendance-trend").innerHTML = summary.days.length ? `<div class="trend-list">${summary.days.map(d => `<div class="trend-row"><span>${dateLabel(d.date)}</span><div class="trend-bar" role="img" aria-label="${d.present} present, ${d.late} late, ${d.absent} absent, ${d.excused} excused"><span style="width:${d.attendance || 0}%"></span></div><strong>${percent(d.attendance)}</strong><small>${d.attended} / ${d.expected}</small></div>`).join("")}</div><p class="analysis-footnote">Present and Late count as attended. Excused is excluded from the attendance rate.</p>` : empty("No saved attendance in this selection.");
  }
  function renderInsights() {
    const attention = summary.students.filter(needsAttention), unrecorded = summary.students.filter(s=>!s.count);
    const insights = [];
    if (!summary.count) insights.push(["No attendance records yet", "Save a checklist in the teaching week to see attendance and points here."]);
    else {
      insights.push([attention.length ? quantity(attention.length, "student") + " flagged for review" : "No review flags in saved records", "Attendance below 80% or negative points. These are prompts to review the history."]);
      insights.push([quantity(summary.absent, "recorded absence"), quantity(summary.positive, "positive participation mark") + " and " + quantity(summary.negative, "noise mark") + " in the selected period."]);
    }
    if (unrecorded.length) insights.push([quantity(unrecorded.length, "student") + " without records", "Attendance and points are unknown for these students."]);
    $("#group-insights").innerHTML = insights.map(([title,body])=>`<div class="analysis-insight"><strong>${escape(title)}</strong><p>${escape(body)}</p></div>`).join("") +
      (attention.length ? '<button class="button button-quiet" id="review-flagged">Review flagged students →</button>' : '');
    $("#review-flagged")?.addEventListener("click",()=>{$("#analysis-show").value="attention";showAllStudents=false;renderStudents();$("#student-roster").scrollIntoView({block:"start"});$("#analysis-show").focus({preventScroll:true});});
  }
  function studentGroups(student) {
    return [...new Set([...student.records.map(r=>r.classId), ...(data.enrollments || []).filter(e=>e.studentId===student.id && selectedGroups.has(e.classId)).map(e=>e.classId)])].map(groupName).join(", ");
  }
  function renderStudents() {
    if (!summary) return;
    const search = $("#analysis-search").value.trim().toLocaleLowerCase(), show = $("#analysis-show").value, sort = $("#analysis-sort").value;
    const students = summary.students.filter(s=>s.name.toLocaleLowerCase().includes(search) && (show !== "attention" || needsAttention(s)) && (show !== "notes" || s.notes) && (show !== "unrecorded" || !s.count));
    students.sort((a,b) => (sort !== "name" ? Number(!a.count) - Number(!b.count) : 0) || (sort === "absence" ? b.absent-a.absent : sort === "points" ? b.points-a.points : sort === "attendance" ? (a.attendance ?? 101)-(b.attendance ?? 101) : 0) || a.name.localeCompare(b.name));
    const visible = showAllStudents ? students : students.slice(0, initialStudentCount);
    $("#student-count").textContent = students.length === summary.students.length ? quantity(students.length, "student") : students.length + " of " + summary.students.length;
    $("#roster-page-status").textContent = `Showing ${visible.length} of ${students.length} students`;
    $("#more-students").hidden = students.length <= initialStudentCount;
    $("#more-students").innerHTML = (showAllStudents ? "Show less" : "More students") + `<svg aria-hidden="true" viewBox="0 0 20 20"><path d="${showAllStudents ? "m5 12 5-5 5 5" : "m5 7 5 5 5-5"}"/></svg>`;
    $("#more-students").setAttribute("aria-expanded", String(showAllStudents));
    $("#analysis-students").innerHTML = visible.length ? visible.map(s=>{
      const signal = TeachingAnalysis.signal(s);
      const qCell = s.quarter ? (s.quarter.complete ? `<strong>${s.quarter.rounded}/${s.quarter.totalMax || 100} · Grade ${s.quarter.grade}</strong>` : `<small>Pending</small>`) : '—';
      return `<tr class="${s.id === selectedStudent ? "is-selected" : ""}"><td class="student-cell"><button class="student-analysis-link" data-student="${escape(s.id)}" aria-haspopup="dialog" aria-controls="student-detail">${escape(s.name)} <span aria-hidden="true">→</span></button><small>${escape(studentGroups(s))}${s.archived ? ' · Archived history' : ''}</small></td><td data-label="Attendance">${percent(s.attendance)}<small>${s.count ? s.attended + " / " + s.expected + " expected · " + s.late + " late · " + s.excused + " excused" : "No saved records"}</small></td><td data-label="Absences">${s.count ? s.absent : '—'}</td><td data-label="Points"><span class="points-number ${s.points < 0 ? 'is-negative' : ''}">${s.count ? signed(s.points) : '—'}</span></td><td data-label="Quarter">${qCell}</td><td data-label="Notes">${s.count ? s.notes : '—'}</td><td class="signal-cell" data-label="PEDTECH signal"><span class="analysis-signal ${signal.flagged ? 'needs-attention' : ''}">${escape(signal.label)}</span>${s.count && s.count < 3 ? '<small>Limited history</small>' : ''}</td></tr>`;
    }).join("") : '<tr class="empty-row"><td colspan="7">' + empty(summary.students.length ? "No students match your filters. Try another name or choose All students." : "No students in this group and period.") + '</td></tr>';
    document.querySelectorAll("[data-student]").forEach(button=>button.addEventListener("click",()=>{selectedStudent=button.dataset.student;renderDetail(true);}));
  }
  function renderDetail(open) {
    const student = summary?.students.find(s=>s.id === selectedStudent), panel = $("#student-detail");
    if (!student) { panel.close(); return; }
    $("#student-detail-title").textContent = student.name;
    $("#student-detail-subtitle").textContent = studentGroups(student) + " · " + quantity(student.count, "saved record") + (student.archived ? " · Archived history" : "");
    const signal = TeachingAnalysis.signal(student);
    const insight = !student.count ? "No saved records in this period. Attendance and points are unknown."
      : signal.label + ". " + quantity(student.absent, "absence") + " in " + quantity(student.expected, "recorded meeting") + ". " +
        quantity(student.positive, "positive participation mark") + " and " + quantity(student.negative, "noise mark") + ". " +
        (student.count < 3 ? "Limited history: a pattern cannot be established from these records." : "Review the dated notes for context.");
    const skillsHtml = student.skills?.length
      ? `<h3 class="timeline-title">Skill mastery (Term ${summary.term || 1})</h3><div class="trend-list">${student.skills.map(sk => `<div class="trend-row"><span>${escape(sk.skill)}</span><div class="trend-bar"><span class="${sk.percentage < 60 ? 'is-low' : sk.percentage >= 85 ? 'is-high' : ''}" style="width:${Math.min(100, Math.round(sk.percentage || 0))}%"></span></div><strong>${percent(sk.percentage)}</strong><small>${sk.earned}/${sk.max}</small></div>`).join("")}</div>`
      : '';
    $("#student-detail-body").innerHTML = `<div class="individual-insight"><strong>From saved records</strong><p>${escape(insight)}</p><div style="margin-top:8px"><button type="button" class="button button-primary" id="student-parent-pdf-btn">Download Parent / Student Report (PDF)</button></div></div><div class="student-mini-metrics">${metric("Attendance",percent(student.attendance),quantity(student.absent,"absence"))}${metric("Points",student.count ? signed(student.points) : '—',student.positive + " positive · " + student.negative + " noise marks")}${metric("Quarter",student.quarter?.complete ? `Grade ${student.quarter.grade}` : '—',student.quarter?.complete ? `${student.quarter.rounded}/${student.quarter.totalMax || 100}` : (student.quarter?.reason || 'No term marks'))}</div>${skillsHtml}<h3 class="timeline-title">Meeting history</h3>` + (student.records.length ? `<div class="student-timeline">${student.records.map(r=>`<article><div><strong>${dateLabel(r.date)}</strong><span>${escape(groupName(r.classId))} · <span class="attendance-status is-${escape(r.attendance)}">${escape(r.attendance)}</span> · ${signed(TeachingAnalysis.score(r))} points</span></div><p>${escape(r.note || "No student note for this meeting.")}</p></article>`).join("")}</div>` : empty("No saved student records in this period."));
    $("#student-parent-pdf-btn")?.addEventListener("click", async () => {
      try {
        const {createStudentProgressPdf, downloadPdfBytes, loadBrowserPdfAssets} = await import('./pdf-export.js');
        const assets = await loadBrowserPdfAssets();
        const cls = (data.classes || []).find(c => c.id === student.primaryClassId) || null;
        const gs = data.gradingSettings || {};
        const term = Number(summary.term || gs.currentTerm || 1);
        const classAssessments = (data.assessments || []).filter(a => a.classId === student.primaryClassId && Number(a.term) === term && a.active !== false);
        const tf = (data.termFormative || []).find(x => x.classId === student.primaryClassId && Number(x.term) === term);
        const bytes = await createStudentProgressPdf({
          student,
          className: cls?.name || student.primaryClassId || 'Class',
          subject: cls?.subject || '',
          term,
          startDate: $("#analysis-start")?.value || '',
          endDate: $("#analysis-end")?.value || '',
          includeNotes: true,
          records: student.records || [],
          assessments: classAssessments,
          formativeScore: tf?.scores?.[student.id],
          quarter: student.quarter,
          skills: student.skills || [],
          settings: {school: gs.schoolName || 'Teaching Desk', year: gs.academicYear || '2026-2027', teacher: gs.teacherName || 'Teacher', foMax: gs.foMax ?? 10, totalMax: 100},
        }, assets);
        downloadPdfBytes(bytes, `Progress-Report-${String(student.name).replace(/[^A-Za-z0-9_-]+/g, '_')}-Term${term}.pdf`);
        recordStep('export', {target: 'analysis-student-pdf'});
      } catch (err) {
        recordError(err, {kind: 'handled', action: 'exportStudentPdf'});
        notice(err?.message || 'Could not generate PDF report.', true);
      }
    });
    if (open && !panel.open) {panel.showModal();$("#close-student-detail").focus({preventScroll:true});}
  }
  function noteText(note) {
    if (!String(note || "").startsWith('<div data-lesson-notes-html="1">')) return String(note || "");
    // Parse only recognized legacy rich notes and insert plain text, never stored HTML.
    const parsed = new DOMParser().parseFromString(note,"text/html");
    parsed.querySelectorAll("script,style,iframe,object").forEach(n=>n.remove());
    parsed.querySelectorAll("br").forEach(n=>n.replaceWith("\n"));
    parsed.querySelectorAll("li,p,div").forEach(n=>n.append("\n"));
    return parsed.body.textContent.trim();
  }
  function renderNotes() {
    $("#lesson-notes-count").textContent = quantity(summary.logs.length, "record");
    $("#analysis-lesson-notes").innerHTML = summary.logs.length ? summary.logs.map(log=>`<article class="analysis-lesson-note"><div><strong>${escape(groupName(log.classId))}</strong><span>${dateLabel(log.date)} · ${escape(log.lessonType || 'Lesson')} · ${escape(log.lessonStatus || 'Done')}${log.rating ? ' · Lesson rating ' + escape(log.rating) + '/5' : ''}</span></div>${log.unit ? `<p><strong>Unit:</strong> ${escape(log.unit)}</p>` : ""}${log.lessonTitle ? `<p><strong>Lesson title:</strong> ${escape(log.lessonTitle)}</p>` : ""}<p><strong>Logs:</strong> ${escape(noteText(log.notes) || "No logs added.")}</p>${log.nextClassNotes ? `<p><strong>Next class:</strong> ${escape(log.nextClassNotes)}</p>` : ""}</article>`).join("") : empty("No saved lesson notes in this selection.");
  }
  $("#refresh-analysis").addEventListener("click",load);
  $("#export-analysis-csv")?.addEventListener("click", () => {
    if (!summary || !data) return;
    const classById = new Map((data.classes || []).map(c => [c.id, c]));
    const rows = summary.students.map(s => ({...s, sig: TeachingAnalysis.signal(s)}));
    const csv = buildAnalysisSummaryCsv({students: rows, classById, term: summary.term || 1});
    downloadCsv(csv, `analysis-summary-${$("#analysis-start")?.value || 'all'}_to_${$("#analysis-end")?.value || 'all'}.csv`);
    recordStep('export', {target: 'classic-analysis-csv'});
  });
  ["#analysis-start","#analysis-end"].forEach(s=>$(s).addEventListener("change",()=>{showAllStudents=false;load();}));
  $("#all-dates").addEventListener("click",()=>{$("#analysis-start").value="";$("#analysis-end").value="";showAllStudents=false;load();});
  $("#analysis-search").addEventListener("input",()=>{showAllStudents=false;renderStudents();});
  ["#analysis-show","#analysis-sort"].forEach(s=>$(s).addEventListener("change",()=>{showAllStudents=false;renderStudents();}));
  $("#close-student-detail").addEventListener("click",()=>$("#student-detail").close());
  $("#student-detail").addEventListener("close",()=>{selectedStudent="";});
  $("#more-students").addEventListener("click",()=>{
    showAllStudents=!showAllStudents;
    renderStudents();
    if (!showAllStudents) $("#student-roster").scrollIntoView({block:"start"});
  });
  let backdropPointerDown = false;
  const outsideStudentPanel = event => {
    const panel = $("#student-detail"), bounds = panel.getBoundingClientRect();
    return event.target === panel && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom);
  };
  $("#student-detail").addEventListener("pointerdown",event=>{backdropPointerDown=outsideStudentPanel(event);});
  $("#student-detail").addEventListener("click",event=>{
    if(backdropPointerDown && outsideStudentPanel(event)) $("#student-detail").close();
    backdropPointerDown=false;
  });
  $("#select-all-groups").addEventListener("click",()=>{document.querySelectorAll("#group-options input").forEach(input=>{selectedGroups.add(input.value);input.checked=true;});showAllStudents=false;render();});
  $("#clear-groups").addEventListener("click",()=>{selectedGroups.clear();document.querySelectorAll("#group-options input").forEach(input=>input.checked=false);showAllStudents=false;render();});
  $('#settings-button').addEventListener('click',()=>$('#archives-dialog').showModal());
  attachArchives({getData:()=>data||{},onReload:load,onError:handleError});
  const initialRange=store.historyRange(new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Tashkent'}));
  $('#analysis-start').value=initialRange.start;$('#analysis-end').value=initialRange.end;
  initializeAccess({onUser:user=>{
    accountEpoch++;token=user?.uid||'';data=null;summary=null;selectedStudent='';selectedGroups.clear();groupsInitialized=false;
    $('#student-detail').close();$('#analysis-content').hidden=true;$('#archives-list').replaceChildren();access();if(token)load();
  },onConnection:access,onError:error=>accessError(error.message)});
  access();
})();
