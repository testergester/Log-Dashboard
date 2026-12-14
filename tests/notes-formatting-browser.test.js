const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
fs.mkdirSync(path.join(__dirname,'..','screenshots'),{recursive:true});
const {chromium} = require('playwright');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  try {
    const page=await browser.newPage({viewport:{width:1414,height:827}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const names=['9B','9D','8E','11A','10B','9A','10A','11B'];
    const matrix=[[null,'9B','9D','8E',null],['9B','9D','11A','10B',null],['8E','9A','9B','11A',null],['10B','10A','9A',null,null],['9D','11B','11B','10A',null],['9A','8E',null,null,null]];
    const times=[['08:00','08:45'],['08:50','09:35'],['09:40','10:25'],['10:30','11:15'],['11:20','12:05'],['12:10','12:55']];
    const classes=names.map(id=>({id,name:id,subject:'English',active:true,
      meetings:matrix.flatMap((row,period)=>row.flatMap((name,day)=>name===id?[{weekday:day+1,start:times[period][0],end:times[period][1],room:"Umar's room"}]:[]))}));
    const students=Array.from({length:18},(_,i)=>({id:'s'+i,name:'Student '+String(i+1).padStart(2,'0')}));
    const payload={classes,students,enrollments:students.map(s=>({classId:'10A',studentId:s.id,active:true})),
      logs:[{classId:'10A',date:'2026-10-06',className:'10A',subject:'English',start:'10:30',end:'11:15',notes:'Previous lesson note',lessonStatus:'Skipped'}],
      checklists:[],studentRecords:[],archivedStudents:[],meetingScheduleVersion:1,studentArchiveVersion:1,extendedAttendanceVersion:1,lessonDetailsVersion:1};
    let revision=0;
    await page.route('https://script.google.com/**',route=>{
      const request=route.request().postDataJSON();
      let data;
      if(request.action==='load')data=payload;
      else if(request.action==='saveLog'||request.action==='editLog') {
        data={...request.log,className:'10A',subject:'English',start:'11:20',end:'12:05',room:"Umar's room",updatedAt:'now'};
        payload.logs=payload.logs.filter(log=>log.classId!==data.classId||log.date!==data.date).concat(data);
      } else if(request.action==='saveChecklist') {
        const input=request.checklist;
        data={classId:input.classId,date:input.date,revision:'r'+(++revision),updatedAt:'now',
          checklist:{classInfo:{id:input.classId},records:input.records}};
        payload.checklists=[{...data,records:input.records}];
        payload.studentRecords=input.records.map(record=>({...record,classId:input.classId,date:input.date}));
      } else throw new Error('Unexpected action '+request.action);
      return route.fulfill({contentType:'application/json',body:JSON.stringify({requestId:request.requestId,ok:true,data})});
    });
    await page.route('http://localhost/**',route=>{
      const file=path.basename(new URL(route.request().url()).pathname)||'index.html';
      return route.fulfill({contentType:file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'application/javascript',body:fs.readFileSync(path.join(__dirname,'..',file))});
    });
    await page.addInitScript(()=>localStorage.setItem('teaching-dashboard-session','fixture-session'));
    await page.goto('http://localhost/index.html');
    await page.locator('.class-filter').first().waitFor();
    await page.evaluate(()=>{changeDate('2026-10-08');state.selectedClassId='10A';render();});
    const history=page.locator('#previous-records');
    const summary=history.locator('summary');
    assert.equal(await history.evaluate(el=>el.open),false,'history starts collapsed so the roster is easy to reach');
    assert.match(await page.locator('#previous-records-hint').innerText(),/1 saved lesson.*Oct 6/);
    assert.equal(await page.locator('.lesson-column > #previous-records').count(),1,'history belongs to the lesson column');
    assert.equal(await page.evaluate(()=>!!(document.querySelector('#previous-records').compareDocumentPosition(document.querySelector('.lesson-surface')) & Node.DOCUMENT_POSITION_FOLLOWING)),true,'history precedes the editor in DOM order');
    await summary.click();
    assert.equal(await page.locator('.previous-note').first().isVisible(),true);
    await page.evaluate(() => {
      state.logs = Array.from({length: 12}, (_, index) => ({
        classId: '10A', date: '2026-09-' + String(index + 1).padStart(2, '0'),
        notes: 'Earlier lesson ' + (index + 1)
      })).concat(state.logs);
      renderPreviousNotes();
    });
    const noteDates = await page.locator('.previous-note-date').allTextContents();
    assert.match(noteDates[0],/Oct 6, 2026/);
    assert.match(noteDates.at(-1),/Sep 1, 2026/);
    assert.match(await page.locator('#previous-records-hint').innerText(),/Latest:.*Oct 6/);
    const notesAtTop = () => page.locator('#previous-notes-list').evaluate(el =>
      el.scrollHeight > el.clientHeight && el.scrollTop <= 1);
    assert.equal(await notesAtTop(),true,'newest note is visible after rendering');
    await page.locator('#previous-notes-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await summary.click();
    await summary.click();
    await page.waitForFunction(() => {
      const el = document.querySelector('#previous-notes-list');
      return el.scrollTop <= 1;
    });
    await page.evaluate(() => {
      state.attendanceHistory = [{classId: '10A', date: '2026-10-06'}];
      state.attendanceHistoryIndex = 0;
      state.studentRecords = [
        {classId: '10A', date: '2026-10-06', studentId: 's0', attendance: 'absent'},
        {classId: '10A', date: '2026-10-06', studentId: 's1', attendance: 'present', participation: 0}
      ];
      renderAttendanceHistory();
    });
    assert.equal(await page.locator('.attendance-history-row.is-absent').count(),1);
    assert.equal(await page.locator('.attendance-history-row.is-absent').evaluate(el => getComputedStyle(el).backgroundColor),'rgb(255, 240, 223)');
    assert.equal(await page.locator('.attendance-history-row:not(.is-absent)').count(),1);
    await summary.press('Space');
    assert.equal(await history.evaluate(el=>el.open),false,'keyboard can collapse the disclosure');
    const search=page.getByRole('searchbox',{name:'Find a student'});
    assert.equal(await search.getAttribute('placeholder'),'Find a student');
    await search.fill('Student 01');
    assert.equal(await page.locator('.student-row:visible').count(),1);
    await search.fill('');
    const firstRow=page.locator('.student-row').first();
    const secondRow=page.locator('.student-row').nth(1);
    await firstRow.getByRole('button',{name:'Late',exact:true}).click();
    await firstRow.getByRole('button',{name:/Participation \+1/}).click();
    await secondRow.getByRole('button',{name:'Excused',exact:true}).click();
    assert.equal(await secondRow.getByRole('button',{name:/Participation \+1/}).isDisabled(),true);
    assert.match(await page.locator('#checklist-stats').innerText(),/1 late[\s\S]*1 excused/);
    await page.getByRole('textbox',{name:'Unit',exact:true}).fill('Unit 3');
    await page.getByRole('textbox',{name:'Lesson title',exact:true}).fill('Travel plans');
    await page.getByRole('textbox',{name:'Notes for next class',exact:true}).fill('Bring maps');
    const notes=page.locator('#lesson-notes');
    await notes.fill('Bold and italic');
    const selectText=async word=>page.evaluate(word=>{
      const editor=document.querySelector('#lesson-notes');
      const walker=document.createTreeWalker(editor,NodeFilter.SHOW_TEXT);
      let node;
      while(node=walker.nextNode()) {
        const index=node.textContent.indexOf(word);
        if(index>=0){const range=document.createRange();range.setStart(node,index);range.setEnd(node,index+word.length);
          const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);return;}
      }
      throw new Error('Cannot select '+word);
    },word);
    await selectText('Bold');
    await page.getByRole('button',{name:'Bold',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Bold',exact:true}).getAttribute('aria-pressed'),'true');
    await selectText('italic');
    await page.getByRole('button',{name:'Italic',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Italic',exact:true}).getAttribute('aria-pressed'),'true');
    await page.locator('#save-all-button').click();
    await page.getByText('Lesson and available attendance records saved.',{exact:false}).waitFor();
    const saved=payload.logs.find(log=>log.date==='2026-10-08');
    assert.match(saved.notes,/<strong>Bold<\/strong>/);
    assert.match(saved.notes,/<em>italic<\/em>/);
    assert.equal(saved.unit,'Unit 3');assert.equal(saved.lessonTitle,'Travel plans');assert.equal(saved.nextClassNotes,'Bring maps');
    assert.equal(payload.studentRecords[0].attendance,'late');assert.equal(payload.studentRecords[0].participation,1);
    assert.equal(payload.studentRecords[1].attendance,'excused');assert.equal(payload.studentRecords[1].participation,0);
    await page.reload();
    await page.locator('.class-filter').first().waitFor();
    await page.evaluate(()=>{changeDate('2026-10-08');state.selectedClassId='10A';render();});
    assert.equal(await notes.locator('strong').textContent(),'Bold');
    assert.equal(await notes.locator('em').textContent(),'italic');
    assert.equal(await page.locator('#lesson-unit').inputValue(),'Unit 3');
    assert.equal(await page.locator('#lesson-lessonTitle').inputValue(),'Travel plans');
    assert.equal(await page.locator('#lesson-nextClassNotes').inputValue(),'Bring maps');
    const legacySave = await page.evaluate(async()=>{
      state.lessonDetailsReady=false;
      const saved=await saveCurrentLesson();
      state.lessonDetailsReady=true;
      return saved;
    });
    assert.equal(legacySave,false,'an old deployment cannot silently discard details');
    assert.equal(await page.locator('#lesson-unit').inputValue(),'Unit 3','failed saves preserve input');
    await page.evaluate(()=>openRecordDialog(logFor('10A','2026-10-08'),false));
    assert.equal(await page.locator('#record-unit').inputValue(),'Unit 3');
    await page.locator('#record-nextClassNotes').fill('Review the map activity');
    await page.locator('#record-confirm').click();
    await page.waitForFunction(()=>!document.querySelector('#record-dialog').open);
    assert.equal(payload.logs.find(log=>log.date==='2026-10-08').nextClassNotes,'Review the map activity');
    await page.evaluate(()=>{
      state.selectedDate='2026-10-09';renderPreviousNotes();state.selectedDate='2026-10-08';
    });
    assert.match(await page.locator('#previous-notes-list').textContent(),/Unit: Unit 3/);
    assert.match(await page.locator('#previous-notes-list').textContent(),/Next class: Review the map activity/);
    assert.equal(await page.locator('.student-row').first().getAttribute('data-attendance'),'late');
    await page.evaluate(()=>{state.attendanceHistory=state.checklists;state.attendanceHistoryIndex=0;renderAttendanceHistory();});
    assert.equal(await page.locator('.attendance-history-row.is-late').count(),1);
    assert.equal(await page.locator('.attendance-history-row.is-excused').count(),1);
    assert.equal(await page.locator('.attendance-history-row.is-late').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(241, 234, 255)');
    assert.equal(await page.locator('.attendance-history-row.is-excused').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(233, 243, 255)');
    // Turning formatting off must also survive the sanitizer and save path.
    await selectText('Bold');await page.getByRole('button',{name:'Bold',exact:true}).click();
    assert.doesNotMatch(await page.evaluate(()=>readLessonNotes()),/<strong>/);
    assert.equal(await page.getByRole('button',{name:'Bold',exact:true}).getAttribute('aria-pressed'),'false');
    await selectText('italic');await page.getByRole('button',{name:'Italic',exact:true}).click();
    assert.doesNotMatch(await page.evaluate(()=>readLessonNotes()),/<em>/);
    assert.equal(await page.getByRole('button',{name:'Italic',exact:true}).getAttribute('aria-pressed'),'false');
    // Keyboard shortcuts still use the same sanitized save path.
    await selectText('Bold');await page.keyboard.press(process.platform==='darwin'?'Meta+b':'Control+b');
    assert.match(await page.evaluate(()=>readLessonNotes()),/<strong>Bold<\/strong>/);
    await selectText('italic');
    await page.getByRole('button',{name:'Italic',exact:true}).focus();
    await page.getByRole('button',{name:'Italic',exact:true}).press('Enter');
    assert.match(await page.evaluate(()=>readLessonNotes()),/<em>italic<\/em>/);
    await notes.press('ArrowRight');
    const safe=await page.evaluate(()=>{
      const source=document.createElement('div');source.innerHTML='<b onclick="alert(1)">Safe bold</b><i>Safe italic</i><script>alert(1)</script>';
      return sanitizeLessonNotes(source).innerHTML;
    });
    assert.equal(safe,'<strong>Safe bold</strong><em>Safe italic</em>');
    for(const size of [{width:1414,height:827},{width:1153,height:526},{width:1067,height:650},{width:900,height:850},{width:759,height:693},{width:640,height:526},{width:390,height:844}]) {
      await page.setViewportSize(size);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no page overflow at '+size.width);
      const rosterMetrics=await page.locator('.attendance-table-scroll').evaluate(el=>({height:el.clientHeight,content:el.scrollHeight,scrollTop:el.scrollTop}));
      assert.ok(rosterMetrics.height>=rosterMetrics.content-1,'the entire roster expands into page flow at '+size.width);
      const logLabel = await page.locator('#lesson-notes-label').boundingBox();
      const toolbar = await page.locator('.lesson-notes-toolbar').boundingBox();
      const logEditor = await notes.boundingBox();
      assert.ok(toolbar.y - (logLabel.y + logLabel.height) <= 12, 'formatting toolbar stays beside the Logs label at '+size.width);
      assert.ok(logEditor.y - (toolbar.y + toolbar.height) <= 12, 'formatting toolbar stays above the Logs editor at '+size.width);
      assert.ok(Math.abs(logEditor.width - (await page.locator('#lesson-unit').boundingBox()).width) <= 1, 'Logs uses the full form width at '+size.width);
      const historyBox=await history.boundingBox(), editorBox=await page.locator('.lesson-surface').boundingBox();
      assert.ok(historyBox.y+historyBox.height<=editorBox.y+1,'history remains above the lesson editor at '+size.width);
      const viewBox=await page.locator('.view-switch').boundingBox(), dateBox=await page.locator('#chosen-date').boundingBox();
      assert.ok(dateBox.y>=viewBox.y+viewBox.height-1,'date sits below Day/Week at '+size.width);
      await page.locator('.student-row').last().scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(()=>scrollY>0),'the page scrolls to the last student');
      assert.equal(await page.locator('.attendance-table-scroll').evaluate(el=>el.scrollTop),0,'roster does not need an internal vertical scroll');
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:path.join(__dirname,'..','screenshots','dashboard-ui-'+size.width+'.png'),fullPage:true});
    }
    await page.setViewportSize({width:759,height:693});
    const savedDraft = await notes.innerHTML();
    await page.getByRole('tab',{name:'Studio'}).click();
    assert.equal(await page.locator('#studio-logs-body #lesson-notes').isVisible(),true);
    assert.equal(await notes.innerHTML(),savedDraft,'switching to Studio preserves the notes');
    await page.getByRole('tab',{name:'Classic'}).click();
    assert.equal(await notes.innerHTML(),savedDraft,'switching back preserves the notes');
    await page.setViewportSize({width:507,height:827});
    await page.locator('#week-view-button').click();
    const panel=page.locator('#week-preview');
    await panel.waitFor();
    const mobileBox=await panel.boundingBox();
    assert.ok(mobileBox.y<=20 && mobileBox.y>0,'small-screen preview opens at the top with an outer margin');
    assert.ok(mobileBox.height>=827*0.95 && mobileBox.y+mobileBox.height<827,'small-screen preview fills the viewport without clipping');
    assert.ok(mobileBox.width>=507*0.95 && mobileBox.x>0 && mobileBox.x+mobileBox.width<507);
    const week8E=await page.getByRole('button',{name:'8E, Thursday, 08:00–08:45',exact:true}).evaluate(el=>getComputedStyle(el).backgroundColor);
    const day8E=await page.locator('.day-period').first().locator('.schedule-card').evaluate(el=>getComputedStyle(el).backgroundColor);
    assert.equal(day8E,week8E,'day and week cards use the same group color');
    assert.equal(await page.locator('#today-button #chosen-date').count(),0);
    assert.equal(await page.locator('#today-button').innerText(),'Today');
    const filter8E=page.getByRole('button',{name:'8E',exact:true});
    assert.equal(await filter8E.evaluate(el=>getComputedStyle(el).backgroundColor),week8E,'group pills match the week palette');
    await page.screenshot({path:path.join(__dirname,'..','screenshots','dashboard-week-mobile-507.png')});
    await page.setViewportSize({width:1414,height:827});
    await page.waitForFunction(()=>parseFloat(document.querySelector('#week-preview').style.left)>200);
    const desktopBox=await panel.boundingBox();
    assert.ok(desktopBox.x>200,'resize restores the desktop placement beside the trigger');
    await page.getByRole('button',{name:'Close week plan'}).click();
    assert.equal(await panel.isVisible(),false);
    await page.setViewportSize({width:1067,height:650});
    await page.evaluate(()=>window.scrollTo(0,0));
    await summary.click();
    const cardStyle=await history.evaluate(el=>({border:getComputedStyle(el).borderTopWidth,radius:getComputedStyle(el).borderRadius}));
    assert.equal(cardStyle.border,'1px');
    assert.equal(cardStyle.radius,'8px');
    await page.screenshot({path:path.join(__dirname,'..','screenshots','dashboard-updated-controls.png')});
    assert.deepEqual(errors,[]);
    console.log('Notes formatting browser checks passed: accessible student search, bold/italic selection and toggles, saved reload, keyboard shortcut, sanitized markup, and desktop/tablet/mobile layout.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
