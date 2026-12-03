import * as store from './firebase-client.js';
import * as schoolClient from './school-client.js';
import { parseStudentPaste, planStudentImport, groupLabelKey } from './student-import-model.js';
import {
  loadSheetJs,
  readJournalXls,
  validateJournalBatch,
  analyzeJournalEntries,
  findMatchingClassId,
  MAX_JOURNAL_FILES,
} from './journal-import.js';

const STOP_QUEUE_STATUSES = new Set([401, 403, 428, 429]);
const CREATE_NEW_CLASS = '__create__';

function shouldStopQueue(err) {
  const status = Number(err?.status || 0);
  if (!status) return true; // network / transport error
  return STOP_QUEUE_STATUSES.has(status) || status >= 500;
}

export function attachStudentImport({ getState, onReload, onNotice, beforeOpen = () => {} }) {
  const $ = id => document.getElementById(id);
  const dialog = $('student-import-dialog');

  let rows = [];
  let mapping = Object.create(null);
  let journalFiles = []; // array of file state objects when in .xls mode
  let busy = false;
  let epoch = 0;

  const isJournalMode = () => journalFiles.length > 0;
  const isSchoolAdmin = () => getState().mode === 'school-admin';

  const status = (text, error = false) => {
    $('student-import-status').textContent = text;
    $('student-import-status').classList.toggle('dialog-error', error);
  };
  const label = c => c.name + ' · ' + c.subject + (c.id !== c.name ? ' [' + c.id + ']' : '');
  const options = select => {
    select.replaceChildren(new Option('Choose a class', ''));
    for (const c of getState().classes.filter(c => c.active)) select.add(new Option(label(c), c.id));
  };

  // --- Manual paste helpers ---
  const plan = () => planStudentImport(rows, { ...getState(), defaultClassId: $('student-import-default').value, mapping });

  function updatePaste() {
    const result = plan();
    let ready = 0, duplicates = 0, errors = 0, excluded = 0;
    result.forEach((row, i) => {
      if (row.status === 'ready') ready++;
      else if (row.status === 'duplicate') duplicates++;
      else if (row.status === 'error') errors++;
      else excluded++;
      const cell = $('student-import-rows').children[i]?.querySelector('.student-import-row-status');
      if (cell) {
        cell.textContent = row.message;
        cell.classList.toggle('dialog-error', row.status === 'error');
      }
    });
    $('student-import-summary').textContent = `${ready} to add · ${duplicates} duplicates skipped · ${errors} need correction · ${excluded} excluded`;
    $('student-import-save').disabled = busy || !ready || errors > 0 || !getState().ready;
    return result;
  }

  function renderPaste() {
    const body = $('student-import-rows');
    body.replaceChildren();
    rows.forEach((row, i) => {
      const tr = document.createElement('tr');
      const includeCell = document.createElement('td');
      const nameCell = document.createElement('td');
      const groupCell = document.createElement('td');
      const resultCell = document.createElement('td');
      const include = document.createElement('input');
      include.type = 'checkbox';
      include.checked = row.included;
      include.setAttribute('aria-label', `Include student ${i + 1}`);
      include.onchange = () => { row.included = include.checked; updatePaste(); };
      includeCell.append(include);
      const name = document.createElement('input');
      name.type = 'text';
      name.value = row.name;
      name.maxLength = 150;
      name.setAttribute('aria-label', `Full name for row ${i + 1}`);
      name.oninput = () => { row.name = name.value; updatePaste(); };
      nameCell.append(name);
      groupCell.textContent = row.group || 'Default class';
      resultCell.className = 'student-import-row-status';
      tr.append(includeCell, nameCell, groupCell, resultCell);
      body.append(tr);
    });
    const groups = $('student-import-groups');
    groups.replaceChildren();
    const inferred = planStudentImport(rows, getState());
    for (const token of new Set(rows.map(r => groupLabelKey(r.group)).filter(Boolean))) {
      const wrap = document.createElement('label');
      wrap.textContent = 'Group ' + rows.find(r => groupLabelKey(r.group) === token).group;
      const select = document.createElement('select');
      options(select);
      const suggested = inferred.find(r => groupLabelKey(r.group) === token)?.classId || '';
      select.value = Object.hasOwn(mapping, token) ? mapping[token] : suggested;
      select.onchange = () => { mapping[token] = select.value; updatePaste(); };
      wrap.append(select);
      groups.append(wrap);
    }
    $('student-import-preview').hidden = !rows.length;
    updatePaste();
  }

  // --- Multi-file .xls journal helpers ---
  function existingStudentsForFile(item) {
    if (isSchoolAdmin()) return item.review?.existingStudents || [];
    const targetId = item.targetClassId;
    if (!targetId || targetId === CREATE_NEW_CLASS) return [];
    return (getState().students || []).filter(s => s.officialGroupId === targetId);
  }

  function computeFileWarnings(item, allItems) {
    const warnings = [];
    if (!item.parsed || item.blocked) return warnings;
    const rev = item.review;
    const teacherOnly = Boolean(rev?.teacherPending);
    if (isSchoolAdmin() && !teacherOnly) {
      if (rev?.classStatus === 'active') warnings.push('Destination class already exists (new students will be added).');
      if (rev?.previousDigest) warnings.push('This filename was previously imported with different contents.');
    }
    const targetKey = isSchoolAdmin() ? item.parsed.classId : item.targetClassId;
    if (targetKey) {
      const peers = allItems.filter(other => other !== item && !other.blocked && !other.savedResult && (isSchoolAdmin() ? other.parsed?.classId : other.targetClassId) === targetKey);
      if (peers.length) warnings.push('Another selected file also targets this class.');
    }
    const analysis = item.analysis;
    if (analysis?.hasRepeatedNames) warnings.push('Contains repeated student names (explicit namesake confirmation required).');
    if (analysis?.possibleMatchCount > 0) warnings.push(`${analysis.possibleMatchCount} row(s) may match an existing student — review and exclude duplicates if needed.`);
    if (teacherOnly) warnings.push('Teacher-only update: adds teacher metadata to an earlier import without creating new students.');
    return warnings;
  }

  function refreshJournalAnalysis() {
    let selectedFiles = 0;
    let totalToAdd = 0;
    let totalSkipped = 0;
    let totalExcluded = 0;
    let blockingErrors = 0;

    for (const item of journalFiles) {
      if (item.parsed && !item.blocked && !item.savedResult) {
        item.analysis = analyzeJournalEntries(item.entries, existingStudentsForFile(item));
        item.warnings = computeFileWarnings(item, journalFiles);
      } else {
        item.analysis = null;
        item.warnings = [];
      }

      if (item.selected && !item.blocked && !item.savedResult) {
        selectedFiles += 1;
        const a = item.analysis;
        if (!a || a.noRowsSelected || a.errorCount > 0) blockingErrors += 1;
        if (a?.hasRepeatedNames && !item.confirmRepeatedNames) blockingErrors += 1;
        if (!isSchoolAdmin() && !item.targetClassId) blockingErrors += 1;
        if (a) {
          totalToAdd += a.readyCount;
          totalSkipped += a.skippedExistingCount;
          totalExcluded += a.excludedCount;
        }
      }
    }

    const summaryEl = $('journal-import-summary');
    if (summaryEl) {
      summaryEl.textContent = selectedFiles
        ? `${selectedFiles} file(s) selected · ${totalToAdd} new student(s) · ${totalSkipped} existing skipped by original name · ${totalExcluded} excluded`
        : 'Select at least one valid .xls file to import.';
    }
    $('student-import-save').disabled = busy || !selectedFiles || blockingErrors > 0 || !getState().ready;
  }

  function renderJournalFiles() {
    refreshJournalAnalysis();
    const container = $('journal-import-files');
    if (!container) return;
    container.replaceChildren();

    for (const item of journalFiles) {
      const card = document.createElement('div');
      card.className = 'journal-file-card'
        + (item.blocked ? ' is-blocked' : '')
        + (item.savedResult ? ' is-saved' : '');

      const head = document.createElement('div');
      head.className = 'journal-file-header';

      const left = document.createElement('label');
      left.className = 'checkbox-label';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = Boolean(item.selected && !item.blocked && !item.savedResult);
      chk.disabled = Boolean(item.blocked || item.savedResult || busy);
      chk.onchange = () => {
        item.selected = chk.checked;
        item.frozenPayload = null;
        renderJournalFiles();
      };
      const title = document.createElement('strong');
      title.textContent = item.filename;
      left.append(chk, title);
      head.append(left);

      if (item.parsed) {
        const meta = document.createElement('div');
        meta.className = 'journal-file-meta';
        const parts = [
          `Class: ${item.parsed.className}`,
          `Subject: ${item.parsed.subject}`,
          item.parsed.group ? `Group ${item.parsed.group}` : 'Whole class',
          `Year: ${item.parsed.yearId}`,
          `${item.parsed.names.length} row(s)`,
        ];
        if (item.parsed.teacherName) parts.push(`Teacher: ${item.parsed.teacherName}`);
        meta.textContent = parts.join(' · ');
        head.append(meta);
      }
      card.append(head);

      if (item.savedResult) {
        const resEl = document.createElement('p');
        resEl.className = 'field-hint';
        const r = item.savedResult;
        resEl.textContent = r.teacherOnly
          ? `✓ Teacher metadata updated (${r.teacherStatus || 'saved'}).`
          : `✓ Imported: ${r.count} added · ${r.skipped} skipped${r.createdClass ? ' · class created' : ''}${r.teacherStatus ? ` · teacher: ${r.teacherStatus}` : ''}.`;
        card.append(resEl);
        container.append(card);
        continue;
      }

      if (item.blocked) {
        const err = document.createElement('p');
        err.className = 'journal-file-error';
        err.textContent = item.blockReason || 'Blocked';
        card.append(err);
        container.append(card);
        continue;
      }

      // Independent mode class destination selector (supports creating the class automatically!)
      if (!isSchoolAdmin()) {
        const clsWrap = document.createElement('label');
        clsWrap.className = 'student-import-field';
        clsWrap.style.margin = '4px 0';
        clsWrap.textContent = `Destination class for ${item.parsed.className}`;
        const sel = document.createElement('select');
        sel.replaceChildren(new Option(`Create new class: ${item.parsed.className} · ${item.parsed.subject}`, CREATE_NEW_CLASS));
        for (const c of getState().classes.filter(c => c.active)) {
          sel.add(new Option(`Existing class: ${label(c)}`, c.id));
        }
        sel.value = item.targetClassId || CREATE_NEW_CLASS;
        sel.disabled = busy;
        sel.onchange = () => {
          item.targetClassId = sel.value;
          item.frozenPayload = null;
          renderJournalFiles();
        };
        clsWrap.append(sel);
        card.append(clsWrap);
      }

      if (item.warnings.length) {
        const warnBox = document.createElement('div');
        warnBox.className = 'journal-file-warnings';
        for (const w of item.warnings) {
          const line = document.createElement('div');
          line.textContent = '⚠ ' + w;
          warnBox.append(line);
        }
        card.append(warnBox);
      }

      if (item.saveError) {
        const err = document.createElement('p');
        err.className = 'journal-file-error';
        err.textContent = item.saveError;
        card.append(err);
      }

      const analysis = item.analysis;
      if (analysis?.hasRepeatedNames) {
        const repLabel = document.createElement('label');
        repLabel.className = 'checkbox-label';
        const repChk = document.createElement('input');
        repChk.type = 'checkbox';
        repChk.checked = Boolean(item.confirmRepeatedNames);
        repChk.disabled = busy;
        repChk.onchange = () => {
          item.confirmRepeatedNames = repChk.checked;
          item.frozenPayload = null;
          refreshJournalAnalysis();
        };
        const repSpan = document.createElement('span');
        repSpan.textContent = 'Confirm repeated names in this file are distinct namesakes';
        repLabel.append(repChk, repSpan);
        card.append(repLabel);
      }

      if (analysis?.noRowsSelected) {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'journal-file-error';
        emptyMsg.textContent = 'No rows are selected in this file.';
        card.append(emptyMsg);
      }

      // Side-by-side table: Include | Original name (Excel) | Shown name (Uzbek Latin) | Status
      const wrap = document.createElement('div');
      wrap.className = 'student-import-table-wrap';
      const table = document.createElement('table');
      table.className = 'student-import-table';
      const thead = document.createElement('thead');
      thead.innerHTML = '<tr><th>Include</th><th>Original name (Excel)</th><th>Shown name (Uzbek Latin)</th><th>Status</th></tr>';
      const tbody = document.createElement('tbody');

      analysis.entries.forEach((row, idx) => {
        const tr = document.createElement('tr');
        if (row.status === 'existing') tr.className = 'journal-row-existing';
        else if (row.status === 'possible-match') tr.className = 'journal-row-possible';
        else if (row.converted) tr.className = 'journal-row-converted';

        const tdInc = document.createElement('td');
        const inc = document.createElement('input');
        inc.type = 'checkbox';
        inc.checked = row.included;
        inc.disabled = busy;
        inc.setAttribute('aria-label', `Include ${row.sourceName}`);
        inc.onchange = () => {
          item.entries[idx].included = inc.checked;
          item.frozenPayload = null;
          renderJournalFiles();
        };
        tdInc.append(inc);

        const tdSrc = document.createElement('td');
        tdSrc.className = 'journal-source-name';
        tdSrc.textContent = row.sourceName;

        const tdDisp = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = row.displayName;
        inp.maxLength = 150;
        inp.disabled = busy || !row.included;
        inp.setAttribute('aria-label', `Uzbek Latin name for ${row.sourceName}`);
        inp.oninput = () => {
          item.entries[idx].displayName = inp.value;
          item.frozenPayload = null;
          refreshJournalAnalysis();
          const updatedRow = item.analysis?.entries[idx];
          if (updatedRow) {
            tdStat.textContent = formatRowStatus(updatedRow);
            tdStat.classList.toggle('dialog-error', updatedRow.status === 'error');
          }
        };
        tdDisp.append(inp);

        const tdStat = document.createElement('td');
        tdStat.className = 'student-import-row-status' + (row.status === 'error' ? ' dialog-error' : '');
        tdStat.textContent = formatRowStatus(row);

        tr.append(tdInc, tdSrc, tdDisp, tdStat);
        tbody.append(tr);
      });

      table.append(thead, tbody);
      wrap.append(table);
      card.append(wrap);
      container.append(card);
    }
  }

  function formatRowStatus(row) {
    if (row.status === 'excluded') return 'Excluded';
    if (row.status === 'error') return row.error;
    if (row.status === 'existing') {
      const shown = row.exactMatch?.name;
      return shown && shown !== row.sourceName
        ? `Already in class as "${shown}" (skipped)`
        : 'Already in class (skipped)';
    }
    const tags = [];
    if (row.converted) tags.push('Cyrillic → Uzbek Latin');
    else tags.push('Uzbek Latin (copied)');
    if (row.status === 'possible-match') {
      const names = row.possibleMatches.map(m => m.name).join(', ');
      tags.push(`Possible match: ${names}`);
    }
    if (row.repeatedDisplay || row.repeatedSource) tags.push('Repeated in file');
    return tags.join(' · ');
  }

  function clearJournalSelection() {
    journalFiles = [];
    if ($('journal-import-panel')) $('journal-import-panel').hidden = true;
    if ($('journal-import-files')) $('journal-import-files').replaceChildren();
    if ($('student-paste-section')) $('student-paste-section').hidden = false;
    $('student-import-save').disabled = true;
    status('');
  }

  function reset() {
    epoch++;
    rows = [];
    mapping = Object.create(null);
    journalFiles = [];
    busy = false;
    $('student-import-source').value = '';
    $('student-import-save').disabled = true;
    $('student-import-preview').hidden = true;
    $('student-import-rows').replaceChildren();
    $('student-import-groups').replaceChildren();
    if ($('journal-import-panel')) $('journal-import-panel').hidden = true;
    if ($('journal-import-files')) $('journal-import-files').replaceChildren();
    if ($('student-paste-section')) $('student-paste-section').hidden = false;
    $('student-import-edit').inert = false;
    $('student-import-close').disabled = false;
    status('');
  }

  function open(classId = '') {
    if (!getState().ready || getState().pending) return;
    beforeOpen();
    reset();
    options($('student-import-default'));
    $('student-import-default').value = classId;
    document.querySelector('#student-dialog')?.close();
    dialog.showModal();
    $('student-import-source').focus();
  }

  $('bulk-students-button').onclick = () => open();
  $('bulk-class-students-button').onclick = () => open(getState().selectedClassId);
  $('student-dialog-bulk').onclick = () => open(getState().selectedClassId);
  $('student-import-close').onclick = () => { if (!busy) dialog.close(); };
  if ($('journal-import-clear')) $('journal-import-clear').onclick = () => { if (!busy) clearJournalSelection(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { if (!busy) reset(); });
  store.observeAuth(() => { dialog.close(); reset(); });

  $('student-import-default').onchange = () => { if (rows.length) updatePaste(); };
  $('student-import-source').oninput = () => {
    rows = [];
    $('student-import-preview').hidden = true;
    $('student-import-save').disabled = true;
    status('Paste updated. Click Review students to check it.');
  };
  $('student-import-parse').onclick = () => {
    try {
      clearJournalSelection();
      rows = parseStudentPaste($('student-import-source').value);
      mapping = Object.create(null);
      renderPaste();
      status(rows.length ? 'Review the class mappings and students below. Nothing has been saved yet.' : 'Paste a student list first.', !rows.length);
    } catch (e) {
      rows = [];
      $('student-import-preview').hidden = true;
      $('student-import-save').disabled = true;
      status(e.message, true);
    }
  };

  if ($('student-import-xls')) {
    $('student-import-xls').onchange = async event => {
      const selected = Array.from(event.target.files || []);
      event.target.value = '';
      if (!selected.length) return;
      if (selected.length > MAX_JOURNAL_FILES) {
        status(`Select at most ${MAX_JOURNAL_FILES} .xls files at a time.`, true);
        return;
      }
      status(`Reading ${selected.length} .xls subject journal file(s)…`);
      const version = epoch;
      try {
        const xlsx = await loadSheetJs();
        if (version !== epoch) return;
        const selectedYear = getState().gradingSettings?.academicYear || '2026-2027';
        const rawItems = [];
        for (const file of selected) {
          try {
            const parsed = await readJournalXls(file, xlsx);
            let parseError = '';
            if (isSchoolAdmin() && parsed.yearId !== selectedYear) {
              parseError = `Journal academic year (${parsed.yearId}) does not match selected year (${selectedYear}).`;
            }
            rawItems.push({
              filename: file.name,
              size: file.size,
              parsed: parseError ? null : parsed,
              parseError,
            });
          } catch (err) {
            rawItems.push({
              filename: file.name,
              size: file.size,
              parsed: null,
              parseError: err.message || 'Could not parse .xls file.',
            });
          }
        }
        if (version !== epoch) return;

        const batch = validateJournalBatch(rawItems);
        const activeClasses = (getState().classes || []).filter(c => c.active);
        const items = batch.items.map(it => {
          const matched = it.parsed ? findMatchingClassId(it.parsed, activeClasses) : '';
          return {
            filename: it.filename,
            size: it.size,
            parsed: it.parsed,
            entries: it.parsed ? it.parsed.entries.map(e => ({ ...e })) : [],
            blocked: it.blocked,
            blockReason: it.blockReason,
            targetClassId: it.parsed ? (matched || CREATE_NEW_CLASS) : '',
            review: null,
            warnings: [],
            analysis: null,
            selected: false,
            confirmRepeatedNames: false,
            frozenPayload: null,
            savedResult: null,
            saveError: '',
          };
        });

        // In School-Managed Mode, run server-side review for eligible files
        const eligible = items.filter(it => !it.blocked && it.parsed);
        if (isSchoolAdmin() && eligible.length) {
          status('Checking school records and prior imports…');
          const reviewRes = await schoolClient.reviewJournalImport({
            yearId: selectedYear,
            files: eligible.map(it => ({
              filename: it.parsed.filename,
              classId: it.parsed.classId,
              subject: it.parsed.subject,
              subjectId: it.parsed.subjectId,
              group: it.parsed.group,
              digest: it.parsed.digest,
              teacherName: it.parsed.teacherName,
            })),
          });
          if (version !== epoch) return;
          eligible.forEach((it, idx) => {
            const rev = reviewRes.files?.[idx] || null;
            it.review = rev;
            if (rev?.classStatus === 'inactive') {
              it.blocked = true;
              it.blockReason = 'Destination class is inactive.';
            } else if (rev?.alreadyImported && !rev?.teacherPending) {
              it.blocked = true;
              it.blockReason = 'This exact .xls file has already been imported.';
            }
          });
        }

        // Preselect files that have no warnings; flagged files require explicit opt-in
        journalFiles = items;
        for (const it of journalFiles) {
          if (it.blocked || !it.parsed) {
            it.selected = false;
            continue;
          }
          it.analysis = analyzeJournalEntries(it.entries, existingStudentsForFile(it));
          it.warnings = computeFileWarnings(it, journalFiles);
          const needsManualClass = !isSchoolAdmin() && !it.targetClassId;
          it.selected = it.warnings.length === 0 && !needsManualClass && !it.analysis.noRowsSelected && it.analysis.errorCount === 0;
        }

        if ($('student-paste-section')) $('student-paste-section').hidden = true;
        if ($('journal-import-panel')) $('journal-import-panel').hidden = false;
        renderJournalFiles();

        if (batch.batchError) {
          status(batch.batchError, true);
        } else {
          status(`Loaded ${items.length} file(s). Review original and Uzbek Latin names before importing.`);
        }
      } catch (e) {
        if (version === epoch) status(e.message || 'Could not read .xls file.', true);
      }
    };
  }

  $('student-import-save').onclick = async () => {
    if (busy || getState().pending) return;

    // --- Branch A: Multi-file .xls journal sequential queue ---
    if (isJournalMode()) {
      refreshJournalAnalysis();
      if ($('student-import-save').disabled) return;
      const toRun = journalFiles.filter(it => it.selected && !it.blocked && !it.savedResult);
      if (!toRun.length) return;

      const uid = store.currentUser()?.uid;
      const version = epoch;
      if (!uid) return;

      busy = true;
      getState().pending = true;
      $('student-import-save').disabled = true;
      $('student-import-close').disabled = true;
      $('student-import-edit').inert = true;

      let anySuccess = false;
      let stoppedEarly = false;
      const seenClassesInQueue = new Set();

      try {
        for (let i = 0; i < toRun.length; i++) {
          const item = toRun[i];
          status(`Importing ${i + 1} of ${toRun.length}: ${item.filename}…`);
          const included = item.analysis.entries.filter(e => e.included);

          if (!item.frozenPayload) {
            item.frozenPayload = {
              requestId: crypto.randomUUID(),
              students: included.map(e => ({
                sourceName: e.sourceName,
                displayName: e.displayName.trim().replace(/\s+/gu, ' '),
              })),
            };
          }

          try {
            if (isSchoolAdmin()) {
              const targetExistsInQueue = seenClassesInQueue.has(item.parsed.classId);
              const confirmExistingClass = Boolean(item.review?.classStatus === 'active' || targetExistsInQueue);
              const confirmExistingFilename = Boolean(item.review?.previousDigest);
              const res = await schoolClient.importJournalStudents({
                yearId: item.parsed.yearId,
                requestId: item.frozenPayload.requestId,
                filename: item.parsed.filename,
                classId: item.parsed.classId,
                subject: item.parsed.subject,
                subjectId: item.parsed.subjectId,
                group: item.parsed.group,
                digest: item.parsed.digest,
                teacherName: item.parsed.teacherName,
                students: item.frozenPayload.students,
                confirmRepeatedNames: Boolean(item.confirmRepeatedNames),
                confirmExistingClass,
                confirmExistingFilename,
                ...(confirmExistingFilename ? { previousDigest: item.review.previousDigest } : {}),
              });
              item.savedResult = res;
              item.saveError = '';
              seenClassesInQueue.add(item.parsed.classId);
              anySuccess = true;
            } else {
              const createNew = item.targetClassId === CREATE_NEW_CLASS;
              const targetId = createNew ? item.parsed.classId : item.targetClassId;
              const res = await store.request('importJournal', {
                token: uid,
                classId: targetId,
                className: item.parsed.className,
                subject: item.parsed.subject,
                subjectId: item.parsed.subjectId,
                group: item.parsed.group,
                createClassIfMissing: createNew,
                students: item.frozenPayload.students.map(s => ({
                  name: s.displayName,
                  sourceName: s.sourceName,
                })),
                confirmRepeatedNames: Boolean(item.confirmRepeatedNames),
              });
              item.savedResult = {
                count: res?.count ?? item.analysis.readyCount,
                skipped: res?.skipped ?? item.analysis.skippedExistingCount,
                createdClass: Boolean(res?.createdClass),
              };
              item.saveError = '';
              anySuccess = true;
            }
          } catch (err) {
            if (shouldStopQueue(err)) {
              item.saveError = err.message || 'Import interrupted. Remaining files are still pending.';
              stoppedEarly = true;
              status(item.saveError, true);
              break;
            }
            item.blocked = true;
            item.blockReason = err.message || 'Could not import this file. Review again.';
            item.selected = false;
          }
        }

        if (version !== epoch || store.currentUser()?.uid !== uid) return;
        getState().pending = false;
        if (anySuccess) await onReload();
        if (version !== epoch || store.currentUser()?.uid !== uid) return;

        const allDone = toRun.every(it => Boolean(it.savedResult));
        busy = false;
        if (allDone && !stoppedEarly) {
          dialog.close();
          onNotice(`Imported ${toRun.length} journal file(s). Rosters updated.`);
        } else {
          renderJournalFiles();
          if (!stoppedEarly) status('Some files finished and others need review.', true);
        }
      } finally {
        if (version === epoch) {
          busy = false;
          getState().pending = false;
          $('student-import-close').disabled = false;
          $('student-import-edit').inert = false;
          renderJournalFiles();
        }
      }
      return;
    }

    // --- Branch B: Manual paste import ---
    const result = updatePaste();
    if ($('student-import-save').disabled) return;
    const students = result.filter(r => r.status === 'ready').map(r => ({
      name: r.name.trim(),
      sourceName: r.name.trim(),
      classId: r.classId,
    }));
    const uid = store.currentUser()?.uid;
    const version = epoch;
    if (!uid) return;
    busy = true;
    getState().pending = true;
    $('student-import-save').disabled = true;
    $('student-import-close').disabled = true;
    $('student-import-edit').inert = true;
    status('Adding students to their official groups…');
    try {
      await store.request('importStudents', { token: uid, students });
      if (version !== epoch || store.currentUser()?.uid !== uid) return;
      getState().pending = false;
      await onReload();
      if (version !== epoch || store.currentUser()?.uid !== uid) return;
      busy = false;
      dialog.close();
      onNotice('Bulk student import completed. Your class rosters are updated.');
    } catch (e) {
      if (version === epoch) status(e.message, true);
    } finally {
      if (version === epoch) {
        busy = false;
        getState().pending = false;
        $('student-import-close').disabled = false;
        $('student-import-edit').inert = false;
        updatePaste();
      }
    }
  };
}
