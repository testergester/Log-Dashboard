// Pure domain operations. Firebase transport and UI stay outside this module.
import {studentIdentity} from './student-import-model.js';
import {DEFAULT_GRADING_POLICY, DEFAULT_BELL_SCHEDULE, normalizePolicy, normalizeBellSchedule, isNumericScore} from './grading-rules.js';
export const SECTIONS = ['timetable','students','classStudents','lessonLogs','attendanceChecklists','archivedStudents','archivedLessonLogs','gradingSettings','assessments','termFormative','archivedAssessments','auditLog'];
export const key = id => 'k' + Array.from(new TextEncoder().encode(String(id)), b => b.toString(16).padStart(2,'0')).join('');
export const normalizeSessionKey = raw => {
  if (raw === null || raw === undefined || raw === '' || raw === '1') return '';
  const s = String(raw).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s || s === '1') return '';
  if (s.length > 12) fail('Invalid session key.');
  return s;
};
export const meetingKey = (classId, date, sessionKey = '') => {
  const sk = normalizeSessionKey(sessionKey);
  return key(classId) + '_' + date + (sk ? '_' + sk : '');
};
export const termKey = (classId,academicYear,term) => `${key(classId)}_${String(academicYear).replace(/[^0-9-]/g,'')}_t${Number(term)}`;
const values = value => Object.values(value || {});
const fail = message => { throw new Error(message); };
const text = (v,label,max=120,required=true) => {
  const s=String(v ?? '').trim();
  if ((required && !s) || s.length>max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) fail('Invalid '+label+'.');
  return s;
};
export const dateValue = v => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || new Date(v+'T12:00:00Z').toISOString().slice(0,10)!==v) fail('Invalid lesson date.');
  return v;
};
const time = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : fail('Time must use HH:MM.');
const must = (v,message) => v || fail(message);
export const enrolledOn = (e,date) => e.joinedOn<=date && (!e.leftOn || date<e.leftOn);
export function findFreeMeetingSlot(timetable={}) {
  const active = values(timetable).filter(c => c && c.active && c.scheduled !== false);
  const toClock = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const overlaps = (day, start, end) => active.some(c =>
    values(c.meetings).some(m => Number(m.weekday) === day && start < m.end && end > m.start)
  );
  for (let day = 1; day <= 7; day++) {
    for (let startM = 8 * 60; startM + 45 <= 22 * 60; startM += 50) {
      const start = toClock(startM), end = toClock(startM + 45);
      if (!overlaps(day, start, end)) return { weekday: day, start, end, room: '' };
    }
    for (let startM = 7 * 60; startM + 30 <= 23 * 60; startM += 30) {
      const start = toClock(startM), end = toClock(startM + 30);
      if (!overlaps(day, start, end)) return { weekday: day, start, end, room: '' };
    }
  }
  fail('No free weekly timetable slot is available. Edit or archive an existing class first.');
}
const CLASS_COLOR_RE = /^(?:blue|pink|green|orange|red|violet|gold|#[0-9a-f]{6})$/i;
function normalizeClassColorField(raw) {
  if (raw === null || raw === '') return null;
  const s = String(raw || '').trim().toLowerCase();
  if (!CLASS_COLOR_RE.test(s)) fail('Invalid class color.');
  return s;
}
function normalizeJournalDateField(raw) {
  if (raw === null || raw === '') return null;
  return dateValue(String(raw || '').trim());
}
function normalizeSubjectGroups(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const id = String(k || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    const num = Number(v);
    if (id && (num === 1 || num === 2)) out[id] = num;
  }
  return Object.keys(out).length ? out : null;
}
function unpackAssessment(a) {
  const parts = Array.isArray(a.parts)
    ? a.parts
    : Object.entries(a.parts || {}).sort((x, y) => Number(x[0]) - Number(y[0])).map(([, p]) => p);
  const marks = {};
  for (const entry of values(a.marks)) {
    if (!entry?.studentId) continue;
    const arr = Array.from({ length: parts.length }, (_, idx) => {
      const val = entry.scores?.[idx] ?? entry.scores?.[String(idx)];
      return typeof val === 'number' && Number.isFinite(val) ? val : null;
    });
    marks[entry.studentId] = arr;
  }
  return { ...a, parts, marks };
}
export function dashboardData(db={}) {
  const checklists=values(db.attendanceChecklists).map(c=>({...c,date:c.lessonDate,sessionKey:c.sessionKey||'',records:values(c.records),recordCount:values(c.records).length,storage:'firebase-v1'}));
  const rawSettings = db.gradingSettings?.current || null;
  const bell = normalizeBellSchedule(rawSettings || DEFAULT_BELL_SCHEDULE);
  const gradingSettings = {
    ...normalizePolicy(rawSettings || DEFAULT_GRADING_POLICY),
    ...bell,
    currentTerm: rawSettings?.currentTerm || 1,
    academicYear: rawSettings?.academicYear || '2026-2027',
    schoolName: rawSettings?.schoolName || '',
    teacherName: rawSettings?.teacherName || '',
    classOverrides: rawSettings?.classOverrides || {},
    revision: rawSettings?.revision || 0,
    updatedAt: rawSettings?.updatedAt || null,
  };
  const assessments = values(db.assessments).map(unpackAssessment);
  const archivedAssessments = values(db.archivedAssessments).map(unpackAssessment);
  const termFormative = values(db.termFormative).map(tf => ({
    ...tf,
    scores: Object.fromEntries(values(tf.records).filter(r => r?.studentId && typeof r.score === 'number').map(r => [r.studentId, r.score])),
  }));
  const logs = values(db.lessonLogs).map(l => ({ ...l, sessionKey: l.sessionKey || '' }));
  const archivedLogs = values(db.archivedLessonLogs).map(l => ({ ...l, sessionKey: l.sessionKey || '' }));
  const auditLog = values(db.auditLog).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return {classes:values(db.timetable),students:values(db.students),enrollments:values(db.classStudents),logs,archivedStudents:values(db.archivedStudents),archivedLogs,
    checklists,studentRecords:checklists.flatMap(c=>c.records.map(r=>({...r,classId:c.classId,date:c.date,sessionKey:c.sessionKey||'',updatedAt:c.updatedAt}))),
    gradingSettings,assessments,archivedAssessments,termFormative,auditLog,
    timezone:'Asia/Tashkent',meetingScheduleVersion:2,studentArchiveVersion:1,extendedAttendanceVersion:1,lessonDetailsVersion:1,gradingVersion:1};
}
export function mutation(db,action,f,ctx) {
  const {uuid,today,timestamp}=ctx, changes={};
  const actor = {
    uid: String(ctx.actor?.uid || 'local').slice(0, 128),
    name: String(ctx.actor?.name || ctx.actor?.email || 'Teacher').trim().slice(0, 120) || 'Teacher',
  };
  const put=(section,id,value)=>{changes[section+'/'+id]=value;return value;};
  const appendAudit = ({ action: auditAction, entity, targetId, classId = '', summary, diff = '' }) => {
    const id = uuid();
    const safeSummary = String(summary || auditAction).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 300) || auditAction;
    const safeDiff = String(diff || '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 2000);
    return put('auditLog', id, {
      id,
      actorUid: actor.uid,
      actorName: actor.name,
      action: String(auditAction).slice(0, 60),
      entity: String(entity).slice(0, 40),
      targetId: String(targetId || '').slice(0, 200),
      ...(classId ? { classId: String(classId).slice(0, 80) } : {}),
      summary: safeSummary,
      ...(safeDiff ? { diff: safeDiff } : {}),
      createdAt: timestamp,
    });
  };
  const slotForDate = (c, date, sessionKey = '') => {
    const day = (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1;
    const daySlots = values(c.meetings).filter(m => Number(m.weekday) === day).sort((a, b) => String(a.start).localeCompare(String(b.start)));
    if (!daySlots.length) return c;
    if (!sessionKey) return daySlots[0];
    const byTime = daySlots.find(m => String(m.start || '').replace(':', '') === sessionKey);
    if (byTime) return byTime;
    const idx = Number(sessionKey);
    if (Number.isInteger(idx) && idx >= 1 && idx <= daySlots.length) return daySlots[idx - 1];
    return daySlots[0];
  };
  const stamp=old=>({revision:(old?.revision || 0)+1,updatedAt:timestamp});
  const getClass=id=>must(db.timetable?.[key(id)],'Class no longer exists. Refresh your records.');
  const enrollment=(classId,studentId,active)=>{
    const c=getClass(classId),s=must(db.students?.[key(studentId)],'Student no longer exists.');
    if(!c.active || (active && s.officialGroupId!==classId)) fail('Choose the student’s active official group.');
    const old=values(db.classStudents).find(e=>e.classId===classId && e.studentId===studentId && e.active);
    if(active && old) return old;
    if(!active && !old) fail('Student is not enrolled.');
    const id=old?.id || uuid();
    return put('classStudents',id,{id,classId,classKey:key(classId),studentId,studentKey:key(studentId),joinedOn:old?.joinedOn || today,leftOn:active?'':today,active,...stamp(old)});
  };
  let result;
  if(action==='importTimetable') {
    if(!Array.isArray(f.classes)||!f.classes.length||f.classes.length>100) fail('Choose 1–100 classes to import.');
    const allowUpdate=Boolean(f.allowUpdate);
    const staged={...db,timetable:{...db.timetable}};
    if(allowUpdate){
      const updatingIds=new Set(f.classes.map(item=>item.id).filter(Boolean));
      for(const cid of updatingIds){
        const ck=key(cid),existing=staged.timetable?.[ck];
        if(existing&&existing.active) staged.timetable[ck]={...existing,meetings:{}};
      }
    }
    for(const item of f.classes){
      if(item.id && !allowUpdate) fail('Timetable import can only add new classes.');
      const out=mutation(staged,'saveClass',{class:item},ctx);
      Object.assign(changes,out.changes);
      staged.timetable[key(out.result.id)]=out.result;
    }
    result='reload';
  } else if(action==='saveClass') {
    const i=f.class || {},id=i.id || i.requestedId || uuid();
    if(!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/.test(id)) fail('Invalid group ID.');
    const old=db.timetable?.[key(id)];
    if(i.id ? !old || !old.active : Boolean(old)) fail('Class ID is unavailable.');
    const rows=[{weekday:i.weekday,start:i.start,end:i.end,room:i.room},...(i.meetings || [])];
    if(rows.length>28) fail('A class can have at most 28 weekly meetings.');
    const normalizedRows=rows.map(m=>{
      const day=Number(m.weekday); if(!Number.isInteger(day)||day<1||day>7) fail('Invalid weekday.');
      const start=time(m.start),end=time(m.end); if(start>=end) fail('End time must be after start time.');
      return {weekday:day,start,end,room:text(m.room,'room',120,false)};
    }).sort((a,b)=>a.weekday-b.weekday||a.start.localeCompare(b.start));
    for(let a=0;a<normalizedRows.length;a++){
      for(let b=a+1;b<normalizedRows.length;b++){
        if(normalizedRows[a].weekday===normalizedRows[b].weekday&&normalizedRows[a].start<normalizedRows[b].end&&normalizedRows[a].end>normalizedRows[b].start){
          fail((i.name||id)+': two meetings on the same weekday cannot overlap.');
        }
      }
    }
    const meetings={};
    const daySeen=new Set();
    for(const m of normalizedRows){
      const slotKey=daySeen.has(m.weekday)?`${m.weekday}_${m.start.replace(':','')}`:String(m.weekday);
      daySeen.add(m.weekday);
      meetings[slotKey]=m;
    }
    for(const c of values(db.timetable).filter(c=>c.id!==id&&c.active&&c.scheduled!==false))
      for(const m of values(meetings)) for(const other of values(c.meetings))
        if(m.weekday===other.weekday&&m.start<other.end&&m.end>other.start) fail('A meeting overlaps with '+c.name+'.');
    const first=meetings[String(Number(i.weekday))] || normalizedRows[0];
    const activityType=['regular','eca','master_class','fakultativ'].includes(i.activityType)?i.activityType:(old?.activityType||'regular');
    const subgroup=i.subgroup===1||i.subgroup===2?i.subgroup:(i.subgroup===null?null:(old?.subgroup||null));
    const color=i.color!==undefined?normalizeClassColorField(i.color):(old?.color||null);
    const journalDate=i.journalDate!==undefined?normalizeJournalDateField(i.journalDate):(old?.journalDate||null);
    result=put('timetable',key(id),{id,name:text(i.name,'class name'),subject:text(i.subject,'subject'),...first,meetings,active:true,...(activityType!=='regular'?{activityType}:{}),...(subgroup?{subgroup}:{}),...(color?{color}:{}),...(journalDate?{journalDate}:{}),...stamp(old)});
  } else if(action==='clearTimetable') {
    const activeScheduled=values(db.timetable).filter(c=>c&&c.active&&c.scheduled!==false);
    if(!activeScheduled.length) fail('There are no scheduled classes to clear.');
    for(const old of activeScheduled){
      put('timetable',key(old.id),{...old,scheduled:false,...stamp(old)});
    }
    result='reload';
  } else if(action==='archiveClass'||action==='restoreClass') {
    const old=getClass(f.classId);
    if(action==='restoreClass'&&old.scheduled!==false)for(const c of values(db.timetable).filter(c=>c.id!==old.id&&c.active&&c.scheduled!==false))for(const m of values(old.meetings))for(const other of values(c.meetings))if(m.weekday===other.weekday&&m.start<other.end&&m.end>other.start)fail('A meeting overlaps with '+c.name+'. Edit the active class before restoring.');
    result=put('timetable',key(old.id),{...old,active:action==='restoreClass',...stamp(old)});
    if(action==='archiveClass'){
      for(const s of values(db.students).filter(s=>s&&s.officialGroupId===old.id)){
        const sk=key(s.id);
        if(db.archivedStudents?.[sk]) continue;
        put('archivedStudents',sk,{...s,groups:[{groupId:s.officialGroupId,roles:['official']}],ids:[s.id],removedOn:today,...stamp(s)});
        put('students',sk,null);
        values(db.classStudents).filter(e=>e.studentId===s.id&&e.active).forEach(e=>put('classStudents',e.id,{...e,active:false,leftOn:today,...stamp(e)}));
      }
    }
    result={...result,archived:!result.active};
  } else if(action==='deleteClass') {
    const old=getClass(f.classId);
    if(old.active) fail('Archive the group before permanently deleting it.');
    const ck=key(old.id);
    put('timetable',ck,null);
    const belongs=r=>r&&(r.classId===old.id||r.officialGroupId===old.id||r.classKey===ck);
    for(const section of ['students','archivedStudents','classStudents','lessonLogs','archivedLessonLogs','attendanceChecklists','assessments','archivedAssessments','termFormative']){
      for(const [recKey,rec] of Object.entries(db[section]||{})){
        if(belongs(rec)) put(section,recKey,null);
      }
    }
    if(db.gradingSettings?.current?.classOverrides?.[ck]){
      const cur=db.gradingSettings.current;
      const nextOverrides={...cur.classOverrides};
      delete nextOverrides[ck];
      const {classOverrides:_drop,...rest}=cur;
      put('gradingSettings','current',{...rest,...(Object.keys(nextOverrides).length?{classOverrides:nextOverrides}:{}),...stamp(cur)});
    }
    result='reload';
  } else if(action==='bulkDeleteClasses') {
    const ids=Array.isArray(f.classIds)?[...new Set(f.classIds)]:[];
    if(!ids.length) fail('Select at least one archived class.');
    const staged=structuredClone(db);
    let deleted=0;
    for(const cid of ids){
      const old=staged.timetable?.[key(cid)];
      if(!old) continue;
      if(old.active) fail('Archive the group before permanently deleting it.');
      const out=mutation(staged,'deleteClass',{classId:cid},ctx);
      Object.assign(changes,out.changes);
      for(const [path,value] of Object.entries(out.changes)){
        const [section,id]=path.split('/');
        staged[section]??={};
        if(value===null) delete staged[section][id];
        else staged[section][id]=value;
      }
      deleted++;
    }
    if(!deleted) fail('No archived classes found to delete.');
    result='reload';
  } else if(action==='bulkArchiveClasses'||action==='bulkRestoreClasses') {
    const ids=Array.isArray(f.classIds)?[...new Set(f.classIds)]:[];
    if(!ids.length) fail('Select at least one group.');
    const staged={...db,timetable:{...db.timetable},students:{...db.students},archivedStudents:{...db.archivedStudents},classStudents:{...db.classStudents}};
    const sub=action==='bulkArchiveClasses'?'archiveClass':'restoreClass';
    for(const cid of ids){
      const old=staged.timetable?.[key(cid)];
      if(!old) continue;
      if((sub==='archiveClass'&&!old.active)||(sub==='restoreClass'&&old.active)) continue;
      const out=mutation(staged,sub,{classId:cid},ctx);
      Object.assign(changes,out.changes);
      for(const [path,value] of Object.entries(out.changes)){
        const [section,id]=path.split('/');
        staged[section]??={};
        if(value===null) delete staged[section][id];
        else staged[section][id]=value;
      }
    }
    result='reload';
  } else if(action==='bulkSetClassRoom') {
    const ids=Array.isArray(f.classIds)?[...new Set(f.classIds)]:[];
    if(!ids.length) fail('Select at least one group.');
    const room=text(f.room??'','room',120,false);
    for(const cid of ids){
      const old=db.timetable?.[key(cid)];
      if(!old) continue;
      const meetings=Object.fromEntries(
        Object.entries(old.meetings||{}).map(([day,m])=>[day,{...m,room}])
      );
      put('timetable',key(old.id),{...old,room,meetings,...stamp(old)});
    }
    result='reload';
  } else if(action==='importStudents') {
    if(!Array.isArray(f.students)||!f.students.length||f.students.length>500)fail('Choose 1–500 students to import.');
    const staged={...db,students:{...db.students},classStudents:{...db.classStudents}};
    const existingKeys=new Set();
    for(const s of [...values(db.students),...values(db.archivedStudents)]){
      if(s.sourceName) existingKeys.add(studentIdentity(s.sourceName,s.officialGroupId));
      existingKeys.add(studentIdentity(s.name,s.officialGroupId));
    }
    const seen=new Set(existingKeys);
    for(const item of f.students){
      const name=text(item.name,'student name',150),c=getClass(item.classId);
      const sourceName=item.sourceName!==undefined&&item.sourceName!==null&&String(item.sourceName).trim()!==''
        ? text(item.sourceName,'original student name',150)
        : '';
      if(/[\r\n\t]/.test(name)||(sourceName&&/[\r\n\t]/.test(sourceName)))fail('Student names must use one line.');
      if(!c.active)fail('Choose an active class for every student.');
      const matchKey=studentIdentity(sourceName||name,c.id);
      if(item.allowNamesake){
        if(existingKeys.has(matchKey))continue;
      } else {
        if(seen.has(matchKey))continue;
      }
      const subjectGroups=normalizeSubjectGroups(item.subjectGroups);
      const joinedOn=item.joinedOn||f.joinedOn?dateValue(item.joinedOn||f.joinedOn):today;
      const out=mutation(staged,'saveStudent',{student:{name,...(sourceName?{sourceName}:{}),...(subjectGroups?{subjectGroups}:{}),classId:c.id,joinedOn}},ctx);
      Object.assign(changes,out.changes);
      for(const [path,value]of Object.entries(out.changes)){const [section,id]=path.split('/');staged[section][id]=value;}
      seen.add(matchKey);
    }
    result='reload';
  } else if(action==='importJournal') {
    const rawStudents=Array.isArray(f.students)?f.students:[];
    if(!rawStudents.length||rawStudents.length>100)fail('Import 1–100 students per journal file.');
    const staged={...db,timetable:{...db.timetable},students:{...db.students},classStudents:{...db.classStudents}};
    const requestedClassId=text(f.classId,'class ID',80);
    const exportDate=f.exportDate?normalizeJournalDateField(f.exportDate):null;
    let targetClass=staged.timetable?.[key(requestedClassId)];
    let createdClass=false;
    if(!targetClass){
      if(f.createClassIfMissing===false)fail('Class no longer exists. Refresh your records.');
      const slot=findFreeMeetingSlot(staged.timetable);
      const clsName=text(f.className||requestedClassId,'class name',120);
      const clsSubject=text(f.subject||'English','subject',120);
      const clsOut=mutation(staged,'saveClass',{class:{requestedId:requestedClassId,name:clsName,subject:clsSubject,...(exportDate?{journalDate:exportDate}:{}),...slot}},ctx);
      Object.assign(changes,clsOut.changes);
      targetClass=clsOut.result;
      staged.timetable[key(targetClass.id)]=targetClass;
      createdClass=true;
    } else if(!targetClass.active){
      fail('Destination class is archived. Restore it from Settings first.');
    } else if(exportDate && targetClass.journalDate!==exportDate){
      const updated={...targetClass,journalDate:exportDate,...stamp(targetClass)};
      put('timetable',key(targetClass.id),updated);
      targetClass=updated;
      staged.timetable[key(targetClass.id)]=updated;
    }
    const existingKeys=new Set();
    for(const s of [...values(db.students),...values(db.archivedStudents)]){
      if(s.officialGroupId!==targetClass.id)continue;
      if(s.sourceName)existingKeys.add(studentIdentity(s.sourceName,targetClass.id));
      existingKeys.add(studentIdentity(s.name,targetClass.id));
    }
    const groupNum=f.group===1||f.group===2?f.group:null;
    const subjId=f.subjectId?String(f.subjectId).trim().toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,''):'';
    const subjectGroups=groupNum&&subjId?{[subjId]:groupNum}:null;
    let count=0,skipped=0;
    const seen=new Set(existingKeys);
    for(const item of rawStudents){
      const name=text(item.name??item.displayName,'student name',150);
      const sourceName=text(item.sourceName??name,'original student name',150);
      if(/[\r\n\t]/.test(name)||/[\r\n\t]/.test(sourceName))fail('Student names must use one line.');
      const matchKey=studentIdentity(sourceName,targetClass.id);
      if(f.confirmRepeatedNames){
        if(existingKeys.has(matchKey)){skipped++;continue;}
      } else {
        if(seen.has(matchKey)){skipped++;continue;}
      }
      const joinedOn=item.joinedOn||f.joinedOn?dateValue(item.joinedOn||f.joinedOn):today;
      const out=mutation(staged,'saveStudent',{student:{name,sourceName,...(subjectGroups?{subjectGroups}:{}),classId:targetClass.id,joinedOn}},ctx);
      Object.assign(changes,out.changes);
      for(const [path,value]of Object.entries(out.changes)){const [section,id]=path.split('/');staged[section][id]=value;}
      seen.add(matchKey);
      count++;
    }
    result={createdClass,classId:targetClass.id,className:targetClass.name,count,skipped};
  } else if(action==='saveStudent') {
    const i=f.student || {},old=i.id?must(db.students?.[key(i.id)],'Student no longer exists.'):null;
    const group=old?.officialGroupId || i.classId,c=getClass(group);
    if(!c.active || (old&&i.classId&&i.classId!==group)) fail('Official group cannot be changed.');
    const id=old?.id || 'ST-'+group.replace(/[^a-zA-Z0-9_-]/g,'-')+'-'+uuid().replaceAll('-','').slice(0,8);
    if(!old&&(db.students?.[key(id)]||db.archivedStudents?.[key(id)])) fail('Student ID already exists. Try again.');
    const resolvedSourceName=old?.sourceName
      ? old.sourceName
      : (i.sourceName!==undefined&&i.sourceName!==null&&String(i.sourceName).trim()!=='' ? text(i.sourceName,'original student name',150) : '');
    const resolvedSubjectGroups=i.subjectGroups!==undefined
      ? normalizeSubjectGroups(i.subjectGroups)
      : normalizeSubjectGroups(old?.subjectGroups);
    const student=put('students',key(id),{id,name:text(i.name,'student name',150),...(resolvedSourceName?{sourceName:resolvedSourceName}:{}),...(resolvedSubjectGroups?{subjectGroups:resolvedSubjectGroups}:{}),...(old?.previousGroupId?{previousGroupId:old.previousGroupId}:{}),...(old?.transferredOn?{transferredOn:old.transferredOn}:{}),officialGroupId:group,classKey:key(group),...stamp(old)});
    let e=null;
    if(!old){
      const joinedOn=i.joinedOn?dateValue(i.joinedOn):today;
      const eid=uuid();
      e=put('classStudents',eid,{id:eid,classId:group,classKey:key(group),studentId:id,studentKey:key(id),joinedOn,leftOn:'',active:true,...stamp(null)});
    }
    result={student,enrollment:e};
  } else if(action==='transferStudent') {
    const sk=key(text(f.studentId,'student ID',200));
    const s=must(db.students?.[sk],'Student no longer exists.');
    const toClass=getClass(text(f.toClassId,'destination class',80));
    if(!toClass.active) fail('Choose an active destination class.');
    if(toClass.id===s.officialGroupId) fail('Student is already in that class.');
    const effectiveDate=f.effectiveDate?dateValue(f.effectiveDate):today;
    const activeEnrollments=values(db.classStudents).filter(e=>e.studentId===s.id&&e.active);
    for(const e of activeEnrollments){
      if(e.joinedOn && effectiveDate<e.joinedOn) fail(`Transfer date cannot be earlier than current enrollment start (${e.joinedOn}).`);
      put('classStudents',e.id,{...e,active:false,leftOn:effectiveDate,...stamp(e)});
    }
    const fromClass=db.timetable?.[key(s.officialGroupId)];
    const updatedStudent=put('students',sk,{...s,officialGroupId:toClass.id,classKey:key(toClass.id),previousGroupId:s.officialGroupId,transferredOn:effectiveDate,...stamp(s)});
    const newEid=uuid();
    const newEnrollment=put('classStudents',newEid,{id:newEid,classId:toClass.id,classKey:key(toClass.id),studentId:s.id,studentKey:sk,joinedOn:effectiveDate,leftOn:'',active:true,...stamp(null)});
    appendAudit({
      action:'student.transfer',
      entity:'student',
      targetId:s.id,
      classId:toClass.id,
      summary:`Moved ${s.name} from ${fromClass?.name||s.officialGroupId} to ${toClass.name} (effective ${effectiveDate})`,
      diff:`${s.officialGroupId} -> ${toClass.id} on ${effectiveDate}`,
    });
    result={student:updatedStudent,enrollment:newEnrollment};
  } else if(action==='updateEnrollmentDate') {
    const joinedOn=dateValue(f.joinedOn);
    let old=f.enrollmentId?db.classStudents?.[f.enrollmentId]:null;
    if(!old&&f.studentId){
      const cid=f.classId||db.students?.[key(f.studentId)]?.officialGroupId;
      old=values(db.classStudents).find(e=>e.studentId===f.studentId&&e.classId===cid&&e.active)||
        values(db.classStudents).filter(e=>e.studentId===f.studentId&&e.classId===cid).sort((a,b)=>String(b.joinedOn).localeCompare(String(a.joinedOn)))[0];
    }
    old=must(old,'Enrollment record not found.');
    if(old.leftOn && joinedOn>old.leftOn) fail(`Enrollment start date cannot be after leaving date (${old.leftOn}).`);
    const next=put('classStudents',old.id,{...old,joinedOn,...stamp(old)});
    const stu=db.students?.[key(old.studentId)]||db.archivedStudents?.[key(old.studentId)];
    appendAudit({
      action:'enrollment.update',
      entity:'student',
      targetId:old.studentId,
      classId:old.classId,
      summary:`Updated enrollment start for ${stu?.name||old.studentId}: ${old.joinedOn} → ${joinedOn}`,
      diff:`joinedOn: ${old.joinedOn} -> ${joinedOn}`,
    });
    result=next;
  } else if(action==='setEnrollment') result=enrollment(f.classId,f.studentId,f.active===true);
  else if(action==='saveLog'||action==='editLog') {
    const i=f.log || {},date=dateValue(i.date),c=getClass(i.classId),sessionKey=normalizeSessionKey(i.sessionKey),id=meetingKey(c.id,date,sessionKey),old=db.lessonLogs?.[id];
    if(!old&&!c.active) fail('Cannot create a record for an archived class.');
    if(action==='editLog'&&!old) fail('Lesson no longer exists.');
    const m=slotForDate(c,date,sessionKey);
    const info=action==='editLog'?{className:text(i.className,'class name'),subject:text(i.subject,'subject'),start:time(i.start),end:time(i.end),room:text(i.room,'room',120,false)}:
      old?{className:old.className,subject:old.subject,start:old.start,end:old.end,room:old.room}:{className:c.name,subject:c.subject,start:i.start?time(i.start):m.start,end:i.end?time(i.end):m.end,room:i.room!==undefined?text(i.room,'room',120,false):m.room};
    if(info.start>=info.end) fail('End time must be after start time.');
    const rating=i.rating==null||i.rating===''?0:Number(i.rating);
    if(!Number.isInteger(rating)||rating<0||rating>5) fail('Invalid class rating.');
    result=put('lessonLogs',id,{classId:c.id,classKey:key(c.id),date,...(sessionKey?{sessionKey}:{}),...info,notes:text(i.notes,'notes',5000,false),rating,
      lessonType:text(i.lessonType||'Lesson','lesson type',60),lessonStatus:text(i.lessonStatus||'Done','lesson status',40),unit:text(i.unit??old?.unit,'unit',120,false),lessonTitle:text(i.lessonTitle??old?.lessonTitle,'lesson title',200,false),nextClassNotes:text(i.nextClassNotes??old?.nextClassNotes,'next class notes',2000,false),...stamp(old)});
    appendAudit({
      action:old?'lesson.update':'lesson.create',
      entity:'lesson',
      targetId:id,
      classId:c.id,
      summary:`${old?'Updated':'Saved'} lesson for ${c.name} on ${date}${sessionKey?` (session ${sessionKey})`:''} · ${result.lessonStatus}`,
      diff:old?`status: ${old.lessonStatus}->${result.lessonStatus}, rating: ${old.rating}->${result.rating}`:`status: ${result.lessonStatus}, type: ${result.lessonType}`,
    });
  } else if(action==='saveChecklist') {
    const i=f.checklist || {},date=dateValue(i.date),c=getClass(i.classId),sessionKey=normalizeSessionKey(i.sessionKey),id=meetingKey(c.id,date,sessionKey),old=db.attendanceChecklists?.[id];
    if(String(i.revision||'')!==String(old?.revision||'')) fail('Checklist changed on another device. Refresh before saving.');
    if(!Array.isArray(i.records)||i.records.length>100||(!i.records.length&&!old)) fail('A checklist needs 1–100 students.');
    if(!c.active&&!old) fail('Cannot create attendance for an archived class.');
    const records={};
    for(const r of i.records){
      const sk=key(r.studentId),s=db.students?.[sk] || (old?.records?.[sk]&&db.archivedStudents?.[sk]);
      if(!s||records[sk]) fail('Invalid or duplicate student.');
      if(!['present','absent','late','excused'].includes(r.attendance)||![-1,0,1].includes(r.participation)||(['absent','excused'].includes(r.attendance)&&r.participation!==0)) fail('Invalid attendance or participation.');
      records[sk]={studentId:s.id,studentName:s.name,attendance:r.attendance,participation:r.participation,note:text(r.note,'student note',300,false)};
    }
    const subgroupMatch=(s,sub)=>{
      const map=s?.subjectGroups||s?.groups;
      return map&&typeof map==='object'&&Object.values(map).some(v=>Number(v)===sub);
    };
    const classSubgroup=c.subgroup===1||c.subgroup===2?c.subgroup:null;
    const datedEnrolled=values(db.classStudents).filter(e=>e.classId===c.id&&enrolledOn(e,date)&&db.students?.[key(e.studentId)]);
    const hasSubgroupStudents=Boolean(classSubgroup&&datedEnrolled.some(e=>subgroupMatch(db.students[key(e.studentId)],classSubgroup)));
    if(datedEnrolled.some(e=>{
      if(hasSubgroupStudents&&!subgroupMatch(db.students[key(e.studentId)],classSubgroup))return false;
      return !records[key(e.studentId)];
    })) fail('The roster changed. Refresh before saving.');
    const m=slotForDate(c,date,sessionKey);
    const payload=put('attendanceChecklists',id,{schemaVersion:1,classId:c.id,classKey:key(c.id),lessonDate:date,date,...(sessionKey?{sessionKey}:{}),records,...stamp(old),classInfo:old?.classInfo||{id:c.id,name:c.name,subject:c.subject,start:m.start,end:m.end,room:m.room}});
    const changedItems=[];
    for(const [sk,rec] of Object.entries(records)){
      const prev=old?.records?.[sk];
      if(!prev){
        if(rec.attendance!=='present'||rec.participation!==0) changedItems.push(`${rec.studentName}: ${rec.attendance}${rec.participation?` (${rec.participation>0?'+':''}${rec.participation})`:''}`);
      } else if(prev.attendance!==rec.attendance||prev.participation!==rec.participation||prev.note!==rec.note){
        changedItems.push(`${rec.studentName}: ${prev.attendance}(${prev.participation})->${rec.attendance}(${rec.participation})`);
      }
    }
    appendAudit({
      action:old?'attendance.update':'attendance.create',
      entity:'attendance',
      targetId:id,
      classId:c.id,
      summary:`${old?'Updated':'Saved'} attendance for ${c.name} on ${date}${sessionKey?` (session ${sessionKey})`:''} (${i.records.length} students${changedItems.length?`, ${changedItems.length} notable`:''})`,
      diff:changedItems.slice(0,25).join('; '),
    });
    result={classId:c.id,date,sessionKey,revision:payload.revision,updatedAt:payload.updatedAt,recordCount:i.records.length,storage:'firebase-v1',checklist:{...payload,records:values(records)}};
  } else if(action==='archiveStudent') {
    const sk=key(f.studentId),s=must(db.students?.[sk],'Student no longer exists.');
    if(db.archivedStudents?.[sk]) fail('Student is already archived.');
    const memberships=values(db.classStudents).filter(e=>e.studentId===s.id);
    put('archivedStudents',sk,{...s,groups:[{groupId:s.officialGroupId,roles:['official']}],ids:[s.id],removedOn:today,...stamp(s)});
    put('students',sk,null);
    memberships.filter(e=>e.active).forEach(e=>put('classStudents',e.id,{...e,active:false,leftOn:today,...stamp(e)}));
    result='reload';
  } else if(action==='restoreStudent') {
    const sk=key(f.studentId),s=must(db.archivedStudents?.[sk],'Archive no longer exists.');
    if(db.students?.[sk]) fail('A student with this ID already exists.');
    const c=getClass(s.officialGroupId);if(!c.active) fail('Restore the official class first.');
    const {groups,ids,removedOn,...profile}=s;
    put('students',sk,{...profile,...stamp(s)});put('archivedStudents',sk,null);
    const joinedOn=f.joinedOn?dateValue(f.joinedOn):today;
    const eid=uuid();put('classStudents',eid,{id:eid,classId:c.id,classKey:key(c.id),studentId:s.id,studentKey:sk,joinedOn,leftOn:'',active:true,...stamp(null)});
    result='reload';
  } else if(action==='deleteStudent') {
    const sk=key(f.studentId),s=must(db.archivedStudents?.[sk],'Archived student no longer exists.');
    put('archivedStudents',sk,null);
    for(const [recKey,rec] of Object.entries(db.classStudents||{})){
      if(rec&&(rec.studentId===s.id||rec.studentKey===sk)) put('classStudents',recKey,null);
    }
    result='reload';
  } else if(action==='bulkDeleteStudents') {
    const ids=Array.isArray(f.studentIds)?[...new Set(f.studentIds)]:[];
    if(!ids.length) fail('Select at least one archived student.');
    let deleted=0;
    for(const sid of ids){
      const sk=key(sid),s=db.archivedStudents?.[sk];
      if(!s) continue;
      put('archivedStudents',sk,null);
      for(const [recKey,rec] of Object.entries(db.classStudents||{})){
        if(rec&&(rec.studentId===s.id||rec.studentKey===sk)) put('classStudents',recKey,null);
      }
      deleted++;
    }
    if(!deleted) fail('No archived students found to delete.');
    result='reload';
  } else if(action==='archiveLog') {
    const sessionKey=normalizeSessionKey(f.sessionKey),id=meetingKey(f.classId,dateValue(f.date),sessionKey),old=must(db.lessonLogs?.[id],'Lesson no longer exists.');
    if(db.archivedLessonLogs?.[id]) fail('A record for this date is already archived.');
    put('archivedLessonLogs',id,{...old,archiveReason:text(f.reason,'archive reason',1000),archivedAt:timestamp,...stamp(old)});put('lessonLogs',id,null);
    appendAudit({action:'lesson.archive',entity:'lesson',targetId:id,classId:old.classId,summary:`Archived lesson for ${old.className} on ${old.date}`,diff:String(f.reason||'').slice(0,200)});
    result='reload';
  } else if(action==='restoreLog') {
    const sessionKey=normalizeSessionKey(f.sessionKey),id=meetingKey(f.classId,dateValue(f.date),sessionKey),old=must(db.archivedLessonLogs?.[id],'Archive no longer exists.');
    if(db.lessonLogs?.[id]) fail('A lesson already exists on this date.');
    const {archiveReason,archivedAt,...log}=old;
    put('lessonLogs',id,{...log,...stamp(old)});put('archivedLessonLogs',id,null);
    appendAudit({action:'lesson.restore',entity:'lesson',targetId:id,classId:old.classId,summary:`Restored lesson for ${old.className} on ${old.date}`});
    result='reload';
  } else if(action==='deleteLog') {
    const id=meetingKey(f.classId,dateValue(f.date),f.sessionKey);
    must(db.archivedLessonLogs?.[id],'Archived lesson no longer exists.');
    put('archivedLessonLogs',id,null);
    result='reload';
  } else if(action==='bulkDeleteLogs') {
    const list=Array.isArray(f.logs)?f.logs:[];
    if(!list.length) fail('Select at least one archived lesson.');
    const seen=new Set();
    let deleted=0;
    for(const item of list){
      const id=meetingKey(item.classId,dateValue(item.date),item.sessionKey);
      if(seen.has(id)) continue;
      seen.add(id);
      if(!db.archivedLessonLogs?.[id]) continue;
      put('archivedLessonLogs',id,null);
      deleted++;
    }
    if(!deleted) fail('No archived lessons found to delete.');
    result='reload';
  } else if(action==='saveGradingSettings') {
    const i = f.settings || {}, old = db.gradingSettings?.current || null;
    const p = normalizePolicy(i);
    const currentTerm = Number(i.currentTerm ?? old?.currentTerm ?? 1);
    if (!Number.isInteger(currentTerm) || currentTerm < 1 || currentTerm > p.termsCount) fail('Invalid current term.');
    const academicYear = text(i.academicYear ?? old?.academicYear ?? '2026-2027', 'academic year', 20);
    const schoolName = text(i.schoolName ?? old?.schoolName ?? '', 'school name', 150, false);
    const teacherName = text(i.teacherName ?? old?.teacherName ?? '', 'teacher name', 150, false);
    const classOverrides = {};
    for (const [ck, ov] of Object.entries(i.classOverrides ?? old?.classOverrides ?? {})) {
      if (!ov || typeof ov !== 'object') continue;
      const mode = ov.mode === 'flexible' ? 'flexible' : 'termbook';
      const foMax = Number(ov.foMax ?? p.foMax);
      const sorTotalMax = Number(ov.sorTotalMax ?? p.sorTotalMax);
      const sochTotalMax = Number(ov.sochTotalMax ?? p.sochTotalMax);
      if (!Number.isFinite(foMax) || foMax < 0 || foMax > 100 || !Number.isFinite(sorTotalMax) || sorTotalMax <= 0 || sorTotalMax > 200 || !Number.isFinite(sochTotalMax) || sochTotalMax <= 0 || sochTotalMax > 200) fail('Invalid class grading override.');
      classOverrides[ck] = { mode, foMax, sorTotalMax, sochTotalMax };
    }
    const bell = normalizeBellSchedule({
      dayStart: i.dayStart ?? old?.dayStart,
      afternoonStart: i.afternoonStart ?? old?.afternoonStart,
      periodMinutes: i.periodMinutes ?? old?.periodMinutes,
      breakMinutes: i.breakMinutes ?? old?.breakMinutes,
      periodsPerShift: i.periodsPerShift ?? old?.periodsPerShift,
    });
    const payload = {
      mode: p.mode, termsCount: p.termsCount, currentTerm, academicYear, schoolName, teacherName,
      foMax: p.foMax, sorTotalMax: p.sorTotalMax, sochTotalMax: p.sochTotalMax,
      partsMin: p.partsMin, partsMax: p.partsMax,
      gradeCutoffs: { '5': p.gradeCutoffs[5], '4': p.gradeCutoffs[4], '3': p.gradeCutoffs[3] },
      ...bell,
      ...(Object.keys(classOverrides).length ? { classOverrides } : {}),
      ...stamp(old),
    };
    result = put('gradingSettings', 'current', payload);
  } else if(action==='saveAssessment') {
    const i = f.assessment || {}, c = getClass(i.classId);
    const settings = normalizePolicy(db.gradingSettings?.current || DEFAULT_GRADING_POLICY);
    const override = db.gradingSettings?.current?.classOverrides?.[key(c.id)];
    const effectiveMode = override?.mode || settings.mode;
    const id = i.id ? text(i.id, 'assessment ID', 128) : 'AS-' + uuid().replaceAll('-', '').slice(0, 12);
    const ak = key(id);
    const old = db.assessments?.[ak] || null;
    if (i.id && !old) fail('Assessment no longer exists.');
    if (!old && !c.active) fail('Cannot create an assessment for an archived class.');
    const term = Number(i.term ?? old?.term ?? db.gradingSettings?.current?.currentTerm ?? 1);
    if (!Number.isInteger(term) || term < 1 || term > settings.termsCount) fail('Invalid term.');
    const type = text(i.type || old?.type || 'СОР', 'assessment type', 40);
    if (effectiveMode === 'termbook' && !['СОР', 'СОЧ'].includes(type)) fail('Termbook mode uses СОР or СОЧ assessments.');
    const name = text(i.name, 'assessment name', 120);
    const date = i.date ? dateValue(i.date) : '';
    const academicYear = text(i.academicYear || old?.academicYear || db.gradingSettings?.current?.academicYear || '2026-2027', 'academic year', 20);
    const rawParts = Array.isArray(i.parts) ? i.parts : [];
    const minParts = effectiveMode === 'termbook' ? settings.partsMin : 1;
    const maxParts = settings.partsMax;
    if (rawParts.length < minParts || rawParts.length > maxParts) fail(`Use ${minParts}–${maxParts} assessment parts.`);
    const partsObj = {};
    rawParts.forEach((p, idx) => {
      const max = Number(p.max);
      if (!Number.isFinite(max) || max <= 0 || max > 200) fail('Each part maximum must be between 0 and 200.');
      partsObj[String(idx)] = {
        id: text(p.id || `part_${idx + 1}`, 'part ID', 64),
        name: text(p.name || `Part ${idx + 1}`, 'part name', 80),
        skill: text(p.skill ?? '', 'skill', 80, false),
        max,
      };
    });
    // Ensure existing saved scores still fit within updated part maxima.
    const existingMarks = old?.marks || {};
    for (const entry of values(existingMarks)) {
      for (const [idxStr, val] of Object.entries(entry?.scores || {})) {
        const part = partsObj[idxStr];
        if (!part || !isNumericScore(val, part.max)) fail('Existing student marks exceed the updated part layout.');
      }
    }
    const payload = {
      id, classId: c.id, classKey: key(c.id), academicYear, term, type, name, date,
      parts: partsObj, ...(Object.keys(existingMarks).length ? { marks: existingMarks } : {}),
      active: true, ...stamp(old),
    };
    put('assessments', ak, payload);
    appendAudit({
      action: old ? 'assessment.update' : 'assessment.create',
      entity: 'grades',
      targetId: id,
      classId: c.id,
      summary: `${old ? 'Updated' : 'Created'} ${type} "${name}" for ${c.name} (Term ${term})`,
    });
    result = unpackAssessment(payload);
  } else if(action==='saveAssessmentRow') {
    const id = text(f.assessmentId, 'assessment ID', 128), ak = key(id);
    const old = must(db.assessments?.[ak], 'Assessment no longer exists.');
    if (f.expectedRevision !== undefined && (old.revision || 0) !== f.expectedRevision) fail('Assessment changed on another device. Refresh before saving.');
    const sk = key(f.studentId);
    const student = db.students?.[sk] || db.archivedStudents?.[sk];
    if (!student) fail('Student no longer exists.');
    const parts = Object.entries(old.parts || {}).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, p]) => p);
    const incoming = Array.isArray(f.scores) ? f.scores : [];
    if (incoming.length > parts.length) fail('Too many part marks.');
    const scoresObj = {};
    incoming.forEach((v, idx) => {
      if (v === null || v === '' || v === undefined) return;
      const num = Number(v);
      if (!isNumericScore(num, Number(parts[idx].max))) fail(`Mark for ${parts[idx].name} must be between 0 and ${parts[idx].max}.`);
      scoresObj[String(idx)] = num;
    });
    const prevScores = old.marks?.[sk]?.scores || null;
    const nextMarks = { ...(old.marks || {}) };
    if (Object.keys(scoresObj).length) nextMarks[sk] = { studentId: student.id, scores: scoresObj };
    else delete nextMarks[sk];
    const { marks: _drop, ...rest } = old;
    const payload = { ...rest, ...(Object.keys(nextMarks).length ? { marks: nextMarks } : {}), ...stamp(old) };
    put('assessments', ak, payload);
    const prevSum = prevScores ? Object.values(prevScores).reduce((a, b) => a + Number(b || 0), 0) : null;
    const nextSum = Object.keys(scoresObj).length ? Object.values(scoresObj).reduce((a, b) => a + Number(b || 0), 0) : null;
    appendAudit({
      action: 'grade.mark',
      entity: 'grades',
      targetId: `${id}:${student.id}`,
      classId: old.classId,
      summary: `Set ${old.name} mark for ${student.name}: ${prevSum ?? '—'} → ${nextSum ?? '—'}`,
      diff: `prev=${JSON.stringify(prevScores)} next=${JSON.stringify(Object.keys(scoresObj).length ? scoresObj : null)}`,
    });
    result = { assessment: unpackAssessment(payload), revision: payload.revision, updatedAt: payload.updatedAt };
  } else if(action==='saveFormativeMark') {
    const c = getClass(f.classId);
    const settings = normalizePolicy(db.gradingSettings?.current || DEFAULT_GRADING_POLICY);
    const override = db.gradingSettings?.current?.classOverrides?.[key(c.id)];
    const foMax = override?.foMax ?? settings.foMax;
    const academicYear = text(f.academicYear || db.gradingSettings?.current?.academicYear || '2026-2027', 'academic year', 20);
    const term = Number(f.term ?? db.gradingSettings?.current?.currentTerm ?? 1);
    if (!Number.isInteger(term) || term < 1 || term > settings.termsCount) fail('Invalid term.');
    const sk = key(f.studentId);
    const student = db.students?.[sk] || db.archivedStudents?.[sk];
    if (!student) fail('Student no longer exists.');
    const tk = termKey(c.id, academicYear, term);
    const old = db.termFormative?.[tk] || null;
    if (f.expectedRevision !== undefined && (old?.revision || 0) !== f.expectedRevision) fail('Formative marks changed elsewhere. Refresh before saving.');
    const prevScore = old?.records?.[sk]?.score ?? null;
    const nextRecords = { ...(old?.records || {}) };
    if (f.score === null || f.score === '' || f.score === undefined) {
      delete nextRecords[sk];
    } else {
      const num = Number(f.score);
      if (!isNumericScore(num, foMax)) fail(`ФО mark must be between 0 and ${foMax}.`);
      nextRecords[sk] = { studentId: student.id, score: num };
    }
    const payload = {
      classId: c.id, classKey: key(c.id), academicYear, term,
      ...(Object.keys(nextRecords).length ? { records: nextRecords } : {}),
      ...stamp(old),
    };
    put('termFormative', tk, payload);
    const nextScore = nextRecords[sk]?.score ?? null;
    appendAudit({
      action: 'grade.formative',
      entity: 'grades',
      targetId: `${tk}:${student.id}`,
      classId: c.id,
      summary: `Set Term ${term} ФО for ${student.name} (${c.name}): ${prevScore ?? '—'} → ${nextScore ?? '—'}`,
      diff: `fo: ${prevScore ?? 'null'} -> ${nextScore ?? 'null'}`,
    });
    result = { ...payload, scores: Object.fromEntries(values(nextRecords).map(r => [r.studentId, r.score])) };
  } else if(action==='archiveAssessment') {
    const ak = key(text(f.assessmentId, 'assessment ID', 128));
    const old = must(db.assessments?.[ak], 'Assessment no longer exists.');
    if (db.archivedAssessments?.[ak]) fail('Assessment is already archived.');
    put('archivedAssessments', ak, { ...old, active: false, archiveReason: text(f.reason || 'Archived', 'archive reason', 1000), archivedAt: timestamp, ...stamp(old) });
    put('assessments', ak, null);
    appendAudit({ action: 'assessment.archive', entity: 'grades', targetId: old.id, classId: old.classId, summary: `Archived assessment "${old.name}"` });
    result = 'reload';
  } else if(action==='restoreAssessment') {
    const ak = key(text(f.assessmentId, 'assessment ID', 128));
    const old = must(db.archivedAssessments?.[ak], 'Archived assessment no longer exists.');
    if (db.assessments?.[ak]) fail('An assessment with this ID already exists.');
    const { archiveReason, archivedAt, ...assessment } = old;
    put('assessments', ak, { ...assessment, active: true, ...stamp(old) });
    put('archivedAssessments', ak, null);
    appendAudit({ action: 'assessment.restore', entity: 'grades', targetId: old.id, classId: old.classId, summary: `Restored assessment "${old.name}"` });
    result = 'reload';
  } else fail('Unknown operation.');
  return {changes,result};
}
export function viewData(db={}) {
  const data=dashboardData(db);
  data.classes=data.classes.map(c=>({...c,meetings:values(c.meetings).sort((a,b)=>a.weekday-b.weekday||String(a.start||'').localeCompare(String(b.start||'')))}));
  return data;
}
