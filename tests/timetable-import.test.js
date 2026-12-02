const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = require('node:path');
const root = path.join(__dirname,'..');
const context = vm.createContext({});
const load = name => vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),context);
load('timetable-model.js');
for (const file of ['AppsScript','Sheets','ClassesAndLogs','Validation','TimetableImport']) load('AppsScript/' + file + '.gs');

test('normalization preserves empty columns, bells, custom times and the first nonoverlapping slot', async () => {
  const {tagTable} = await import('../timetable-extract.mjs');
  const word = (text,x,y) => ({text,x,y,width:20,height:8});
  assert.match(tagTable([word('Monday',100,10),word('Tuesday',200,10),word('Wednesday',300,10),
    word('08:00',10,30),word('9B',100,30),word('10C',300,30)]),/08:00 \| \[Monday\] 9B \| \[Wednesday\] 10C/);
  const input = {day:'Tuesday',type:'eca',classGroup:'9B',startTime:'13:15',endTime:'14:00'};
  const result = context.normalizeTimetableSlots([input,{...input,classGroup:'overlap',periodNumber:3},
    {...input,day:'Wed',classGroup:'Free'}, {...input,day:'Sun'}, {day:'Sat',periodNumber:2,classGroup:'7A'}]);
  assert.equal(result.length,2); assert.equal(result[0].shift,'Afternoon'); assert.equal(result[0].periodNumber,1);
  assert.equal(result[1].timeRange,'08:50–09:35');
});

test('two shifts expand and shrink to exact weekly end times',() => {
  const early = {start:'13:15',end:'14:00'}, late = {start:'15:15',end:'16:00'};
  for (const [schedule,end] of [[[],'12:55'],[[early],'14:00'],[[early,late],'16:00'],[[early],'14:00'],[[],'12:55']]) {
    const periods = context.timetablePeriods(schedule,[]);
    assert.equal(periods.filter(p => p.shift==='Morning').length,6);
    assert.equal(periods.at(-1).end,end);
    assert.ok(periods.every(p => p.end <= end));
  }
});

test('upgrade and approval preserve physical columns, formulas, identities, and prevent stale replacement',() => {
  const headers = ['Room','Class ID','Weekday','Extra formula','Start time','End time','Active','Class name','Subject','Updated at','Additional meetings JSON'];
  const data = [headers.slice(),['101','old-id',1,'=1+2','08:00','08:45',true,'9B','Math','old','[]']];
  let locked = false, batches = 0;
  const sheet = {
    getLastColumn:() => data[0].length,getLastRow:() => data.length,getMaxRows:() => 200,getMaxColumns:() => 26,
    getRange(r,c,h,w) {
      const read = fn => Array.from({length:h},(_,i) => Array.from({length:w},(_,j) => fn(data[r-1+i]?.[c-1+j] ?? '')));
      return {getValues:() => read(v => v === '=1+2' ? 3 : v),getDisplayValues:() => read(v=>String(v)),
        getFormulas:() => read(v=>v === '=1+2' ? v : ''),setValues(values) {
          assert.ok(locked);
          if (r>1) batches++;
          values.forEach((row,i) => row.forEach((v,j) => { (data[r-1+i] ||= [])[c-1+j] = v; }));
        }};
    }
  };
  Object.assign(context,{spreadsheet_:() => ({getSheetByName:() => sheet}),archiveHash_:obj=>JSON.stringify(obj),
    LockService:{getScriptLock:() => ({waitLock(){assert.equal(locked,false);locked=true;},releaseLock(){locked=false;}})},
    timestamp_:()=>'today', Utilities:{getUuid:crypto.randomUUID}, SpreadsheetApp:{flush(){}}, refreshWeeklyView_:()=>{}});
  const revision = context.timetableRevision_(sheet);
  assert.equal(context.timetableClass_(context.timetableRows_(sheet)[0]).shift,'Morning');
  const slots = context.normalizeTimetableSlots([{classGroup:'9B',day:'Mon',periodNumber:1},
    {day:'Sat',startTime:'13:15',endTime:'14:00',type:'eca',classGroup:'Club'}]);
  const result = context.replaceTimetable_({slots,revision});
  assert.equal(result.classes.length,2);assert.equal(result.classes[0].id,'old-id');assert.equal(result.classes[1].shift,'Afternoon');
  assert.deepEqual(data[0].slice(0,headers.length),headers);assert.equal(data[1][3],'=1+2');assert.equal(batches,1);
  assert.throws(()=>context.replaceTimetable_({slots,revision}),/changed/);
  const width = data[0].length;context.ensureTimetableSheetSchema(sheet);assert.equal(data[0].length,width);
  assert.equal(locked,false);
});

test('DeepSeek receives the slots-only contract and invalid envelopes cannot enter review',() => {
  let payload, answer = {slots:[{day:'Mon',classGroup:'9B',teacher:'omit'}]};
  context.PropertiesService = {getScriptProperties:()=>({getProperty:name=>name==='DEEPSEEK_API_KEY'?'fixture-only':null})};
  context.UrlFetchApp = {fetch(url,options) {
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(options.headers.Authorization,'Bearer fixture-only'); payload=JSON.parse(options.payload);
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]})};
  }};
  const result = context.extractTimetable_({text:'Mon 9B'});
  assert.deepEqual(Object.keys(result),['slots']);assert.equal(result.slots[0].teacher,undefined);
  assert.deepEqual(payload.response_format,{type:'json_object'});assert.equal(payload.temperature,0);
  answer={teacher:'unexpected',slots:[]};assert.throws(()=>context.extractTimetable_({text:'Mon 9B'}),/could not finish/);
});
