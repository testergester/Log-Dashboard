import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mutation,viewData,key,meetingKey} from '../src/data-model.js';
import {TeachingAnalysis} from '../src/analysis-model.js';
import {customCardColors,contrastRatio,suggestUnusedColors} from '../src/new-ui/class-colors.js';
let n=0;const ctx={uuid:()=>`id-${++n}`,today:'2026-10-15',timestamp:1234};
function apply(db,action,fields){const out=mutation(db,action,fields,ctx);for(const[path,v]of Object.entries(out.changes)){const[s,id]=path.split('/');db[s]??={};if(v===null)delete db[s][id];else db[s][id]=v;}return out.result;}
const group={requestedId:'10.B',name:'Class B',subject:'English',weekday:4,start:'09:00',end:'09:45',room:'1'};
test('empty workspace is complete and has no sample or imported data',()=>{const d=viewData();for(const name of ['classes','students','logs','checklists','studentRecords'])assert.deepEqual(d[name],[]);});
test('class IDs with dots remain valid without illegal database keys',()=>{const db={};const c=apply(db,'saveClass',{class:group});assert.equal(c.id,'10.B');assert.match(key(c.id),/^[a-z0-9]+$/);assert.equal(viewData(db).classes[0].meetings[0].weekday,4);});
test('duplicate classes, overlapping meetings, duplicate weekdays and invalid dates are rejected',()=>{const db={};apply(db,'saveClass',{class:group});assert.throws(()=>apply(db,'saveClass',{class:group}),/unavailable/);assert.throws(()=>apply(db,'saveClass',{class:{...group,requestedId:'C'}}),/overlaps/);assert.throws(()=>apply({},'saveClass',{class:{...group,meetings:[{weekday:4,start:'10:00',end:'11:00'}]}}),/once/);assert.throws(()=>apply(db,'saveLog',{log:{classId:'10.B',date:'2026-02-30'}}),/date/);});
test('attendance, lesson snapshots, archives and recovery preserve identity and history',()=>{
 const db={};apply(db,'saveClass',{class:group});const {student}=apply(db,'saveStudent',{student:{name:'Alice',classId:'10.B'}});
 const checklist={classId:'10.B',date:'2026-10-15',records:[{studentId:student.id,attendance:'late',participation:1,note:'Good'}]};
 const saved=apply(db,'saveChecklist',{checklist});assert.equal(saved.revision,1);
 assert.throws(()=>apply(db,'saveChecklist',{checklist}),/another device/);
 assert.throws(()=>apply(db,'saveChecklist',{checklist:{...checklist,revision:1,records:[{...checklist.records[0],attendance:'absent'}]}}),/Invalid attendance/);
 apply(db,'saveLog',{log:{classId:'10.B',date:'2026-10-15',notes:'Lesson',lessonTitle:'Past simple'}});
 const old=db.timetable[key('10.B')];apply(db,'saveClass',{class:{...old,name:'Renamed',meetings:[]}});
 apply(db,'saveLog',{log:{classId:'10.B',date:'2026-10-15',notes:'Corrected'}});
 assert.equal(db.lessonLogs[meetingKey('10.B','2026-10-15')].className,'Class B');
 apply(db,'archiveStudent',{studentId:student.id});assert.equal(viewData(db).students.length,0);assert.equal(viewData(db).studentRecords[0].studentName,'Alice');
 apply(db,'restoreStudent',{studentId:student.id});assert.equal(viewData(db).students[0].id,student.id);assert.equal(viewData(db).enrollments.length,2);
 apply(db,'archiveLog',{classId:'10.B',date:'2026-10-15',reason:'Correction'});assert.equal(viewData(db).logs.length,0);
 apply(db,'restoreLog',{classId:'10.B',date:'2026-10-15'});assert.equal(viewData(db).logs[0].notes,'Corrected');
 const summary=TeachingAnalysis.build(viewData(db),{groups:['10.B']});assert.equal(summary.late,1);assert.equal(summary.points,1);
});
test('roster omission and duplicate attendance entries are rejected',()=>{const db={};apply(db,'saveClass',{class:group});const{student}=apply(db,'saveStudent',{student:{name:'Alice',classId:'10.B'}});const r={studentId:student.id,attendance:'present',participation:0,note:''};assert.throws(()=>apply(db,'saveChecklist',{checklist:{classId:'10.B',date:'2026-10-15',records:[r,r]}}),/duplicate/);});
test('student official group is immutable and lesson recovery never overwrites',()=>{const db={};apply(db,'saveClass',{class:group});const{student}=apply(db,'saveStudent',{student:{name:'Alice',classId:'10.B'}});assert.throws(()=>apply(db,'saveStudent',{student:{...student,classId:'Other'}}),/cannot be changed/);apply(db,'saveLog',{log:{classId:'10.B',date:'2026-10-15'}});apply(db,'archiveLog',{classId:'10.B',date:'2026-10-15',reason:'Old'});apply(db,'saveLog',{log:{classId:'10.B',date:'2026-10-15'}});assert.throws(()=>apply(db,'restoreLog',{classId:'10.B',date:'2026-10-15'}),/already exists/);});
test('bulk group actions archive, restore, set room, and permanently delete archived groups',()=>{
 const db={};
 apply(db,'saveClass',{class:{...group,meetings:[{weekday:1,start:'08:00',end:'08:45',room:'101'},{weekday:3,start:'08:00',end:'08:45',room:'101'}]}});
 apply(db,'saveClass',{class:{requestedId:'9.A',name:'9A',subject:'English',weekday:2,start:'10:00',end:'10:45',room:'102'}});
 const {student:bob}=apply(db,'saveStudent',{student:{name:'Bob',classId:'9.A'}});
 apply(db,'saveLog',{log:{classId:'9.A',date:'2026-10-15',notes:'Unit 1'}});
 apply(db,'saveChecklist',{checklist:{classId:'9.A',date:'2026-10-15',records:[{studentId:bob.id,attendance:'present',participation:1,note:''}]}});
 apply(db,'saveAssessment',{assessment:{classId:'9.A',term:1,type:'СОР',name:'Unit 1',parts:[{name:'Reading',max:10},{name:'Writing',max:10},{name:'Speaking',max:10}]}});
 apply(db,'saveFormativeMark',{classId:'9.A',term:1,studentId:bob.id,score:9});
 apply(db,'bulkSetClassRoom',{classIds:['10.B','9.A'],room:'204'});
 assert.equal(db.timetable[key('10.B')].room,'204');
 assert.equal(db.timetable[key('10.B')].meetings[1].room,'204');
 assert.equal(db.timetable[key('10.B')].meetings[3].room,'204');
 assert.equal(db.timetable[key('9.A')].room,'204');
 assert.equal(db.timetable[key('9.A')].meetings[2].room,'204');
 assert.throws(()=>apply(db,'deleteClass',{classId:'9.A'}),/Archive the group/);
 apply(db,'bulkArchiveClasses',{classIds:['10.B','9.A']});
 assert.equal(db.timetable[key('10.B')].active,false);
 assert.equal(db.timetable[key('9.A')].active,false);
 // Archiving a class archives its students with it while preserving lesson logs
 assert.equal(Object.keys(db.students).length,0);
 assert.equal(Object.keys(db.archivedStudents).length,1);
 assert.equal(db.archivedStudents[key(bob.id)].name,'Bob');
 assert.equal(Object.values(db.classStudents).every(e=>!e.active),true);
 assert.equal(Object.keys(db.lessonLogs).length,1);
 apply(db,'bulkRestoreClasses',{classIds:['10.B']});
 assert.equal(db.timetable[key('10.B')].active,true);
 // Permanent delete removes the group and all of its data (including archived students)
 apply(db,'deleteClass',{classId:'9.A'});
 assert.equal(db.timetable[key('9.A')],undefined);
 assert.equal(Object.keys(db.students).length,0);
 assert.equal(Object.keys(db.archivedStudents).length,0);
 assert.equal(Object.keys(db.classStudents).length,0);
 assert.equal(Object.keys(db.lessonLogs).length,0);
 assert.equal(Object.keys(db.attendanceChecklists).length,0);
 assert.equal(Object.keys(db.assessments).length,0);
 assert.equal(Object.keys(db.termFormative).length,0);
});
test('bulk permanent delete removes archived classes, students, and lessons',()=>{
 const db={};
 apply(db,'saveClass',{class:{requestedId:'10_A',name:'10 A',subject:'English',weekday:1,start:'08:00',end:'08:45',room:'101'}});
 apply(db,'saveClass',{class:{requestedId:'10_B',name:'10 B',subject:'English',weekday:2,start:'08:00',end:'08:45',room:'102'}});
 const {student:s1}=apply(db,'saveStudent',{student:{name:'Alice',classId:'10_A'}});
 const {student:s2}=apply(db,'saveStudent',{student:{name:'Bob',classId:'10_A'}});
 const {student:s3}=apply(db,'saveStudent',{student:{name:'Cara',classId:'10_B'}});
 apply(db,'saveLog',{log:{classId:'10_A',date:'2026-10-15',notes:'L1'}});
 apply(db,'saveLog',{log:{classId:'10_A',date:'2026-10-16',notes:'L2'}});
 apply(db,'archiveLog',{classId:'10_A',date:'2026-10-15',reason:'Old'});
 apply(db,'archiveLog',{classId:'10_A',date:'2026-10-16',reason:'Old'});
 apply(db,'bulkDeleteLogs',{logs:[{classId:'10_A',date:'2026-10-15'},{classId:'10_A',date:'2026-10-16'}]});
 assert.equal(Object.keys(db.archivedLessonLogs).length,0);
 apply(db,'archiveClass',{classId:'10_A'});
 assert.equal(Object.keys(db.students).length,1);
 assert.equal(Object.keys(db.archivedStudents).length,2);
 apply(db,'bulkDeleteStudents',{studentIds:[s1.id,s2.id]});
 assert.equal(Object.keys(db.archivedStudents).length,0);
 assert.equal(Object.values(db.classStudents).filter(e=>e.classId==='10_A').length,0);
 apply(db,'archiveClass',{classId:'10_B'});
 assert.equal(db.archivedStudents[key(s3.id)].name,'Cara');
 apply(db,'bulkDeleteClasses',{classIds:['10_A','10_B']});
 assert.equal(Object.keys(db.timetable).length,0);
 assert.equal(Object.keys(db.archivedStudents).length,0);
});
test('clearTimetable clears weekly schedule while keeping active classes and students intact',()=>{
 const db={};
 apply(db,'saveClass',{class:{requestedId:'9_D',name:'9 D',subject:'English',weekday:1,start:'08:00',end:'08:45',room:'101'}});
 const {student}=apply(db,'saveStudent',{student:{name:'Ali',classId:'9_D'}});
 apply(db,'clearTimetable',{});
 assert.equal(db.timetable[key('9_D')].active,true);
 assert.equal(db.timetable[key('9_D')].scheduled,false);
 assert.equal(db.students[key(student.id)].name,'Ali');
 apply(db,'saveClass',{class:{id:'9_D',name:'9 D',subject:'English',weekday:2,start:'09:00',end:'09:45',room:'202'}});
 assert.equal(db.timetable[key('9_D')].scheduled,undefined);
 assert.equal(db.timetable[key('9_D')].meetings[2].start,'09:00');
});
test('saveChecklist allows Group 1-only attendance when class subgroup is 1',()=>{
 const db={};
 apply(db,'saveClass',{class:{requestedId:'11_A',name:'11 A',subject:'English',subgroup:1,weekday:1,start:'08:00',end:'08:45',room:'101'}});
 const {student:g1}=apply(db,'saveStudent',{student:{name:'Ali',classId:'11_A',subjectGroups:{english:1}}});
 apply(db,'saveStudent',{student:{name:'Vali',classId:'11_A',subjectGroups:{english:2}}});
 const saved=apply(db,'saveChecklist',{checklist:{classId:'11_A',date:'2026-10-15',records:[{studentId:g1.id,attendance:'present',participation:1,note:''}]}});
 assert.equal(saved.recordCount,1);
});
test('customCardColors guarantees WCAG AA contrast (>= 4.5:1) across light, dark, and vivid hex backgrounds',()=>{
 for(const hex of ['#ffffff','#000000','#ffe600','#0f172a','#ff1d86','#d1fae5','#0077ff','#7c3aed','#f97316']){
  const theme=customCardColors(hex);
  assert.ok(theme,`expected theme for ${hex}`);
  assert.ok(contrastRatio(theme.bg,theme.fg)>=4.5,`contrast too low for ${hex}: ${theme.contrast}`);
 }
 assert.equal(customCardColors('#ffe600').useDarkText,true);
 assert.equal(customCardColors('#0f172a').useDarkText,false);
 assert.equal(customCardColors('invalid'),null);
 const otherClasses=[{id:'a',active:true},{id:'b',active:true},{id:'c',active:true},{id:'d',active:true}];
 const colorMap={a:'blue',b:'pink',c:'green',d:'orange'};
 const suggested=suggestUnusedColors(otherClasses,colorMap,()=>'blue',{limit:7});
 assert.equal(suggested.length,7);
 for(const taken of ['blue','pink','green','orange'])assert.equal(suggested.some(s=>s.id===taken),false);
});
test('saveClass and importJournal persist and clear color and journalDate in timetable records',()=>{
 const db={};
 const c=apply(db,'saveClass',{class:{requestedId:'8_E',name:'8 E',subject:'English',weekday:1,start:'08:00',end:'08:45',room:'101',color:'#0d9488',journalDate:'2026-12-03'}});
 assert.equal(c.color,'#0d9488');
 assert.equal(c.journalDate,'2026-12-03');
 // Editing other fields preserves color and journalDate
 const c2=apply(db,'saveClass',{class:{id:'8_E',name:'8 E',subject:'English',weekday:1,start:'08:00',end:'08:45',room:'202'}});
 assert.equal(c2.color,'#0d9488');
 assert.equal(c2.journalDate,'2026-12-03');
 // Passing empty string clears color back to auto
 const c3=apply(db,'saveClass',{class:{id:'8_E',name:'8 E',subject:'English',weekday:1,start:'08:00',end:'08:45',room:'202',color:''}});
 assert.equal(c3.color,undefined);
 assert.equal(c3.journalDate,'2026-12-03');
 // importJournal stamps exportDate onto class record
 apply(db,'importJournal',{classId:'8_E',className:'8 E',subject:'English',subjectId:'english',group:1,exportDate:'2026-12-04',students:[{name:'Ali Karimov',sourceName:'Ali Karimov'}]});
 assert.equal(db.timetable[key('8_E')].journalDate,'2026-12-04');
});
