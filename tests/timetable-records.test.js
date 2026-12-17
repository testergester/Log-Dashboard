const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sheets = {};
function sheet(name, data) {
  const textCells=new Set();
  function store(r,c,v) {
    // Simulate an automatic-format Sheets cell interpreting an exponent.
    data[r-1]||=[];
    data[r-1][c-1]=v==='8E-1' && !textCells.has(r+','+c) ? '8.00E-01' : v;
  }
  return sheets[name] = {
    data, getMaxRows:()=>1000, getLastRow:()=>data.length, getLastColumn:()=>data[0].length,
    appendRow(row) { const r=data.length+1; row.forEach((v,j)=>store(r,j+1,v)); },
    getRange(r,c,h=1,w=1) { return {
      getDisplayValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>String(data[r+i-1]?.[c+j-1]??''))),
      getValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>data[r+i-1]?.[c+j-1]??'')),
      setNumberFormat(format) { if(format==='@') textCells.add(r+','+c); },
      setValues(values) { values.forEach((row,i)=>{row.forEach((v,j)=>store(r+i,c+j,v));}); }
    }; }
  };
}
const timetableHeaders = ['Class ID','Class name','Subject','Weekday','Start time','End time','Room','Active','Updated at','Additional meetings JSON'];
const timetable = sheet('Timetable', [timetableHeaders,
  ['11A','11A','English',3,'08:50','09:35','Wednesday room',true,'',''],
  ['11A','11A','English',4,'09:40','10:25','Thursday room',true,'',''],
  ['9D','9D','English',1,'11:20','12:05','Archived room',false,'',''],
  ['9D','9D','English',2,'08:50','09:35','Tuesday room',true,'',JSON.stringify([{weekday:3,start:'08:00',end:'08:45',room:'Extra room'}])]
]);
sheet('LessonLogs',[Array(15).fill('Header')]);
sheet('AttendanceChecklists',[Array(5).fill('Header')]);
sheet('Students',[Array(4).fill('Header'),['student','Test student','','11A']]);
sheet('ClassStudents',[Array(6).fill('Header'),['11A','student','2026-01-01','',true,'']]);
sheet('StudentMeetingRecords',[Array(8).fill('Header')]);
const context=vm.createContext({
  DASHBOARD:{timetable:'Timetable',logs:'LessonLogs',checklists:'AttendanceChecklists',students:'Students',
    enrollments:'ClassStudents',studentRecords:'StudentMeetingRecords',archivedStudents:'ArchivedStudents',
    timetableHeaders,logHeaders:Array(15),checklistHeaders:Array(5)},
  LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
  Utilities:{getUuid:()=> 'revision'},
  SpreadsheetApp:{flush(){}},
  enrolledOn_:row=>String(row[4]).toLowerCase()!=='false'
});
for(const name of ['Sheets.gs','Validation.gs','ClassesAndLogs.gs','Attendance.gs']) {
  vm.runInContext(fs.readFileSync('AppsScript/'+name,'utf8'),context);
}
context.spreadsheet_=()=>({getSheetByName:name=>sheets[name]});
context.timestamp_=()=> 'now';
let saved=context.saveLog_({log:{classId:'11A',date:'2026-10-08',notes:'Thursday lesson'}});
assert.equal(saved.start,'09:40'); assert.equal(saved.end,'10:25'); assert.equal(saved.room,'Thursday room');
saved=context.saveLog_({log:{classId:'11A',date:'2026-10-07',notes:'Wednesday lesson'}});
assert.equal(saved.start,'08:50'); assert.equal(saved.room,'Wednesday room');
saved=context.saveLog_({log:{classId:'9D',date:'2026-10-07',notes:'Extra meeting'}});
assert.equal(saved.start,'08:00'); assert.equal(saved.room,'Extra room');
const checklist=context.saveChecklist_({checklist:{classId:'11A',date:'2026-10-08',records:[{
  studentId:'student',attendance:'present',participation:0,note:''
}]}});
assert.equal(checklist.checklist.classInfo.start,'09:40');
assert.equal(checklist.checklist.classInfo.room,'Thursday room');
// Timetable changes do not rewrite a recorded historical snapshot.
timetable.data[2][4]='10:30';timetable.data[2][5]='11:15';
saved=context.saveLog_({log:{classId:'11A',date:'2026-10-08',notes:'Updated note'}});
assert.equal(saved.start,'09:40');assert.equal(saved.notes,'Updated note');
saved=context.saveLog_({log:{classId:'11A',date:'2026-10-08',notes:'Updated note',lessonStatus:'Taught with another group',unit:'Unit 3',lessonTitle:'Travel',nextClassNotes:'Bring maps'}});
assert.equal(saved.unit,'Unit 3');assert.equal(saved.lessonTitle,'Travel');assert.equal(saved.nextClassNotes,'Bring maps');
assert.equal(saved.lessonStatus,'Taught with another group');
saved=context.saveLog_({log:{classId:'11A',date:'2026-10-08',notes:'Legacy client update'}});
assert.equal(saved.unit,'Unit 3','omitted lesson details are preserved');
for (const attendance of ['late','excused']) {
  const result = context.saveChecklist_({checklist:{classId:'11A',date:'2026-10-08',revision:'revision',records:[{studentId:'student',attendance,participation:attendance==='late'?1:0,note:''}]}});
  assert.equal(result.checklist.records[0].attendance,attendance);
  assert.equal(context.parseChecklistJson_(JSON.stringify(result.checklist),'11A','2026-10-08','revision').records[0].attendance,attendance);
}
assert.throws(() => context.saveChecklist_({checklist:{classId:'11A',date:'2026-10-08',revision:'revision',records:[{studentId:'student',attendance:'excused',participation:1,note:''}]}}),/Excused students/);
assert.throws(() => context.saveChecklist_({checklist:{classId:'11A',date:'2026-10-08',revision:'revision',records:[{studentId:'student',attendance:'other',participation:0,note:''}]}}),/Invalid attendance/);


const group='8E-1', date='2026-12-14';
timetable.data.push([group,group,'English',1,'08:00','08:45','',true,'','']);
sheets.ClassStudents.data.push([group,'student','2026-01-01','',true,'']);
const request={classId:group,date,records:[{studentId:'student',attendance:'present',participation:0,note:''}]};
context.saveChecklist_({checklist:request});
const tab=sheets.AttendanceChecklists;

const row=context.rows_(tab).at(-1);
assert.equal(context.parseChecklistJson_(row[4],row[0],row[1],row[2]).classId,group);
assert.throws(()=>context.parseChecklistJson_(row[4],'8.00E-01',date,row[2]),/identifiers do not match/);
context.saveChecklist_({checklist:{...request,revision:row[2],records:[{...request.records[0],attendance:'late'}]}});
assert.equal(tab.data.filter(r=>r[1]===date).length,1);
for(const notes of ['Original','Correction']) context.saveLog_({log:{classId:group,date,notes}});
const logs=sheets.LessonLogs.data.filter(r=>r[1]===date);
assert.equal(logs.length,1);
assert.equal(logs[0][0],group);
assert.equal(logs[0][2],group);
assert.equal(logs[0][7],'Correction');
console.log('Timetable record checks passed.');
