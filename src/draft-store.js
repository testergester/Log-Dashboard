// Persistent browser drafts scoped per signed-in user UID (or preview mode).
// Drafts survive closing/reopening the browser and are purged on explicit sign-out.

const PREFIX = 'dashfirebase:drafts:v1:';
const TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_DRAFTS_PER_SCOPE = 60;

export function draftScopeFor(user, isDemo = false) {
  if (isDemo && !user) return 'demo';
  if (user?.uid) return 'uid:' + String(user.uid);
  return '';
}

export function sessionDraftKey({ classId, date, sessionKey = '' }) {
  return `${String(classId || '')}|${String(date || '')}|${String(sessionKey || '')}`;
}

export function createDraftStore({
  storage = globalThis.localStorage,
  now = () => Date.now(),
  onError = null,
} = {}) {
  const storageKey = (scope) => PREFIX + scope;

  function readAll(scope) {
    if (!scope || !storage) return {};
    try {
      const raw = storage.getItem(storageKey(scope));
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      const cutoff = now() - TTL_MS;
      const clean = {};
      let pruned = false;
      for (const [k, v] of Object.entries(parsed)) {
        if (!v || typeof v !== 'object' || !Number.isFinite(v.updatedAt) || v.updatedAt < cutoff) {
          pruned = true;
          continue;
        }
        if (v.lesson || v.checklist) clean[k] = v;
        else pruned = true;
      }
      if (pruned) writeAll(scope, clean);
      return clean;
    } catch {
      return {};
    }
  }

  function writeAll(scope, map) {
    if (!scope || !storage) return false;
    const entries = Object.entries(map || {});
    if (!entries.length) {
      try { storage.removeItem(storageKey(scope)); } catch { /* ignore */ }
      return true;
    }
    // Keep newest MAX_DRAFTS_PER_SCOPE entries
    let ordered = entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0)).slice(0, MAX_DRAFTS_PER_SCOPE);
    while (ordered.length > 0) {
      try {
        storage.setItem(storageKey(scope), JSON.stringify(Object.fromEntries(ordered)));
        return true;
      } catch (err) {
        if (ordered.length <= 1) {
          onError?.(err, { kind: 'handled', action: 'saveDraft' });
          return false;
        }
        // Evict oldest half on QuotaExceededError
        ordered = ordered.slice(0, Math.max(1, Math.floor(ordered.length / 2)));
      }
    }
    return false;
  }

  function loadDraft(scope, target) {
    if (!scope || !target?.classId || !target?.date) return null;
    const all = readAll(scope);
    return all[sessionDraftKey(target)] || null;
  }

  function saveDraft(scope, target, partial) {
    if (!scope || !target?.classId || !target?.date || !partial) return null;
    const all = readAll(scope);
    const k = sessionDraftKey(target);
    const prev = all[k] || {};
    const next = {
      ...prev,
      ...(partial.lesson !== undefined ? { lesson: partial.lesson } : {}),
      ...(partial.checklist !== undefined ? { checklist: partial.checklist } : {}),
      updatedAt: now(),
    };
    if (!next.lesson && !next.checklist) {
      delete all[k];
    } else {
      all[k] = next;
    }
    writeAll(scope, all);
    notifyChange();
    return all[k] || null;
  }

  function clearDraft(scope, target, part = 'all') {
    if (!scope || !target?.classId || !target?.date) return;
    const all = readAll(scope);
    const k = sessionDraftKey(target);
    if (!all[k]) return;
    if (part === 'all') {
      delete all[k];
    } else if (part === 'lesson') {
      delete all[k].lesson;
      if (!all[k].checklist) delete all[k];
    } else if (part === 'checklist') {
      delete all[k].checklist;
      if (!all[k].lesson) delete all[k];
    }
    writeAll(scope, all);
    notifyChange();
  }

  function listDraftKeys(scope) {
    return new Set(Object.keys(readAll(scope)));
  }

  function clearScopeDrafts(scope) {
    if (!scope || !storage) return;
    try { storage.removeItem(storageKey(scope)); } catch { /* ignore */ }
    notifyChange();
  }

  function notifyChange() {
    try {
      globalThis.window?.dispatchEvent(new CustomEvent('dashfirebase:drafts-changed'));
    } catch { /* ignore */ }
  }

  return {
    loadDraft,
    saveDraft,
    clearDraft,
    listDraftKeys,
    clearScopeDrafts,
    readAll,
  };
}

const defaultStore = createDraftStore();
export const loadDraft = (scope, target) => defaultStore.loadDraft(scope, target);
export const saveDraft = (scope, target, partial) => defaultStore.saveDraft(scope, target, partial);
export const clearDraft = (scope, target, part) => defaultStore.clearDraft(scope, target, part);
export const listDraftKeys = (scope) => defaultStore.listDraftKeys(scope);
export const clearScopeDrafts = (scope) => defaultStore.clearScopeDrafts(scope);
