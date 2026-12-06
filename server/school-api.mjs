// Node HTTP middleware for /api/school/* using firebase-admin on the DashFirebase project.
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { readFileSync } from 'node:fs';
import { HttpError } from './school-policy.mjs';
import { SchoolService } from './school-service.mjs';

function loadServiceAccount(env) {
  const raw = String(env.FIREBASE_SERVICE_ACCOUNT || env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (!raw) return null;
  try {
    if (raw.startsWith('{')) return JSON.parse(raw);
    return JSON.parse(readFileSync(raw, 'utf8'));
  } catch (err) {
    throw new HttpError(503, `Could not load FIREBASE_SERVICE_ACCOUNT (${err?.code === 'ENOENT' ? 'file not found' : 'invalid JSON'}).`);
  }
}

function createAdminAdapter(env, fetchImpl = fetch) {
  const isEmulator = env.VITE_USE_FIREBASE_EMULATORS === 'true' && env.NODE_ENV !== 'production';
  const projectId = isEmulator ? 'demo-dashfirebase' : (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID);
  const databaseURL = isEmulator
    ? 'http://127.0.0.1:9000/?ns=demo-dashfirebase-default-rtdb'
    : (env.FIREBASE_DATABASE_URL || env.VITE_FIREBASE_DATABASE_URL);
  const apiKey = isEmulator ? 'demo-api-key' : (env.FIREBASE_API_KEY || env.VITE_FIREBASE_API_KEY);

  let appInstance = null;
  function ensureApp() {
    if (appInstance) return appInstance;
    if (!projectId || !databaseURL) throw new HttpError(503, 'School server Firebase configuration is missing.');
    const name = 'school-' + projectId;
    const existing = getApps().find(a => a.name === name);
    if (existing) { appInstance = existing; return existing; }
    const sa = loadServiceAccount(env);
    if (!isEmulator && !sa) throw new HttpError(503, 'Set FIREBASE_SERVICE_ACCOUNT on the server to enable School-Managed Mode.');
    appInstance = initializeApp({
      ...(sa ? { credential: cert(sa) } : {}),
      projectId,
      databaseURL,
    }, name);
    return appInstance;
  }

  const root = 'teachingDashboard/v1/';
  return {
    async verifyIdToken(token) {
      const app = ensureApp();
      const decoded = await getAuth(app).verifyIdToken(token);
      return {
        uid: decoded.uid,
        email: decoded.email || '',
        name: decoded.name || decoded.email || 'User',
        signInProvider: decoded.firebase?.sign_in_provider,
        schoolId: decoded.schoolId,
        role: decoded.role,
        passwordEpoch: decoded.passwordEpoch,
      };
    },
    async get(path) {
      const snap = await getDatabase(ensureApp()).ref(root + path).get();
      return snap.exists() ? snap.val() : null;
    },
    async set(path, value) {
      await getDatabase(ensureApp()).ref(root + path).set(value);
    },
    async update(map) {
      const prefixed = Object.fromEntries(Object.entries(map).map(([k, v]) => [root + k, v]));
      await getDatabase(ensureApp()).ref().update(prefixed);
    },
    async createAuthUser({ email, password, displayName }) {
      const user = await getAuth(ensureApp()).createUser({ email, password, displayName });
      return user.uid;
    },
    async updateAuthPassword(uid, password) {
      await getAuth(ensureApp()).updateUser(uid, { password });
    },
    async createCustomToken(uid, claims) {
      return getAuth(ensureApp()).createCustomToken(uid, claims);
    },
    async verifyPassword(email, password) {
      const base = isEmulator
        ? 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1'
        : 'https://identitytoolkit.googleapis.com/v1';
      const resp = await fetchImpl(`${base}/accounts:signInWithPassword?key=${encodeURIComponent(apiKey || 'demo-api-key')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.localId) return null;
      return json.localId;
    },
  };
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512 * 1024) throw new HttpError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON body.'); }
}

export function createSchoolApi({ env = process.env, adapter, fetchImpl = fetch, onError = null } = {}) {
  const store = adapter || createAdminAdapter(env, fetchImpl);

  return async function schoolApiMiddleware(req, res, next) {
    const pathname = (req.url || '').split('?')[0];
    if (!pathname.startsWith('/api/school/')) {
      if (next) return next();
      res.writeHead(404).end();
      return;
    }

    const send = (status, payload) => {
      if (!res.destroyed) {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify(payload));
      }
    };

    try {
      if (req.method !== 'POST') throw new HttpError(405, 'Use POST for school API requests.');
      const allowedOrigin = env.APP_ORIGIN || ('http://' + req.headers.host);
      if (req.headers.origin && req.headers.origin !== allowedOrigin) {
        throw new HttpError(403, 'Open this workspace from the authorized origin.');
      }
      if (!req.headers['content-type']?.startsWith('application/json')) {
        throw new HttpError(415, 'Send JSON requests.');
      }

      const action = pathname.slice('/api/school/'.length);
      const body = await readJsonBody(req);

      // Public endpoint: Managed Teacher username + password -> custom token
      if (action === 'username-login') {
        const service = new SchoolService(store, null);
        return send(200, await service.usernameLogin(body));
      }

      // All other endpoints require a verified Firebase ID token
      const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      if (!token) throw new HttpError(401, 'Sign in to continue.');
      let identity;
      try { identity = await store.verifyIdToken(token); }
      catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(401, 'Your session expired. Please sign in again.'); }

      const service = new SchoolService(store, identity);
      const routes = {
        me: () => service.me(),
        register: () => service.registerSchool(body),
        activate: () => service.activateTeacher(),
        snapshot: () => service.snapshot(),
        settings: () => service.saveSchoolSettings(body),
        'teacher-create': () => service.createTeacher(body),
        'teacher-update': () => service.updateTeacher(body),
        'teacher-reset': () => service.resetTeacherPassword(body),
        'class-save': () => service.saveSchoolClass(body),
        assign: () => service.assignTeacher(body),
        'students-batch': () => service.studentsBatch(body),
        'student-rename': () => service.renameStudent(body),
        'journal-import-review': () => service.reviewJournalImport(body),
        'students-import-journal': () => service.importJournalStudents(body),
        'student-group': () => service.groupStudent(body),
        'transfer-request': () => service.requestTransfer(body),
        'transfer-decide': () => service.decideTransfer(body),
        'student-transfer-class': () => service.transferStudentClass(body),
        'audit-log': () => service.listAuditLog(body),
        'whole-class-report': () => service.wholeClassReport(body),
        mutate: () => service.mutate(body.action, body.fields || {}),
      };
      if (!routes[action]) throw new HttpError(404, 'Unknown school operation.');
      send(200, await routes[action]());
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status >= 500) {
        onError?.(error, { route: pathname, method: req.method, status, kind: 'server' });
      }
      send(status, {
        error: status === 500 ? 'School workspace request failed. Please try again.' : error.message,
        ...(error?.code ? { code: error.code } : {}),
      });
    }
  };
}
