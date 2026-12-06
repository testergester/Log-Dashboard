import { defineConfig } from 'vite';
import { createErrorMonitor } from './server/error-monitor.mjs';
import { createTimetableApi } from './server/timetable-api.mjs';
import { createSchoolApi } from './server/school-api.mjs';

for (const file of ['.env.local', '.env.server']) {
  try { process.loadEnvFile(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

const errorMonitor = createErrorMonitor();

function manualChunks(id) {
  if (id.includes('node_modules')) {
    if (/[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
    if (id.includes('@firebase/auth') || id.includes('firebase/auth')) return 'vendor-firebase-auth';
    if (id.includes('@firebase/') || id.includes('firebase/') || id.includes('/idb/')) return 'vendor-firebase-db';
    return 'vendor-misc';
  }
  if (id.includes('/src/design-system/')) return 'design-system';
  return undefined;
}

export default defineConfig({
  base: './',
  server: {
    fs: {
      deny: ['.env*', '**/.env*', '**/server/**', '**/.git/**', '**/firebase-service-account*.json', '**/*firebase-adminsdk*.json'],
    },
  },
  plugins: [{
    name: 'dashboard-server-apis',
    configureServer(server) {
      server.middlewares.use(errorMonitor.middleware);
      server.middlewares.use(createSchoolApi({ onError: errorMonitor.reportServerError }));
      server.middlewares.use(createTimetableApi({ onError: errorMonitor.reportServerError }));
    },
    configurePreviewServer(server) {
      server.middlewares.use(errorMonitor.middleware);
      server.middlewares.use(createSchoolApi({ onError: errorMonitor.reportServerError }));
      server.middlewares.use(createTimetableApi({ onError: errorMonitor.reportServerError }));
    },
  }],
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        classic: 'classic.html',
        analysis: 'analysis.html',
      },
      output: {
        manualChunks,
      },
    },
  },
});
