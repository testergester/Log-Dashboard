// Client transport for School-Managed Mode (/api/school/*).
import * as fb from './firebase-client.js';
import { recordError, recordStep } from './crash-log.js';

const MODE_KEY = 'dashfirebase.workspaceMode';

export function getPreferredMode() {
  try { return sessionStorage.getItem(MODE_KEY) || 'independent'; }
  catch { return 'independent'; }
}

export function setPreferredMode(mode) {
  try {
    if (!mode) sessionStorage.removeItem(MODE_KEY);
    else sessionStorage.setItem(MODE_KEY, mode);
  } catch { /* ignore storage errors */ }
}

async function apiPost(action, body = {}, requireAuth = true) {
  const started = Date.now();
  recordStep('request-start', { action: 'school:' + action });
  const headers = { 'Content-Type': 'application/json' };
  if (requireAuth) {
    const token = await fb.getIdToken();
    headers.Authorization = 'Bearer ' + token;
  }
  try {
    const resp = await fetch(`/api/school/${action}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(json.error || 'School request failed.');
      err.status = resp.status;
      if (json.code) err.code = json.code;
      throw err;
    }
    recordStep('request-success', { action: 'school:' + action, durationMs: Date.now() - started });
    return json;
  } catch (err) {
    recordError(err, { kind: 'request', action: 'school:' + action, durationMs: Date.now() - started });
    throw err;
  }
}

export async function usernameLogin({ schoolNumber, city, username, password }) {
  const res = await apiPost('username-login', { schoolNumber, city, username, password }, false);
  setPreferredMode('school');
  await fb.loginWithCustomToken(res.customToken);
  return res;
}

export async function activateTeacher(newPassword) {
  await fb.changeCurrentPassword(newPassword);
  return apiPost('activate', {});
}

export const me = () => apiPost('me', {});
export const registerSchool = data => apiPost('register', data);
export const snapshot = () => apiPost('snapshot', {});
export const saveSettings = data => apiPost('settings', data);
export const createTeacher = data => apiPost('teacher-create', data);
export const updateTeacher = data => apiPost('teacher-update', data);
export const resetTeacherPassword = data => apiPost('teacher-reset', data);
export const saveSchoolClass = data => apiPost('class-save', data);
export const assignTeacher = data => apiPost('assign', data);
export const studentsBatch = data => apiPost('students-batch', data);
export const renameStudent = data => apiPost('student-rename', data);
export const reviewJournalImport = data => apiPost('journal-import-review', data);
export const importJournalStudents = data => apiPost('students-import-journal', data);
export const groupStudent = data => apiPost('student-group', data);
export const requestTransfer = data => apiPost('transfer-request', data);
export const decideTransfer = data => apiPost('transfer-decide', data);
export const transferStudentClass = data => apiPost('student-transfer-class', data);
export const listAuditLog = data => apiPost('audit-log', data);
export const wholeClassReport = data => apiPost('whole-class-report', data);
export const mutate = (action, fields = {}) => apiPost('mutate', { action, fields });
