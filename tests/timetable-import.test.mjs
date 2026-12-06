import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mutation,key} from '../src/data-model.js';
import {extractionDraft,importClasses,parseTimetableLabel,matchTimetableDraftsToClasses} from '../src/timetable-format.js';
import {createTimetableApi} from '../server/timetable-api.mjs';
const ctx={uuid:()=>crypto.randomUUID(),today:'2026-10-16',timestamp:1234};
const sample={classes:[{groupId:'8E',name:'8E',subject:'English',meetings:[{weekday:1,start:'08:00',end:'08:45',room:'14'},{weekday:3,start:'09:00',end:'09:45',room:'14'}]}],warnings:[]};
const image='data:image/png;base64,iVBORw0KGgo=';
test('extraction is allowlisted and converts to the existing Firebase timetable shape',()=>{
  const value=structuredClone(sample);value.classes[0].id='overwrite';value.classes[0].path='other-user';value.classes[0].active=false;
  const drafts=extractionDraft(value);const out=mutation({},'importTimetable',{classes:importClasses(drafts.classes)},ctx);
  assert.equal(out.result,'reload');const record=out.changes['timetable/'+key('8E')];
  assert.equal(record.active,true);assert.equal(record.revision,1);assert.equal(record.meetings[3].start,'09:00');assert.equal(record.path,undefined);
  assert.throws(()=>extractionDraft({classes:[{meetings:[]}]}),/invalid/);
});
test('batch import rejects conflicts without changing any existing record',()=>{
  const classes=importClasses(extractionDraft(sample).classes),db={};
  const first=mutation(db,'importTimetable',{classes},ctx);assert.deepEqual(db,{});
  const populated={timetable:{[key('8E')]:first.changes['timetable/'+key('8E')]}};
  const before=structuredClone(populated);
  assert.throws(()=>mutation(populated,'importTimetable',{classes},ctx),/unavailable/);assert.deepEqual(populated,before);
  assert.throws(()=>mutation({},'importTimetable',{classes:[classes[0],{...classes[0],requestedId:'8F'}]},ctx),/overlaps/);
  assert.throws(()=>mutation({},'importTimetable',{classes:[{...classes[0],id:'8E'}]},ctx),/only add/);
  assert.throws(()=>mutation({},'importTimetable',{classes:[]},ctx),/1–100/);
  assert.throws(()=>mutation({},'importTimetable',{classes:[{...classes[0],subject:''}]},ctx),/subject/);
  assert.throws(()=>mutation({},'importTimetable',{classes:[{...classes[0],meetings:[{weekday:1,start:'08:15',end:'09:00',room:''}]}]},ctx),/overlap/);
});
async function apiTest(run,options={}){
  let calls=[];
  const handler=createTimetableApi({env:{DEEPSEEK_API_KEY:'test-private-key'},verifyToken:async token=>{if(token!=='valid')throw new Error('expired');return {uid:'teacher',firebase:{sign_in_provider:'google.com'}};},fetchImpl:async(url,opts)=>{calls.push([url,opts]);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(sample)}}]}));},...options});
  const server=http.createServer((req,res)=>handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}/api/timetable/extract`;
  const send=(body={image},headers={})=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer valid',...headers},body:JSON.stringify(body)});
  try{await run({send,calls,url});}finally{await new Promise(resolve=>server.close(resolve));}
}
test('authenticated API forwards image to DeepSeek flash and returns editable suggestions',async()=>{
  await apiTest(async({send,calls})=>{const res=await send();assert.equal(res.status,200);const data=await res.json();assert.equal(data.classes[0].requestedId,'8E');assert.equal(calls.length,1);
    const [url,opts]=calls[0],body=JSON.parse(opts.body);assert.equal(url,'https://api.deepseek.com/chat/completions');assert.equal(body.model,'deepseek-flash');assert.equal(body.messages[1].content[1].image_url.url,image);assert.equal(body.response_format.type,'json_object');assert.equal(JSON.stringify(data).includes('test-private-key'),false);
  });
});
test('API blocks unauthenticated, cross-origin, remote URL and invalid image requests before provider use',async()=>{
  await apiTest(async({send,calls})=>{
    assert.equal((await send({image},{Authorization:'Bearer expired'})).status,401);
    assert.equal((await send({image},{Origin:'https://other.example'})).status,403);
    assert.equal((await send({image:'https://other.example/photo.png'})).status,400);
    assert.equal((await send({image:'data:image/png;base64,YmFk'})).status,400);
    assert.equal(calls.length,0);
  });
});
test('API explains provider failures without leaking provider payloads or key',async()=>{
  await apiTest(async({send})=>{const res=await send();assert.equal(res.status,502);assert.match((await res.json()).error,/balance/);},{fetchImpl:async()=>new Response('private provider error',{status:402})});
  await apiTest(async({send})=>{assert.equal((await send()).status,422);},{fetchImpl:async()=>new Response(JSON.stringify({choices:[{finish_reason:'length'}]}))});
});
test('hourly quota limits paid requests',async()=>{
  await apiTest(async({send,calls})=>{for(let i=0;i<12;i++)assert.equal((await send()).status,200);assert.equal((await send()).status,429);assert.equal(calls.length,12);});
});

test('ECA and Master class merge same-day multi-period and morning-to-afternoon sessions automatically',()=>{
  const out=extractionDraft({classes:[
    {groupId:'ECA',name:'ECA',subject:'English',activityType:'eca',meetings:[
      {weekday:3,start:'12:10',end:'12:55',room:''},
      {weekday:3,start:'13:30',end:'14:15',room:''},
      {weekday:1,start:'13:30',end:'14:15',room:''},
      {weekday:1,start:'14:20',end:'15:05',room:''}
    ]},
    {groupId:'MC',name:'MC',subject:'Master class',activityType:'master_class',meetings:[
      {weekday:5,start:'09:40',end:'10:25',room:''},
      {weekday:5,start:'10:30',end:'11:15',room:''}
    ]}
  ],warnings:[]});
  assert.deepEqual(out.classes[0].meetings,[
    {weekday:3,start:'12:10',end:'14:15',room:''},
    {weekday:1,start:'13:30',end:'15:05',room:''}
  ]);
  assert.deepEqual(out.classes[1].meetings,[{weekday:5,start:'09:40',end:'11:15',room:''}]);
});

test('API supports text timetable extraction, Hours mode, and Periods mode with Break Off (0 min)', async () => {
  await apiTest(async ({ send, calls }) => {
    const res1 = await send({
      text: 'Monday: Lesson 2 9B-1, Lesson 3 8E-1',
      timeMode: 'periods',
      bellSchedule: { dayStart: '08:00', afternoonStart: '13:30', periodMinutes: 45, breakMinutes: 0, periodsPerShift: 6 },
    });
    assert.equal(res1.status, 200);
    const body1 = JSON.parse(calls[0][1].body);
    assert.equal(body1.model, 'deepseek-chat');
    assert.match(body1.messages[1].content, /no break between periods/i);
    assert.match(body1.messages[1].content, /Lesson 2: 08:45–09:30/);

    const res2 = await send({
      text: 'Mon 08:30-09:15 Math 10A Room 204',
      timeMode: 'hours',
    });
    assert.equal(res2.status, 200);
    const body2 = JSON.parse(calls[1][1].body);
    assert.match(body2.messages[1].content, /exact 24-hour HH:MM clock times/i);
    assert.equal(/bell schedule \(45 min/i.test(body2.messages[1].content), false);
  });
});

test('parseTimetableLabel and matchTimetableDraftsToClasses align 9D-1/9D-2 with 9 D classes and preserve students on update', () => {
  assert.deepEqual(parseTimetableLabel('9D-1'), { raw: '9D-1', isStandardClass: true, baseClassId: '9_D', baseClassName: '9 D', subgroup: 1 });
  assert.deepEqual(parseTimetableLabel('8E-2'), { raw: '8E-2', isStandardClass: true, baseClassId: '8_E', baseClassName: '8 E', subgroup: 2 });
  assert.equal(parseTimetableLabel('ECA').isStandardClass, false);

  const existing = [
    { id: '9_D', name: '9 D', subject: 'English', active: true, weekday: 1, start: '08:00', end: '08:45', meetings: { 1: { weekday: 1, start: '08:00', end: '08:45', room: '' } }, revision: 1 },
    { id: '8_E', name: '8 E', subject: 'English', active: true, weekday: 1, start: '08:50', end: '09:35', meetings: { 1: { weekday: 1, start: '08:50', end: '09:35', room: '' } }, revision: 1 },
    { id: '11_A', name: '11 A', subject: 'English', active: true, weekday: 1, start: '09:40', end: '10:25', meetings: { 1: { weekday: 1, start: '09:40', end: '10:25', room: '' } }, revision: 1 },
  ];

  // STEP timetable subset: 9D-1, 8E-1, 11A-1 match existing classes; 9B-1 creates canonical 9 B (9_B); MC creates Master class
  const stepDrafts = extractionDraft({
    classes: [
      { groupId: '9D-1', name: '9D-1', subject: 'English', activityType: 'regular', meetings: [{ weekday: 1, start: '11:20', end: '12:05', room: '' }, { weekday: 2, start: '08:50', end: '09:35', room: '' }, { weekday: 3, start: '08:00', end: '08:45', room: '' }] },
      { groupId: '8E-1', name: '8E-1', subject: 'English', activityType: 'regular', meetings: [{ weekday: 1, start: '09:40', end: '10:25', room: '' }, { weekday: 4, start: '08:00', end: '08:45', room: '' }] },
      { groupId: '11A-1', name: '11A-1', subject: 'English', activityType: 'regular', meetings: [{ weekday: 3, start: '08:50', end: '09:35', room: '' }, { weekday: 4, start: '09:40', end: '10:25', room: '' }] },
      { groupId: '9B-1', name: '9B-1', subject: 'English', activityType: 'regular', meetings: [{ weekday: 1, start: '08:50', end: '09:35', room: '' }, { weekday: 2, start: '08:00', end: '08:45', room: '' }] },
      { groupId: 'MC', name: 'MC', subject: 'Master class', activityType: 'master_class', meetings: [{ weekday: 5, start: '09:40', end: '10:25', room: '' }, { weekday: 5, start: '10:30', end: '11:15', room: '' }] },
    ],
    warnings: [],
  }).classes;

  const matched = matchTimetableDraftsToClasses(stepDrafts, existing);
  assert.equal(matched[0].targetMode, 'update');
  assert.equal(matched[0].targetClassId, '9_D');
  assert.equal(matched[0].subgroup, 1);
  assert.equal(matched[3].targetMode, 'create');
  assert.equal(matched[3].requestedId, '9_B');
  assert.equal(matched[3].name, '9 B');
  assert.equal(matched[3].subgroup, 1);

  // Atomic importTimetable with allowUpdate=true updates 9_D, 8_E, 11_A without false collision against stale placeholder slots!
  const db = { timetable: Object.fromEntries(existing.map(c => [key(c.id), c])) };
  const payload = importClasses(matched.map(d => ({
    ...(d.targetMode === 'update' ? { id: d.targetClassId } : { requestedId: d.requestedId }),
    name: d.name,
    subject: d.subject,
    activityType: d.activityType,
    subgroup: d.subgroup,
    meetings: d.meetings,
  })));
  const out = mutation(db, 'importTimetable', { classes: payload, allowUpdate: true }, ctx);
  assert.equal(out.changes['timetable/' + key('9_D')].revision, 2);
  assert.equal(out.changes['timetable/' + key('9_D')].subgroup, 1);
  assert.equal(out.changes['timetable/' + key('8_E')].meetings[1].start, '09:40');
  assert.equal(out.changes['timetable/' + key('9_B')].name, '9 B');
  assert.equal(out.changes['timetable/' + key('MC')].meetings[5].end, '11:15');

  // If BOTH 9D-1 and 9D-2 appear in the same timetable, keep them separate so they never collide
  const bothGroups = matchTimetableDraftsToClasses([
    { requestedId: '9D-1', name: '9D-1', subject: 'English', activityType: 'regular', meetings: [{ weekday: 1, start: '08:00', end: '08:45', room: '' }] },
    { requestedId: '9D-2', name: '9D-2', subject: 'English', activityType: 'regular', meetings: [{ weekday: 1, start: '08:50', end: '09:35', room: '' }] },
  ], existing);
  assert.equal(bothGroups[0].requestedId, '9_D_g1');
  assert.equal(bothGroups[1].requestedId, '9_D_g2');
});

test('API switches between STEP prompt and custom questionnaire prompt', async () => {
  await apiTest(async ({ send, calls }) => {
    const resStep = await send({ image, profile: 'step', timeMode: 'periods' });
    assert.equal(resStep.status, 200);
    const stepBody = JSON.parse(calls[0][1].body);
    assert.match(stepBody.messages[0].content, /ECA and Master class/i);

    const resCustom = await send({
      text: 'Mon 08:30-09:15 11A-1 Physics Room 302',
      profile: 'custom',
      timeMode: 'hours',
      questionnaire: {
        timeMode: 'hours',
        groupMode: 'split_labels',
        subjectMode: 'single',
        singleSubject: 'Physics',
        mergeMode: 'none',
        customNote: 'Room numbers follow subject',
      },
    });
    assert.equal(resCustom.status, 200);
    const customBody = JSON.parse(calls[1][1].body);
    assert.match(customBody.messages[0].content, /timetable extraction engine/i);
    assert.match(customBody.messages[1].content, /Single default subject "Physics"/);
    assert.match(customBody.messages[1].content, /Keep each period as a separate meeting/);
    assert.match(customBody.messages[1].content, /Room numbers follow subject/);
  });
});

test('API falls back to OpenRouter google/gemini-3.1-flash-lite when DeepSeek returns malformed JSON', async () => {
  const recorded = [];
  await apiTest(
    async ({ send }) => {
      const res = await send({ image, profile: 'step', timeMode: 'periods' });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.provider, 'openrouter:google/gemini-3.1-flash-lite');
      assert.equal(data.classes[0].requestedId, '8E');
      assert.equal(recorded.length, 2);
      assert.equal(recorded[0][0], 'https://api.deepseek.com/chat/completions');
      assert.equal(recorded[1][0], 'https://openrouter.ai/api/v1/chat/completions');
      const orBody = JSON.parse(recorded[1][1].body);
      assert.equal(orBody.model, 'google/gemini-3.1-flash-lite');
      assert.equal(JSON.stringify(data).includes('test-openrouter-key'), false);
    },
    {
      env: {
        DEEPSEEK_API_KEY: 'test-private-key',
        OPENROUTER_API_KEY: 'test-openrouter-key',
        OPENROUTER_MODELS: 'google/gemini-3.1-flash-lite',
      },
      fetchImpl: async (url, opts) => {
        recorded.push([url, opts]);
        if (recorded.length === 1) {
          return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"classes":[{"groupId":"9B-1" "name":"9B-1"}]}' } }] }));
        }
        return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(sample) } }] }));
      },
    },
  );
});

test('deleteClass removes all class residue so re-importing the same ID succeeds with revision 1', () => {
  const applyChanges = (db, changes) => {
    for (const [path, val] of Object.entries(changes)) {
      const [section, id] = path.split('/');
      db[section] ??= {};
      if (val === null) delete db[section][id];
      else db[section][id] = val;
    }
  };
  const db = { timetable: {}, students: {}, classStudents: {}, lessonLogs: {}, attendanceChecklists: {}, archivedStudents: {}, archivedLessonLogs: {}, assessments: {}, archivedAssessments: {}, termFormative: {} };

  // 1. Import 9_B
  const imp1 = mutation(db, 'importTimetable', {
    classes: importClasses([{ requestedId: '9_B', name: '9 B', subject: 'English', subgroup: 1, meetings: [{ weekday: 1, start: '08:50', end: '09:35', room: '' }] }]),
    allowUpdate: true,
  }, ctx);
  applyChanges(db, imp1.changes);
  assert.equal(db.timetable[key('9_B')].revision, 1);

  // 2. Archive 9_B -> ID is still reserved (cannot create new 9_B while archived)
  const arch = mutation(db, 'archiveClass', { classId: '9_B' }, ctx);
  applyChanges(db, arch.changes);
  assert.equal(db.timetable[key('9_B')].active, false);
  assert.throws(
    () => mutation(db, 'importTimetable', {
      classes: importClasses([{ requestedId: '9_B', name: '9 B', subject: 'English', meetings: [{ weekday: 1, start: '08:50', end: '09:35', room: '' }] }]),
      allowUpdate: true,
    }, ctx),
    /Class ID is unavailable/,
  );

  // 3. Permanently delete 9_B -> zero residue left in timetable, re-import succeeds at revision 1
  const del = mutation(db, 'deleteClass', { classId: '9_B' }, ctx);
  applyChanges(db, del.changes);
  assert.equal(db.timetable[key('9_B')], undefined);

  const imp2 = mutation(db, 'importTimetable', {
    classes: importClasses([{ requestedId: '9_B', name: '9 B', subject: 'English', subgroup: 1, meetings: [{ weekday: 1, start: '08:50', end: '09:35', room: '' }] }]),
    allowUpdate: true,
  }, ctx);
  applyChanges(db, imp2.changes);
  assert.equal(db.timetable[key('9_B')].revision, 1);
  assert.equal(db.timetable[key('9_B')].active, true);
});

test('matchTimetableDraftsToClasses matches existing 9B-1/9_B classes, merges duplicate rows, and avoids false already-exists collisions', () => {
  const existing = [
    { id: '9B-1', name: '9B-1', subject: 'English', subgroup: 1, active: true },
    { id: '9_D', name: '9 D', subject: 'English', subgroup: 1, active: true },
    { id: 'ECA', name: 'ECA', subject: 'ECA', activityType: 'eca', active: true },
  ];
  const drafts = [
    // Duplicate rows for 9B-1 in the same extraction batch
    { requestedId: '9B-1', name: '9B-1', subject: 'English', subgroup: 1, activityType: 'regular', meetings: [{ weekday: 1, start: '08:50', end: '09:35', room: '' }] },
    { requestedId: '9_B', name: '9 B', subject: 'English', subgroup: 1, activityType: 'regular', meetings: [{ weekday: 2, start: '08:00', end: '08:45', room: '' }] },
    // True split-subgroup batch where Group 1 already exists as 9_D and Group 2 is new
    { requestedId: '9D-1', name: '9D-1', subject: 'English', subgroup: 1, activityType: 'regular', meetings: [{ weekday: 1, start: '09:40', end: '10:25', room: '' }] },
    { requestedId: '9D-2', name: '9D-2', subject: 'English', subgroup: 2, activityType: 'regular', meetings: [{ weekday: 3, start: '09:40', end: '10:25', room: '' }] },
    // Existing activity
    { requestedId: 'ECA', name: 'ECA', subject: 'ECA', subgroup: null, activityType: 'eca', meetings: [{ weekday: 3, start: '12:10', end: '14:15', room: '' }] },
  ];

  const matched = matchTimetableDraftsToClasses(drafts, existing);
  assert.equal(matched.length, 4);

  const b = matched.find(c => c.targetClassId === '9B-1');
  assert.ok(b, '9B-1 / 9 B should merge and match existing 9B-1');
  assert.equal(b.targetMode, 'update');
  assert.equal(b.meetings.length, 2);

  const d1 = matched.find(c => c.targetClassId === '9_D');
  assert.ok(d1, '9D-1 should match existing 9_D even when 9D-2 is also in the batch');
  assert.equal(d1.targetMode, 'update');

  const d2 = matched.find(c => c.requestedId === '9_D_g2');
  assert.ok(d2, '9D-2 should become a new separate class 9_D_g2');
  assert.equal(d2.targetMode, 'create');

  const eca = matched.find(c => c.targetClassId === 'ECA');
  assert.ok(eca && eca.targetMode === 'update');
});
