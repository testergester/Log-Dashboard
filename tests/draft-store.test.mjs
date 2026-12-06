import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDraftStore, draftScopeFor, sessionDraftKey} from '../src/draft-store.js';

function memoryStorage({maxBytes = Infinity} = {}) {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      const nextSize = [...map.entries()].filter(([ek]) => ek !== k).reduce((s, [, ev]) => s + ev.length, 0) + String(v).length;
      if (nextSize > maxBytes) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); },
  };
}

test('draftStore persists lesson and checklist drafts across store instances (browser restart)', () => {
  const storage = memoryStorage();
  const scope = draftScopeFor({uid: 'teacher-1'});
  const target = {classId: '9_A', date: '2026-12-06', sessionKey: '1330'};

  const s1 = createDraftStore({storage, now: () => 1_700_000_000_000});
  s1.saveDraft(scope, target, {lesson: {notes: 'Unsaved lesson note', rating: 4}});
  s1.saveDraft(scope, target, {checklist: {records: [{studentId: 'ST-1', attendance: 'late', participation: 1, note: ''}]}});

  // Simulate reopening the browser with a brand-new DraftStore over the same localStorage
  const s2 = createDraftStore({storage, now: () => 1_700_000_060_000});
  const loaded = s2.loadDraft(scope, target);
  assert.equal(loaded.lesson.notes, 'Unsaved lesson note');
  assert.equal(loaded.checklist.records[0].attendance, 'late');
  assert.equal(s2.listDraftKeys(scope).has(sessionDraftKey(target)), true);

  // Clearing only lesson keeps checklist draft intact
  s2.clearDraft(scope, target, 'lesson');
  const partial = s2.loadDraft(scope, target);
  assert.equal(partial.lesson, undefined);
  assert.equal(partial.checklist.records.length, 1);

  // Clearing checklist removes entire entry
  s2.clearDraft(scope, target, 'checklist');
  assert.equal(s2.loadDraft(scope, target), null);
});

test('draftStore isolates scopes strictly and clears on explicit sign-out', () => {
  const storage = memoryStorage();
  const store = createDraftStore({storage, now: () => 1_700_000_000_000});
  const scopeA = draftScopeFor({uid: 'alice'});
  const scopeB = draftScopeFor({uid: 'bob'});
  const target = {classId: '10_A', date: '2026-12-06'};

  store.saveDraft(scopeA, target, {lesson: {notes: 'Alice private draft'}});
  assert.equal(store.loadDraft(scopeB, target), null);

  store.clearScopeDrafts(scopeA);
  assert.equal(store.loadDraft(scopeA, target), null);
  assert.equal(store.listDraftKeys(scopeA).size, 0);
});

test('draftStore prunes drafts older than 14 days and evicts oldest on QuotaExceededError', () => {
  const storage = memoryStorage();
  let t = 1_700_000_000_000;
  const store = createDraftStore({storage, now: () => t});
  const scope = draftScopeFor({uid: 'teacher-ttl'});

  store.saveDraft(scope, {classId: '8_A', date: '2026-11-01'}, {lesson: {notes: 'Old draft'}});
  t += 15 * 24 * 60 * 60 * 1000; // advance 15 days
  assert.equal(store.loadDraft(scope, {classId: '8_A', date: '2026-11-01'}), null);

  // Quota eviction keeps newest entry
  const tinyStorage = memoryStorage({maxBytes: 220});
  const errors = [];
  const qStore = createDraftStore({storage: tinyStorage, now: () => ++t, onError: (e) => errors.push(e)});
  qStore.saveDraft(scope, {classId: '8_A', date: '2026-12-01'}, {lesson: {notes: 'A'.repeat(60)}});
  qStore.saveDraft(scope, {classId: '8_A', date: '2026-12-02'}, {lesson: {notes: 'B'.repeat(60)}});
  qStore.saveDraft(scope, {classId: '8_A', date: '2026-12-03'}, {lesson: {notes: 'C'.repeat(60)}});
  assert.ok(qStore.loadDraft(scope, {classId: '8_A', date: '2026-12-03'}), 'newest draft should survive eviction');
  assert.equal(errors.length, 0);
});
