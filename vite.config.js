import { defineConfig } from 'vite';
import {createTimetableApi} from './server/timetable-api.mjs';
import {createSchoolApi} from './server/school-api.mjs';
for(const file of ['.env.local','.env.server']){try{process.loadEnvFile(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
export default defineConfig({base:'./',server:{fs:{deny:['.env*','**/.env*','**/server/**','**/.git/**','**/firebase-service-account*.json','**/*firebase-adminsdk*.json']}},plugins:[{
  name:'dashboard-server-apis',
  configureServer(server){server.middlewares.use(createSchoolApi());server.middlewares.use(createTimetableApi());},
  configurePreviewServer(server){server.middlewares.use(createSchoolApi());server.middlewares.use(createTimetableApi());}
}],build:{rollupOptions:{input:{dashboard:'index.html',analysis:'analysis.html',astryx:'astryx.html',astryxAnalysis:'astryx-analysis.html',designSystem:'design-system.html',newUi:'new-ui.html'}}}});
