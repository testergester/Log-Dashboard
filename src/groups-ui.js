// Full-page Groups Manager: view all active/inactive groups, meetings per week,
// student counts, and apply bulk Archive, Restore, or confirmed Permanent Delete.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TYPE_LABELS = {
  regular: 'Regular class',
  eca: 'ECA',
  master_class: 'Master class',
  fakultativ: 'Fakultativ',
};

export function attachGroupsManager({ getState, onRequest, onReload, onEditClass, onAddClass, onNotice, onOpenOtherClose }) {
  const page = document.querySelector('#groups-page');
  const openBtn = document.querySelector('#open-groups-button');
  if (!page || !openBtn) return { render() {}, open() {}, close() {}, isOpen: () => false };

  let isOpenState = false;
  let searchQuery = '';
  let statusFilter = 'all'; // 'all' | 'active' | 'inactive'
  let typeFilter = 'all';
  const selectedIds = new Set();
  let feedback = { text: '', kind: '' };

  function setFeedback(text, kind = 'saved') {
    feedback = { text, kind };
    const el = page.querySelector('#grp-feedback');
    if (el) {
      el.textContent = text;
      el.className = `mb-feedback${kind ? ' is-' + kind : ''}`;
      el.hidden = !text;
    }
  }

  function meetingsOf(c) {
    const raw = Array.isArray(c.meetings) ? c.meetings : Object.values(c.meetings || {});
    return raw.slice().sort((a, b) => Number(a.weekday) - Number(b.weekday) || String(a.start).localeCompare(String(b.start)));
  }

  function studentCountFor(state, classId) {
    return (state.students || []).filter(s => s.officialGroupId === classId).length;
  }

  function roomSummaryFor(c) {
    const rooms = [...new Set([
      ...meetingsOf(c).map(m => String(m.room || '').trim()),
      String(c.room || '').trim(),
    ].filter(Boolean))];
    return rooms.join(', ');
  }

  function filteredGroups(state) {
    const q = searchQuery.trim().toLowerCase();
    return (state.classes || [])
      .filter(c => {
        if (statusFilter === 'active' && !c.active) return false;
        if (statusFilter === 'inactive' && c.active) return false;
        const t = c.activityType || 'regular';
        if (typeFilter !== 'all' && t !== typeFilter) return false;
        if (q && !`${c.name} ${c.id} ${c.subject} ${roomSummaryFor(c)}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name)));
  }

  function render() {
    if (!isOpenState) return;
    const state = getState();
    const all = state.classes || [];
    const activeClasses = all.filter(c => c.active);
    const inactiveClasses = all.filter(c => !c.active);
    const weeklyTotal = activeClasses.reduce((sum, c) => sum + meetingsOf(c).length, 0);
    const visible = filteredGroups(state);
    const existingIds = new Set(all.map(c => c.id));
    for (const id of [...selectedIds]) if (!existingIds.has(id)) selectedIds.delete(id);

    const canManage = state.mode !== 'school-teacher';
    const selectedList = all.filter(c => selectedIds.has(c.id));
    const hasSelectedActive = selectedList.some(c => c.active);
    const hasSelectedInactive = selectedList.some(c => !c.active);
    const allVisibleChecked = visible.length > 0 && visible.every(c => selectedIds.has(c.id));

    const body = page.querySelector('#groups-body');
    body.innerHTML = `
      <div class="mb-summary-grid">
        <div class="mb-metric-card"><span>Total groups</span><strong>${all.length}</strong><small>${activeClasses.length} active · ${inactiveClasses.length} inactive</small></div>
        <div class="mb-metric-card"><span>Weekly sessions</span><strong>${weeklyTotal}</strong><small>Scheduled across active groups</small></div>
        <div class="mb-metric-card"><span>Regular classes</span><strong>${activeClasses.filter(c => (c.activityType || 'regular') === 'regular').length}</strong><small>Active student groups</small></div>
        <div class="mb-metric-card"><span>ECA / MC / Electives</span><strong>${activeClasses.filter(c => (c.activityType || 'regular') !== 'regular').length}</strong><small>Non-regular scheduled activities</small></div>
      </div>

      <div id="grp-feedback" class="mb-feedback${feedback.kind ? ' is-' + feedback.kind : ''}" role="status" aria-live="polite" ${feedback.text ? '' : 'hidden'}>${esc(feedback.text)}</div>

      <div class="mb-toolbar grp-toolbar">
        <div class="mb-context-pickers">
          <label><span>Search</span>
            <input type="search" id="grp-search" placeholder="Filter by name, ID, or subject…" value="${esc(searchQuery)}">
          </label>
          <label><span>Type</span>
            <select id="grp-type-filter">
              <option value="all" ${typeFilter === 'all' ? 'selected' : ''}>All types</option>
              <option value="regular" ${typeFilter === 'regular' ? 'selected' : ''}>Regular class</option>
              <option value="eca" ${typeFilter === 'eca' ? 'selected' : ''}>ECA</option>
              <option value="master_class" ${typeFilter === 'master_class' ? 'selected' : ''}>Master class</option>
              <option value="fakultativ" ${typeFilter === 'fakultativ' ? 'selected' : ''}>Fakultativ</option>
            </select>
          </label>
        </div>
        <div class="mb-tabs" role="group" aria-label="Filter by status">
          <button type="button" class="mb-tab-btn ${statusFilter === 'all' ? 'is-active' : ''}" data-grp-status="all">All (${all.length})</button>
          <button type="button" class="mb-tab-btn ${statusFilter === 'active' ? 'is-active' : ''}" data-grp-status="active">Active (${activeClasses.length})</button>
          <button type="button" class="mb-tab-btn ${statusFilter === 'inactive' ? 'is-active' : ''}" data-grp-status="inactive">Inactive (${inactiveClasses.length})</button>
        </div>
      </div>

      ${canManage && selectedList.length ? `
        <div class="grp-bulk-bar" role="region" aria-label="Bulk group actions">
          <strong>${selectedList.length} group${selectedList.length === 1 ? '' : 's'} selected</strong>
          <div class="grp-bulk-actions">
            <div class="grp-bulk-room">
              <input type="text" id="grp-bulk-room-input" placeholder="Room (e.g. 204)" maxlength="120" aria-label="Room number for selected groups">
              <button type="button" class="button button-quiet" id="grp-bulk-set-room">Set room</button>
            </div>
            ${hasSelectedActive ? '<button type="button" class="button button-quiet" id="grp-bulk-archive">Archive selected</button>' : ''}
            ${hasSelectedInactive ? '<button type="button" class="button button-quiet" id="grp-bulk-restore">Restore selected</button>' : ''}
            <button type="button" class="button button-danger" id="grp-bulk-delete">Delete permanently…</button>
            <button type="button" class="button button-text" id="grp-clear-selection">Clear</button>
          </div>
        </div>
      ` : ''}

      <div class="mb-table-wrap">
        <table class="mb-table grp-table">
          <thead>
            <tr>
              ${canManage ? `<th class="grp-check-col"><input type="checkbox" id="grp-select-all" ${allVisibleChecked ? 'checked' : ''} aria-label="Select all visible groups"></th>` : ''}
              <th>Group</th>
              <th>Type</th>
              <th>Room</th>
              <th>Times / week</th>
              <th>Schedule</th>
              <th>Students</th>
              <th>Status</th>
              ${canManage ? '<th>Actions</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${visible.length ? visible.map(c => {
              const meetings = meetingsOf(c);
              const t = c.activityType || 'regular';
              const stuCount = studentCountFor(state, c.id);
              const roomText = roomSummaryFor(c);
              const checked = selectedIds.has(c.id);
              return `
                <tr class="${checked ? 'is-selected' : ''} ${!c.active ? 'is-inactive-row' : ''}">
                  ${canManage ? `<td class="grp-check-col"><input type="checkbox" class="grp-row-check" data-grp-id="${esc(c.id)}" ${checked ? 'checked' : ''} aria-label="Select ${esc(c.name)}"></td>` : ''}
                  <td>
                    <strong>${esc(c.name)}</strong>
                    <small>${esc(c.subject)}${c.id !== c.name ? ` · ID: ${esc(c.id)}` : ''}</small>
                  </td>
                  <td><span class="activity-badge is-${esc(t)} grp-type-pill">${esc(TYPE_LABELS[t] || 'Regular class')}</span></td>
                  <td>${roomText ? `<span class="grp-room-pill">${esc(roomText)}</span>` : '<span class="mb-pending">—</span>'}</td>
                  <td><strong>${meetings.length}×</strong><small>per week</small></td>
                  <td>
                    <div class="grp-schedule-chips">
                      ${meetings.map(m => `<span class="grp-slot-chip">${DAYS_SHORT[Number(m.weekday) - 1] || '?'} ${esc(m.start)}–${esc(m.end)}</span>`).join('') || '<span class="mb-pending">Unscheduled</span>'}
                    </div>
                  </td>
                  <td><strong>${stuCount}</strong></td>
                  <td><span class="grp-status-pill ${c.active ? 'is-active' : 'is-inactive'}">${c.active ? 'Active' : 'Inactive'}</span></td>
                  ${canManage ? `
                    <td>
                      <div class="grp-row-actions">
                        ${c.active ? `<button type="button" class="button button-quiet" data-grp-edit="${esc(c.id)}">Edit</button>` : ''}
                        <button type="button" class="button button-quiet" data-grp-toggle="${esc(c.id)}" data-grp-active="${c.active ? '1' : '0'}">${c.active ? 'Archive' : 'Restore'}</button>
                      </div>
                    </td>
                  ` : ''}
                </tr>
              `;
            }).join('') : `<tr><td colspan="${canManage ? 9 : 7}"><p class="mb-empty-text">No groups match your filter.</p></td></tr>`}
          </tbody>
        </table>
      </div>
    `;

    wireEvents(state, visible, selectedList);
  }

  function openPermanentDeleteDialog(selectedList) {
    const dlg = document.querySelector('#delete-groups-dialog');
    if (!dlg) return;
    const listEl = dlg.querySelector('#delete-groups-list');
    const input = dlg.querySelector('#delete-groups-confirm-input');
    const confirmBtn = dlg.querySelector('#delete-groups-confirm-btn');
    const errEl = dlg.querySelector('#delete-groups-error');

    listEl.innerHTML = selectedList.map(c => `<li><strong>${esc(c.name)}</strong> (${esc(c.subject)} · ${c.active ? 'Active' : 'Inactive'})</li>`).join('');
    input.value = '';
    confirmBtn.disabled = true;
    errEl.hidden = true;
    errEl.textContent = '';

    input.oninput = () => {
      confirmBtn.disabled = input.value.trim().toUpperCase() !== 'DELETE';
    };

    dlg.querySelector('#delete-groups-cancel').onclick = () => dlg.close();
    confirmBtn.onclick = async () => {
      if (input.value.trim().toUpperCase() !== 'DELETE') return;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Deleting…';
      errEl.hidden = true;
      try {
        for (const c of selectedList) {
          if (c.active) {
            await onRequest('archiveClass', { classId: c.id });
          }
          await onRequest('deleteClass', { classId: c.id });
          selectedIds.delete(c.id);
        }
        dlg.close();
        await onReload();
        setFeedback(`✓ Permanently deleted ${selectedList.length} group${selectedList.length === 1 ? '' : 's'}.`, 'saved');
        render();
        onNotice(`Permanently deleted ${selectedList.length} group(s).`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      } finally {
        confirmBtn.disabled = input.value.trim().toUpperCase() !== 'DELETE';
        confirmBtn.textContent = 'Delete permanently';
      }
    };
    dlg.showModal();
    input.focus();
  }

  function wireEvents(state, visible, selectedList) {
    const body = page.querySelector('#groups-body');
    body.querySelector('#grp-search')?.addEventListener('input', e => {
      searchQuery = e.target.value;
      render();
      const inp = body.querySelector('#grp-search');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    body.querySelector('#grp-type-filter')?.addEventListener('change', e => {
      typeFilter = e.target.value;
      render();
    });
    body.querySelectorAll('[data-grp-status]').forEach(btn => btn.addEventListener('click', () => {
      statusFilter = btn.dataset.grpStatus;
      render();
    }));
    body.querySelector('#grp-select-all')?.addEventListener('change', e => {
      if (e.target.checked) visible.forEach(c => selectedIds.add(c.id));
      else visible.forEach(c => selectedIds.delete(c.id));
      render();
    });
    body.querySelectorAll('.grp-row-check').forEach(chk => chk.addEventListener('change', () => {
      if (chk.checked) selectedIds.add(chk.dataset.grpId);
      else selectedIds.delete(chk.dataset.grpId);
      render();
    }));
    body.querySelector('#grp-clear-selection')?.addEventListener('click', () => {
      selectedIds.clear();
      render();
    });

    const applyBulkRoom = async () => {
      const ids = selectedList.map(c => c.id);
      if (!ids.length) return;
      const room = (body.querySelector('#grp-bulk-room-input')?.value || '').trim();
      setFeedback(`Updating room for ${ids.length} group(s)…`, 'saving');
      try {
        await onRequest('bulkSetClassRoom', { classIds: ids, room });
        selectedIds.clear();
        await onReload();
        setFeedback(
          room ? `✓ Room set to "${room}" for ${ids.length} group(s).` : `✓ Cleared room for ${ids.length} group(s).`,
          'saved'
        );
        render();
      } catch (err) { setFeedback(err.message, 'error'); onNotice(err.message, true); }
    };
    body.querySelector('#grp-bulk-set-room')?.addEventListener('click', applyBulkRoom);
    body.querySelector('#grp-bulk-room-input')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); applyBulkRoom(); }
    });

    body.querySelector('#grp-bulk-archive')?.addEventListener('click', async () => {
      const ids = selectedList.filter(c => c.active).map(c => c.id);
      if (!ids.length) return;
      setFeedback(`Archiving ${ids.length} group(s)…`, 'saving');
      try {
        await onRequest('bulkArchiveClasses', { classIds: ids });
        selectedIds.clear();
        await onReload();
        setFeedback(`✓ Archived ${ids.length} group(s).`, 'saved');
        render();
      } catch (err) { setFeedback(err.message, 'error'); onNotice(err.message, true); }
    });

    body.querySelector('#grp-bulk-restore')?.addEventListener('click', async () => {
      const ids = selectedList.filter(c => !c.active).map(c => c.id);
      if (!ids.length) return;
      setFeedback(`Restoring ${ids.length} group(s)…`, 'saving');
      try {
        await onRequest('bulkRestoreClasses', { classIds: ids });
        selectedIds.clear();
        await onReload();
        setFeedback(`✓ Restored ${ids.length} group(s).`, 'saved');
        render();
      } catch (err) { setFeedback(err.message, 'error'); onNotice(err.message, true); }
    });

    body.querySelector('#grp-bulk-delete')?.addEventListener('click', () => {
      if (selectedList.length) openPermanentDeleteDialog(selectedList);
    });

    body.querySelectorAll('[data-grp-edit]').forEach(btn => btn.addEventListener('click', () => {
      const cls = (state.classes || []).find(c => c.id === btn.dataset.grpEdit);
      if (cls) onEditClass(cls);
    }));

    body.querySelectorAll('[data-grp-toggle]').forEach(btn => btn.addEventListener('click', async () => {
      const cid = btn.dataset.grpToggle;
      const isActive = btn.dataset.grpActive === '1';
      setFeedback(isActive ? 'Archiving group…' : 'Restoring group…', 'saving');
      try {
        await onRequest(isActive ? 'archiveClass' : 'restoreClass', { classId: cid });
        await onReload();
        setFeedback(isActive ? '✓ Group archived.' : '✓ Group restored.', 'saved');
        render();
      } catch (err) { setFeedback(err.message, 'error'); onNotice(err.message, true); }
    }));
  }

  function openPage() {
    const state = getState();
    if (!state.token || !state.ready) return;
    onOpenOtherClose?.();
    isOpenState = true;
    const workspace = document.querySelector('#workspace');
    const heading = document.querySelector('.page-heading');
    if (workspace) workspace.hidden = true;
    if (heading) heading.hidden = true;
    page.hidden = false;
    openBtn.setAttribute('aria-current', 'page');
    openBtn.classList.add('is-active-page');
    if (location.hash !== '#groups') history.replaceState(null, '', '#groups');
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
    if (location.hash === '#groups') history.replaceState(null, '', location.pathname + location.search);
  }

  openBtn.addEventListener('click', openPage);
  page.querySelector('#groups-close')?.addEventListener('click', closePage);
  page.querySelector('#groups-add-class')?.addEventListener('click', () => onAddClass());
  document.querySelector('#nav-teaching-week')?.addEventListener('click', e => {
    if (isOpenState) { e.preventDefault(); closePage(); }
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#groups') openPage();
    else closePage();
  });

  return { render, open: openPage, close: closePage, isOpen: () => isOpenState };
}
