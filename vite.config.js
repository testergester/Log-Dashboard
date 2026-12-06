import { defineConfig } from 'vite';
import {createErrorMonitor} from './server/error-monitor.mjs';
import {createTimetableApi} from './server/timetable-api.mjs';
import {createSchoolApi} from './server/school-api.mjs';
for(const file of ['.env.local','.env.server']){try{process.loadEnvFile(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
const errorMonitor=createErrorMonitor();
export default defineConfig({base:'./',server:{fs:{deny:['.env*','**/.env*','**/server/**','**/.git/**','**/firebase-service-account*.json','**/*firebase-adminsdk*.json']}},plugins:[{
  name:'dashboard-server-apis',
  configureServer(server){server.middlewares.use(errorMonitor.middleware);server.middlewares.use(createSchoolApi({onError:errorMonitor.reportServerError}));server.middlewares.use(createTimetableApi({onError:errorMonitor.reportServerError}));},
  configurePreviewServer(server){server.middlewares.use(errorMonitor.middleware);server.middlewares.use(createSchoolApi({onError:errorMonitor.reportServerError}));server.middlewares.use(createTimetableApi({onError:errorMonitor.reportServerError}));}
}],build:{rollupOptions:{input:{main:'index.html',classic:'classic.html',analysis:'analysis.html'}}}});
