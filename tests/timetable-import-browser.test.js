const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname,'..');

test('review, cancel, remove, save and manually expand/shrink the weekly schedule',async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage();
    const errors = [], writes = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://localhost/**', route => {
      const name = new URL(route.request().url()).pathname.slice(1);
      return route.fulfill({contentType:name.endsWith('.html') ? 'text/html' :
        name.endsWith('.css') ? 'text/css' : 'application/javascript',body:fs.readFileSync(path.join(root,name))});
    });
    const slots = [{day:'Mon',shift:'Afternoon',periodNumber:1,startTime:'13:15',endTime:'14:00',type:'eca',classGroup:'Club'},
      {day:'Tue',shift:'Afternoon',periodNumber:3,startTime:'15:15',endTime:'16:00',type:'mc',classGroup:'Studio'}];
    let classes = [];
    await page.route('https://script.google.com/**',route => {
      const req = route.request().postDataJSON();
      let data;
      switch(req.action) {
        case 'load': data = {classes,logs:[],meetingScheduleVersion:1}; break;
        case 'timetableRevision':data = {revision:'current'};break;
        case 'extractTimetable':data = {slots};break;
        case 'replaceTimetable':
          writes.push(req.action);
          assert.equal(req.slots.length,1);assert.equal(req.revision,'current');
          classes=req.slots.map(s=>({id:s.classGroup,name:s.classGroup,subject:'English Club',active:true,
            weekday:1,start:s.startTime,end:s.endTime,shift:s.shift,periodNumber:s.periodNumber,updatedAt:'now'}));
          data={classes};break;
        case 'saveClass': {
          writes.push(req.action);
          const item={...req.class,id:'later',active:true,updatedAt:'later'};
          item.meetings=[{weekday:item.weekday,start:item.start,end:item.end,shift:item.shift,periodNumber:item.periodNumber}];
          data=item;break;
        }
        case 'archiveClass': writes.push(req.action); data={id:req.classId,updatedAt:'later'};break;
        default: throw Error(req.action);
      }
      return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,requestId:req.requestId,data})});
    });
    await page.addInitScript(()=>localStorage.setItem('teaching-dashboard-session','fixture'));
    await page.goto('http://localhost/index.html#folio');
    const click=id=>page.locator('#'+id).click();
    await page.locator('#schedule-list .add-afternoon').waitFor();
    await page.evaluate(()=>changeDate('2026-12-07'));
    assert.equal(await page.locator('#schedule-list .shift-heading').count(),1);
    await click('import-timetable');await page.locator('#import-text').fill('Monday afternoon English Club');await click('import-read');
    await page.locator('#import-rows li').first().waitFor();
    assert.equal(await page.locator('#import-rows li').count(),2);await click('import-cancel');
    assert.deepEqual(writes,[]);
    await click('import-timetable');await page.locator('#import-file').setInputFiles({
      name:'schedule.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({slots}))});
    await page.locator('#import-rows li').last().getByRole('button').click();
    assert.equal(await page.locator('#import-counts').innerText().then(t=>t.includes('Total 1')),true);
    await click('import-save');
    const cutoff = end => page.locator('#schedule-list .shift-heading').filter({hasText:'until '+end}).waitFor();
    await cutoff('14:00');await click('week-view-button');
    await page.locator('#week-preview .shift-heading').filter({hasText:'until 14:00'}).waitFor();
    await click('close-week-preview');
    await page.locator('#schedule-list .add-afternoon').click();
    assert.equal(await page.locator('#class-shift').inputValue(),'Afternoon');
    await page.locator('#class-name').fill('Later');await page.locator('#class-subject').fill('Science');
    await page.locator('#class-start').fill('15:15');await page.locator('#class-end').fill('16:00');await click('save-class-button');
    await cutoff('16:00');await click('edit-class-button');
    page.once('dialog',d=>d.accept());await click('archive-class-button');await cutoff('14:00');
    await page.locator('#schedule-list .schedule-main').first().click();await click('edit-class-button');
    page.once('dialog',d=>d.accept());await click('archive-class-button');
    await page.getByRole('button',{name:'+ Add Afternoon Class',exact:true}).first().waitFor();
    assert.deepEqual(writes,['replaceTimetable','saveClass','archiveClass','archiveClass']);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('bundled PDF and OCR readers tag weekday columns across an empty Tuesday',async () => {
  const http = require('node:http');
  const server = http.createServer((req,res) => {
    const pathname = new URL(req.url,'http://localhost').pathname;
    if (pathname === '/') return res.end('<title>Timetable reader test</title>');
    if (!pathname.startsWith('/vendor/timetable/') && pathname !== '/timetable-extract.mjs') {
      res.writeHead(404);return res.end();
    }
    const file = path.join(root,pathname);
    res.setHeader('Content-Type',/\.m?js$/.test(file)?'application/javascript':file.endsWith('.wasm')?'application/wasm':'application/octet-stream');
    fs.createReadStream(file).on('error',() => {res.statusCode=404;res.end();}).pipe(res);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    const source = await browser.newPage({viewport:{width:1050,height:350}});
    await source.setContent('<style>body{font:28px Arial;padding:12px}table{width:100%;table-layout:fixed}td,th{padding:12px;text-align:center}</style><table><tr><th>Period</th><th>Monday</th><th>Tuesday</th><th>Wednesday</th></tr><tr><td>08:00</td><td>Science</td><td></td><td>Biology</td></tr></table>');
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:'+server.address().port);
    const files = [['pdf',await source.pdf({width:'1050px',height:'350px'})],
      ['png',await source.screenshot()],['jpg',await source.screenshot({type:'jpeg'})]];
    for (const [ext,bytes] of files) {
      const output = await page.evaluate(async ({ext,bytes}) => {
        const {timetableDocumentText} = await import('/timetable-extract.mjs');
        const file = new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],'week.'+ext,
          {type:ext==='pdf'?'application/pdf':ext==='png'?'image/png':'image/jpeg'});
        return timetableDocumentText(file,()=>{});
      },{ext,bytes:bytes.toString('base64')});
      assert.match(output,/\[Monday\] Science/i,ext+': '+output);
      assert.match(output,/\[Wednesday\] Biology/i,ext+': '+output);
    }
  } finally { if (browser) await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve)); }
});
