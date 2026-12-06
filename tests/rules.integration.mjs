import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {ref,get,set,update,serverTimestamp} from 'firebase/database';
import {mutation,key,meetingKey} from '../src/data-model.js';
let env,alice,bob,guest;
const base=uid=>'teachingDashboard/v1/users/'+uid;
before(async()=>{
 env=await initializeTestEnvironment({projectId:'demo-dashfirebase',database:{host:'127.0.0.1',port:9000,rules:await readFile(new URL('../firebase/database.rules.json',import.meta.url),'utf8')}});
 await env.clearDatabase();
 const claims={firebase:{sign_in_provider:'google.com'}};
 alice=env.authenticatedContext('alice',claims).database();bob=env.authenticatedContext('bob',claims).database();guest=env.unauthenticatedContext().database();
});
after(async()=>{await env?.cleanup();});
async function perform(db,uid,action,fields){const before=(await get(ref(db,base(uid)))).val()||{};const m=mutation(before,action,fields,{uuid:()=>crypto.randomUUID(),today:'2026-10-15',timestamp:serverTimestamp()});await update(ref(db,base(uid)),m.changes);return m;}
const group={requestedId:'B',name:'Class B',subject:'English',weekday:4,start:'09:00',end:'09:45',room:''};
test('two teachers can create private data; cross-user and anonymous requests are rejected',async()=>{
 await assertSucceeds(perform(alice,'alice','saveClass',{class:group}));await assertSucceeds(perform(bob,'bob','saveClass',{class:group}));
 await assertFails(get(ref(bob,base('alice'))));await assertFails(get(ref(guest,base('alice'))));
 await assertFails(set(ref(bob,base('alice')+'/timetable/injected'),{id:'x'}));
 await assertFails(get(ref(alice,'teachingDashboard/v1/users')));
 await assertFails(set(ref(alice,'unrelatedApp/x'),1));
});
test('class validation, revision conflicts and raw deletions cannot bypass rules',async()=>{
 const path=base('alice')+'/timetable/'+key('B'),c=(await get(ref(alice,path))).val();
 await assertFails(update(ref(alice,path),{name:'Invalid',revision:999,updatedAt:serverTimestamp()}));
 await assertSucceeds(update(ref(alice,path),{name:'Renamed',revision:c.revision+1,updatedAt:serverTimestamp()}));
 await assertFails(update(ref(alice,path),{name:'Stale',revision:c.revision+1,updatedAt:serverTimestamp()}));
 await assertFails(set(ref(alice,path),null));
 await assertFails(update(ref(alice,path),{revision:c.revision+2,updatedAt:serverTimestamp(),start:'25:00'}));
});
test('student/enrollment creation and validated attendance work atomically',async()=>{
 const out=await perform(alice,'alice','saveStudent',{student:{classId:'B',name:'Alice student'}});const student=out.result.student;
 await assertSucceeds(perform(alice,'alice','saveChecklist',{checklist:{classId:'B',date:'2026-10-15',records:[{studentId:student.id,attendance:'present',participation:1,note:''}]}}));
 const path=base('alice')+'/attendanceChecklists/'+meetingKey('B','2026-10-15'),c=(await get(ref(alice,path))).val();
 const sk=key(student.id);
 await assertFails(update(ref(alice,path),{revision:c.revision+1,updatedAt:serverTimestamp(),['records/'+sk+'/attendance']:'absent'}));
 await assertFails(update(ref(alice,path),{revision:c.revision+1,updatedAt:serverTimestamp(),['records/'+sk+'/attendance']:'invented'}));
 await assertFails(update(ref(alice,path),{revision:c.revision+1,updatedAt:serverTimestamp(),['records/'+sk+'/participation']:2}));
});
test('archive and recovery preserve the original records and refuse destructive deletes',async()=>{
 const d=(await get(ref(alice,base('alice')))).val(),s=Object.values(d.students)[0];
 await assertFails(set(ref(alice,base('alice')+'/students/'+key(s.id)),null));
 await assertSucceeds(perform(alice,'alice','archiveStudent',{studentId:s.id}));
 assert.equal((await get(ref(alice,base('alice')+'/students/'+key(s.id)))).exists(),false);
 await assertSucceeds(perform(alice,'alice','restoreStudent',{studentId:s.id}));
 await assertSucceeds(perform(alice,'alice','saveLog',{log:{classId:'B',date:'2026-10-15',notes:'A lesson'}}));
 await assertSucceeds(perform(alice,'alice','archiveLog',{classId:'B',date:'2026-10-15',reason:'Test'}));
 await assertSucceeds(perform(alice,'alice','restoreLog',{classId:'B',date:'2026-10-15'}));
});
test('reviewed timetable imports atomically within the teacher workspace',async()=>{
 const classes=[{requestedId:'IMPORT-A',name:'Import A',subject:'English',weekday:1,start:'15:00',end:'15:45',room:'12',meetings:[{weekday:3,start:'15:00',end:'15:45',room:'12'}]},
 {requestedId:'IMPORT-B',name:'Import B',subject:'English',weekday:5,start:'15:50',end:'16:35',room:'14',meetings:[]}];
 await assertSucceeds(perform(alice,'alice','importTimetable',{classes}));
 const a=(await get(ref(alice,base('alice')+'/timetable/'+key('IMPORT-A')))).val();
 assert.equal(a.meetings[3].start,'15:00');assert.equal(a.revision,1);
 const before=(await get(ref(alice,base('alice')+'/timetable'))).val();
 await assert.rejects(()=>perform(alice,'alice','importTimetable',{classes:[{...classes[1],requestedId:'NEW'},classes[0]]}));
 assert.deepEqual((await get(ref(alice,base('alice')+'/timetable'))).val(),before);
 const changes=mutation({},'importTimetable',{classes:[{...classes[0],requestedId:'ATOMIC-A'},{...classes[1],requestedId:'ATOMIC-B'}]},{uuid:()=>crypto.randomUUID(),today:'2026-10-16',timestamp:serverTimestamp()}).changes;
 changes['timetable/'+key('ATOMIC-B')].subject='';
 await assertFails(update(ref(alice,base('alice')),changes));
 assert.equal((await get(ref(alice,base('alice')+'/timetable/'+key('ATOMIC-A')))).exists(),false);
 await assertFails(get(ref(bob,base('alice')+'/timetable/'+key('IMPORT-A'))));
});
test('bulk student profiles and memberships save atomically with private access',async()=>{
 const students=[{name:'Bulk One',classId:'B'},{name:'Bulk Two',classId:'B'}];
 await assertSucceeds(perform(bob,'bob','importStudents',{students}));
 const data=(await get(ref(bob,base('bob')))).val();assert.equal(Object.values(data.students).length,2);
 for(const s of Object.values(data.students))assert.ok(Object.values(data.classStudents).some(e=>e.studentId===s.id&&e.classId==='B'));
 await assertSucceeds(perform(bob,'bob','importStudents',{students}));
 assert.equal(Object.values((await get(ref(bob,base('bob')+'/students'))).val()).length,2);
 await assertFails(get(ref(alice,base('bob')+'/students')));
 const before=(await get(ref(bob,base('bob')))).val();
 const out=mutation(before,'importStudents',{students:[{name:'Atomic Good',classId:'B'},{name:'Atomic Bad',classId:'B'}]},{uuid:()=>crypto.randomUUID(),today:'2026-10-16',timestamp:serverTimestamp()});
 const bad=Object.values(out.changes).find(v=>v.name==='Atomic Bad');bad.name='';
 await assertFails(update(ref(bob,base('bob')),out.changes));
 assert.deepEqual((await get(ref(bob,base('bob')))).val(),before);
});
test('independent grading settings, assessments, marks, ФО succeed and school nodes deny direct client access',async()=>{
 await assertSucceeds(perform(alice,'alice','saveGradingSettings',{settings:{mode:'termbook',currentTerm:1,academicYear:'2026-2027',foMax:10,sorTotalMax:50,sochTotalMax:40}}));
 const gsPath=base('alice')+'/gradingSettings/current';
 const gs=(await get(ref(alice,gsPath))).val();
 await assertFails(update(ref(alice,gsPath),{revision:gs.revision,updatedAt:serverTimestamp()}));
 await assertFails(update(ref(alice,gsPath),{revision:gs.revision+1,updatedAt:serverTimestamp(),gradeCutoffs:{5:60,4:70,3:30}}));
 await assertFails(get(ref(bob,gsPath)));
 const s=Object.values((await get(ref(alice,base('alice')+'/students'))).val())[0];
 const a=await assertSucceeds(perform(alice,'alice','saveAssessment',{assessment:{classId:'B',term:1,type:'СОР',name:'СОР 1',date:'2026-10-15',parts:[{name:'P1',skill:'Reading',max:20},{name:'P2',skill:'Writing',max:15},{name:'P3',skill:'Speaking',max:15}]}}));
 await assertSucceeds(perform(alice,'alice','saveAssessmentRow',{assessmentId:a.result.id,studentId:s.id,scores:[18.5,14,13]}));
 await assertSucceeds(perform(alice,'alice','saveFormativeMark',{classId:'B',term:1,academicYear:'2026-2027',studentId:s.id,score:9.5}));
 await assertFails(get(ref(bob,base('alice')+'/assessments')));
 await assertFails(get(ref(bob,base('alice')+'/termFormative')));
 await assertSucceeds(perform(alice,'alice','archiveAssessment',{assessmentId:a.result.id,reason:'Done'}));
 await assertSucceeds(perform(alice,'alice','restoreAssessment',{assessmentId:a.result.id}));
 for(const restricted of ['schools/SCH-1','schoolKeys/k1','loginAliases/x','authThrottles/t1','userSchoolMap/alice']){
  await assertFails(get(ref(alice,'teachingDashboard/v1/'+restricted)));
  await assertFails(set(ref(alice,'teachingDashboard/v1/'+restricted),{id:'injected'}));
  await assertFails(get(ref(guest,'teachingDashboard/v1/'+restricted)));
 }
});
test('dual-name sourceName immutability, subjectGroups, and timetable activity/subgroup rules are enforced',async()=>{
 const added=await assertSucceeds(perform(alice,'alice','saveStudent',{student:{classId:'B',name:'Qodirov Shavkat',sourceName:'Қодиров Шавкат',subjectGroups:{english:1}}}));
 const stPath=base('alice')+'/students/'+key(added.result.student.id);
 const st=(await get(ref(alice,stPath))).val();
 assert.equal(st.sourceName,'Қодиров Шавкат');
 await assertSucceeds(update(ref(alice,stPath),{name:'Kodirov Shavkat',revision:st.revision+1,updatedAt:serverTimestamp()}));
 await assertFails(update(ref(alice,stPath),{sourceName:'Tampered Name',revision:st.revision+2,updatedAt:serverTimestamp()}));
 await assertFails(update(ref(alice,stPath),{'subjectGroups/english':3,revision:st.revision+2,updatedAt:serverTimestamp()}));
 const clsOut=await assertSucceeds(perform(alice,'alice','saveClass',{class:{requestedId:'ECA-1',name:'Debate Club',subject:'English',weekday:6,start:'14:00',end:'15:00',room:'101',scheduled:false,activityType:'eca',subgroup:2}}));
 const clsPath=base('alice')+'/timetable/'+key(clsOut.result?.id||'ECA-1');
 const cls=(await get(ref(alice,clsPath))).val();
 await assertFails(update(ref(alice,clsPath),{activityType:'invalid_type',revision:cls.revision+1,updatedAt:serverTimestamp()}));
 await assertFails(update(ref(alice,clsPath),{subgroup:3,revision:cls.revision+1,updatedAt:serverTimestamp()}));
 await assertFails(set(ref(alice,clsPath),null));
 await assertSucceeds(update(ref(alice,clsPath),{active:false,revision:cls.revision+1,updatedAt:serverTimestamp()}));
 await assertSucceeds(set(ref(alice,clsPath),null));
});
test('multi-slot meetings, multi-session logs/checklists, student transfers, enrollment dates, and append-only auditLog pass RTDB rules',async()=>{
 await assertSucceeds(perform(alice,'alice','saveClass',{class:{requestedId:'MULTI-1',name:'Multi 1',subject:'English',weekday:1,start:'08:00',end:'08:45',room:'101',meetings:[{weekday:1,start:'13:30',end:'14:15',room:'202'}]}}));
 await assertSucceeds(perform(alice,'alice','saveClass',{class:{requestedId:'DEST-1',name:'Dest 1',subject:'English',weekday:2,start:'08:00',end:'08:45',room:'103'}}));
 const stOut=await assertSucceeds(perform(alice,'alice','saveStudent',{student:{classId:'MULTI-1',name:'Transfer Student',joinedOn:'2026-09-01'}}));
 const stu=stOut.result.student;
 await assertSucceeds(perform(alice,'alice','saveLog',{log:{classId:'MULTI-1',date:'2026-10-12',sessionKey:'1330',notes:'Afternoon'}}));
 await assertSucceeds(perform(alice,'alice','saveChecklist',{checklist:{classId:'MULTI-1',date:'2026-10-12',sessionKey:'1330',records:[{studentId:stu.id,attendance:'present',participation:1,note:''}]}}));
 await assertSucceeds(perform(alice,'alice','transferStudent',{studentId:stu.id,toClassId:'DEST-1',effectiveDate:'2026-10-15'}));
 const all=(await get(ref(alice,base('alice')))).val();
 const destEnr=Object.values(all.classStudents).find(e=>e.studentId===stu.id&&e.classId==='DEST-1');
 await assertSucceeds(perform(alice,'alice','updateEnrollmentDate',{enrollmentId:destEnr.id,joinedOn:'2026-10-10'}));
 // Audit log entries exist and are strictly append-only (cannot be modified or deleted by client)
 const auditEntries=Object.values(all.auditLog||{});
 assert.ok(auditEntries.length>=3);
 const firstAuditPath=base('alice')+'/auditLog/'+auditEntries[0].id;
 await assertFails(update(ref(alice,firstAuditPath),{summary:'Tampered'}));
 await assertFails(set(ref(alice,firstAuditPath),null));
 await assertFails(get(ref(bob,firstAuditPath)));
});
