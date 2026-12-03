import * as store from './firebase-client.js';
import {key,mutation} from './data-model.js';
import {importClasses} from './timetable-format.js';
import {normalizeBellSchedule,buildBellPeriods} from './grading-rules.js';

const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
let pdfJsPromise=null;
async function loadPdfJs(){
  if(!pdfJsPromise){
    pdfJsPromise=(async()=>{
      const mod=await import(/* @vite-ignore */ new URL('./vendor/pdf.min.mjs',window.location.href).href);
      mod.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',window.location.href).href;
      return mod;
    })().catch(err=>{pdfJsPromise=null;throw new Error('Unable to load the PDF reader. Please try again.');});
  }
  return pdfJsPromise;
}
export function attachTimetableImport({getState,onReload}) {
  const $=id=>document.getElementById(id),dialog=$('timetable-import-dialog');
  let drafts=[],image='',abort,epoch=0,busy=false,saving=false,pdfDoc=null,pdfPage=1;
  const status=(message,error=false)=>{$('timetable-import-status').textContent=message;$('timetable-import-status').classList.toggle('dialog-error',error);};
  const selected=()=>importClasses(drafts.filter(d=>d.included));
  function validate(){
    try{
      const db={timetable:Object.fromEntries(getState().classes.map(c=>[key(c.id),{...c,meetings:Object.fromEntries((Array.isArray(c.meetings)?c.meetings:Object.values(c.meetings||{})).map(m=>[m.weekday,m]))}]))};
      const classes=selected();
      if(classes.some(c=>!c.requestedId.trim()))throw new Error('Enter a group ID for each selected class.');
      mutation(db,'importTimetable',{classes},{uuid:()=>crypto.randomUUID(),today:'',timestamp:0});
      $('timetable-import-validation').textContent=`${classes.length} new classes ready to add. Check every meeting against your image.`;
      $('timetable-import-save').disabled=busy||!getState().ready;
    }catch(e){$('timetable-import-validation').textContent=e.message;$('timetable-import-save').disabled=true;}
  }
  function field(container,label,value,onChange,{type='text',max=120,options}={}){
    const wrap=document.createElement('label');wrap.textContent=label;
    const input=document.createElement(options?'select':'input');
    if(options)for(const [v,text]of options){const o=document.createElement('option');o.value=v;o.textContent=text;input.append(o);}
    else {input.type=type;input.maxLength=max;}
    input.value=value;input.addEventListener('input',()=>{onChange(input.value);validate();});wrap.append(input);container.append(wrap);
  }
  function render(){
    const area=$('timetable-import-classes');area.replaceChildren();
    drafts.forEach((c,index)=>{
      const card=document.createElement('section');card.className='timetable-import-card';
      const heading=document.createElement('label');heading.className='timetable-import-include';
      const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=c.included;
      checkbox.addEventListener('change',()=>{c.included=checkbox.checked;validate();});heading.append(checkbox,document.createTextNode(`Include class ${index+1}`));card.append(heading);
      const fields=document.createElement('div');fields.className='timetable-import-fields';card.append(fields);
      field(fields,'Group ID',c.requestedId,v=>c.requestedId=v,{max:80});
      field(fields,'Class name',c.name,v=>c.name=v);field(fields,'Subject',c.subject,v=>c.subject=v);
      field(fields,'Type',c.activityType||'regular',v=>c.activityType=v,{options:[['regular','Regular class'],['eca','Extra Curricular (ECA)'],['master_class','Master class'],['fakultativ','Fakultativ']]});
      c.meetings.forEach((m,mi)=>{
        const row=document.createElement('div');row.className='timetable-import-meeting';card.append(row);
        field(row,'Day',m.weekday,v=>m.weekday=Number(v),{options:[[0,'Choose day'],...DAYS.map((d,i)=>[i+1,d])]});
        field(row,'Start',m.start,v=>m.start=v,{type:'time'});field(row,'End',m.end,v=>m.end=v,{type:'time'});field(row,'Room',m.room,v=>m.room=v);
        const remove=document.createElement('button');remove.type='button';remove.className='button button-quiet';remove.textContent='Remove';remove.setAttribute('aria-label',`Remove meeting ${mi+1} from class ${index+1}`);
        remove.onclick=()=>{c.meetings.splice(mi,1);render();};row.append(remove);
      });
      const add=document.createElement('button');add.type='button';add.className='button button-quiet';add.textContent='＋ Add meeting';add.onclick=()=>{c.meetings.push({weekday:0,start:'',end:'',room:''});render();};card.append(add);area.append(card);
    });
    $('timetable-import-review').hidden=!drafts.length;validate();
  }
  async function renderPdfPage(num,version){
    if(!pdfDoc)return;
    pdfPage=Math.max(1,Math.min(num,pdfDoc.numPages));
    status(`Rendering PDF page ${pdfPage} of ${pdfDoc.numPages}…`);
    const page=await pdfDoc.getPage(pdfPage);
    const baseViewport=page.getViewport({scale:1});
    const maxDim=2400;
    const scale=Math.min(2.2,maxDim/Math.max(baseViewport.width,baseViewport.height,1));
    const viewport=page.getViewport({scale});
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(viewport.width);
    canvas.height=Math.ceil(viewport.height);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    await page.render({canvasContext:ctx,viewport}).promise;
    if(version!==epoch)return;
    let data=canvas.toDataURL('image/png');
    if(data.length>7.5*1024*1024*1.37)data=canvas.toDataURL('image/jpeg',0.92);
    image=data;
    $('timetable-import-image').src=data;
    $('timetable-import-image').hidden=false;
    $('timetable-import-read').disabled=false;
    const nav=$('timetable-import-pdf-nav');
    if(nav){
      nav.hidden=pdfDoc.numPages<=1;
      $('timetable-import-pdf-page').textContent=`Page ${pdfPage} of ${pdfDoc.numPages}`;
      $('timetable-import-pdf-prev').disabled=pdfPage<=1;
      $('timetable-import-pdf-next').disabled=pdfPage>=pdfDoc.numPages;
    }
    status(pdfDoc.numPages>1?`PDF page ${pdfPage} of ${pdfDoc.numPages} ready. Click Read timetable to send this page to DeepSeek.`:'PDF ready. Click Read timetable to send it to DeepSeek.');
  }
  function currentBellSchedule(){
    const saved=getState().gradingSettings||{};
    return normalizeBellSchedule({
      dayStart:$('timetable-bell-start')?.value||saved.dayStart,
      periodMinutes:Number($('timetable-bell-period')?.value||saved.periodMinutes),
      breakMinutes:Number($('timetable-bell-break')?.value??saved.breakMinutes),
      afternoonStart:$('timetable-bell-afternoon')?.value||saved.afternoonStart,
      periodsPerShift:saved.periodsPerShift,
    });
  }
  function updateBellPreview(){
    const el=$('timetable-bell-preview');if(!el)return;
    const {morning,afternoon}=buildBellPeriods(currentBellSchedule());
    el.textContent=`Morning L1: ${morning[0]?.start}–${morning[0]?.end}, L2: ${morning[1]?.start}–${morning[1]?.end} … L${morning.length}: ${morning.at(-1)?.start}–${morning.at(-1)?.end} · Afternoon L1: ${afternoon[0]?.start}–${afternoon[0]?.end}`;
  }
  function syncBellInputsFromSettings(){
    const bell=normalizeBellSchedule(getState().gradingSettings||{});
    if($('timetable-bell-start'))$('timetable-bell-start').value=bell.dayStart;
    if($('timetable-bell-period'))$('timetable-bell-period').value=String(bell.periodMinutes);
    if($('timetable-bell-break'))$('timetable-bell-break').value=String(bell.breakMinutes);
    if($('timetable-bell-afternoon'))$('timetable-bell-afternoon').value=bell.afternoonStart;
    updateBellPreview();
  }
  ['timetable-bell-start','timetable-bell-period','timetable-bell-break','timetable-bell-afternoon'].forEach(id=>$(id)?.addEventListener('input',updateBellPreview));
  function reset(){epoch++;abort?.abort();abort=null;pdfDoc?.destroy?.().catch(()=>{});pdfDoc=null;pdfPage=1;drafts=[];image='';busy=false;saving=false;$('timetable-import-file').value='';$('timetable-import-image').removeAttribute('src');$('timetable-import-image').hidden=true;if($('timetable-import-pdf-nav'))$('timetable-import-pdf-nav').hidden=true;$('timetable-import-read').disabled=true;$('timetable-import-file').disabled=false;$('timetable-import-review').hidden=true;$('timetable-import-classes').replaceChildren();$('timetable-import-warnings').textContent='';status('');syncBellInputsFromSettings();}
  $('import-timetable-button').onclick=()=>{reset();dialog.showModal();};
  $('timetable-import-close').onclick=()=>{if(!saving)dialog.close();};
  $('timetable-import-pdf-prev')?.addEventListener('click',()=>{if(pdfDoc&&!busy&&pdfPage>1)renderPdfPage(pdfPage-1,epoch).catch(e=>status(e.message,true));});
  $('timetable-import-pdf-next')?.addEventListener('click',()=>{if(pdfDoc&&!busy&&pdfPage<pdfDoc.numPages)renderPdfPage(pdfPage+1,epoch).catch(e=>status(e.message,true));});
  dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
  dialog.addEventListener('close',()=>{if(!saving)reset();});
  store.observeAuth(()=>{if(dialog.open)dialog.close();reset();});
  $('timetable-import-file').addEventListener('change',async()=>{
    abort?.abort();const version=++epoch;pdfDoc?.destroy?.().catch(()=>{});pdfDoc=null;pdfPage=1;drafts=[];render();image='';$('timetable-import-read').disabled=true;
    $('timetable-import-warnings').textContent='';$('timetable-import-image').hidden=true;if($('timetable-import-pdf-nav'))$('timetable-import-pdf-nav').hidden=true;
    const file=$('timetable-import-file').files[0];if(!file)return;
    try{
      const isPdf=file.type==='application/pdf'||/\.pdf$/i.test(file.name||'');
      if(file.size>8*1024*1024)throw new Error('Choose an image or PDF smaller than 8 MB.');
      if(isPdf){
        status('Loading PDF…');
        const pdfjs=await loadPdfJs();
        if(version!==epoch)return;
        const bytes=new Uint8Array(await file.arrayBuffer());
        if(version!==epoch)return;
        pdfDoc=await pdfjs.getDocument({data:bytes}).promise;
        if(version!==epoch){pdfDoc.destroy().catch(()=>{});pdfDoc=null;return;}
        await renderPdfPage(1,version);
        return;
      }
      if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('Choose a PNG, JPEG, WebP image or a PDF file smaller than 8 MB.');
      const bitmap=await createImageBitmap(file);const pixels=bitmap.width*bitmap.height;bitmap.close();if(pixels>40000000)throw new Error('This image is too large. Crop it to the timetable first.');
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Unable to open this image.'));reader.readAsDataURL(file);});
      if(version!==epoch)return;image=data;$('timetable-import-image').src=data;$('timetable-import-image').hidden=false;$('timetable-import-read').disabled=false;status('Ready to read. Your image will be sent to DeepSeek.');
    }catch(e){if(version===epoch)status(e.message,true);}
  });
  $('timetable-import-read').onclick=async()=>{
    const user=store.currentUser();if(!user||!image||busy)return;
    const version=++epoch;abort=new AbortController();busy=true;$('timetable-import-read').disabled=true;$('timetable-import-file').disabled=true;status('Reading your timetable… This can take about a minute.');validate();
    try{
      const token=await user.getIdToken();
      if(version!==epoch)return;
      const response=await fetch('/api/timetable/extract',{method:'POST',signal:abort.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({image,bellSchedule:currentBellSchedule()})});
      let data;try{data=await response.json();}catch{throw new Error('The timetable server is unavailable. Start the dashboard with its Node server.');}
      if(version!==epoch||store.currentUser()?.uid!==user.uid)return;
      if(!response.ok)throw new Error(data.error||'Unable to read this image.');
      const subject=$('timetable-import-subject').value.trim();
      drafts=data.classes.map(c=>({...c,subject:c.subject||subject,included:true}));
      $('timetable-import-warnings').textContent=(data.warnings||[]).join('\n');render();
      status(drafts.length?'Review and correct the extracted timetable below. Nothing has been saved yet.':'No timetable was found. Try a clearer image or crop it to one teacher’s timetable.');
    }catch(e){if(version===epoch&&e.name!=='AbortError')status(e.message,true);}
    finally{if(version===epoch){busy=false;$('timetable-import-read').disabled=!image;$('timetable-import-file').disabled=false;validate();}}
  };
  $('timetable-import-save').onclick=async()=>{
    if(busy||$('timetable-import-save').disabled)return;
    validate();if($('timetable-import-save').disabled)return;
    const uid=store.currentUser()?.uid,version=epoch;if(!uid)return;
    busy=true;saving=true;$('timetable-import-save').disabled=true;$('timetable-import-close').disabled=true;$('timetable-import-read').disabled=true;$('timetable-import-file').disabled=true;
    $('timetable-import-classes').inert=true;getState().pending=true;status('Saving your timetable…');
    try{
      await store.request('importTimetable',{token:uid,classes:selected()});
      if(version!==epoch||store.currentUser()?.uid!==uid)return;
      getState().pending=false;await onReload();saving=false;dialog.close();
    }catch(e){if(version===epoch)status(e.message,true);}
    finally{if(version===epoch){busy=false;saving=false;getState().pending=false;$('timetable-import-read').disabled=!image;$('timetable-import-file').disabled=false;validate();}$('timetable-import-close').disabled=false;$('timetable-import-classes').inert=false;}
  };
}
