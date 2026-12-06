import * as store from './firebase-client.js';
import {clearCrashLog, downloadCrashLogJson, readCrashLog} from './crash-log.js';

export function attachArchives({getData,onReload,onError}){
  const dialog=document.querySelector('#archives-dialog'),list=document.querySelector('#archives-list'),status=document.querySelector('#archives-status');
  document.querySelector('#archives-close').addEventListener('click',()=>dialog.close());
  function appendCrashLogSection(){
    const snap=readCrashLog();
    const wrap=document.createElement('section');
    wrap.style.cssText='margin-top:16px;padding-top:14px;border-top:1px solid #d9dfd9;';
    const head=document.createElement('div');
    head.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;';
    const title=document.createElement('strong');
    title.textContent=`Crash Log & Diagnostics (${snap.errors.length} error${snap.errors.length===1?'':'s'} · ${snap.steps.length} steps)`;
    const actions=document.createElement('div');
    actions.style.cssText='display:flex;gap:6px;';
    const dlBtn=document.createElement('button');
    dlBtn.type='button';dlBtn.className='button button-quiet';dlBtn.textContent='Download JSON';
    dlBtn.addEventListener('click',()=>downloadCrashLogJson());
    const clrBtn=document.createElement('button');
    clrBtn.type='button';clrBtn.className='button button-quiet';clrBtn.textContent='Clear logs';
    clrBtn.addEventListener('click',()=>{clearCrashLog();render().catch(onError);});
    actions.append(dlBtn,clrBtn);head.append(title,actions);wrap.append(head);
    if(!snap.errors.length){
      const p=document.createElement('p');p.className='field-hint';p.textContent='No errors recorded on this device in the past 7 days.';wrap.append(p);
    }else{
      for(const err of snap.errors.slice(0,10)){
        const row=document.createElement('div');row.className='archive-entry';
        const txt=document.createElement('span');
        txt.textContent=`[${err.kind}] ${err.name}: ${err.message} (${new Date(err.time).toLocaleString()})`;
        row.append(txt);wrap.append(row);
      }
    }
    list.append(wrap);
  }
  async function render(){
    const data=getData();list.replaceChildren();
    if(store.currentUser()){
      status.textContent='Archived records stay in your account. Restoring keeps their original identifiers.';
      const rows=[...(data.classes||[]).filter(c=>!c.active).map(c=>({label:'Class · '+c.name,action:'restoreClass',fields:{classId:c.id},revision:c.revision})),
        ...(data.archivedStudents||[]).map(s=>({label:'Student · '+s.name,action:'restoreStudent',fields:{studentId:s.id},revision:s.revision})),
        ...(data.archivedLogs||[]).map(l=>({label:'Lesson · '+l.className+' · '+l.date+(l.sessionKey?' · Session '+l.sessionKey:''),action:'restoreLog',fields:{classId:l.classId,date:l.date,sessionKey:l.sessionKey||''},revision:l.revision}))];
      if(!rows.length){const p=document.createElement('p');p.textContent='No archived records in the loaded date range.';list.append(p);}
      for(const row of rows){const item=document.createElement('div'),label=document.createElement('span'),button=document.createElement('button');item.className='archive-entry';label.textContent=row.label;button.className='button';button.textContent='Restore';button.type='button';
        button.addEventListener('click',async()=>{button.disabled=true;const uid=store.currentUser()?.uid;try{await store.request(row.action,{...row.fields,expectedRevision:row.revision,token:uid});if(store.currentUser()?.uid!==uid)return;await onReload();if(store.currentUser()?.uid===uid)await render();}catch(error){status.textContent=error.message;onError(error);}finally{button.disabled=false;}});
        item.append(label,button);list.append(item);
      }
    }else{
      status.textContent='Sign in to view your archives. Device diagnostics remain available below.';
    }
    appendCrashLogSection();
  }
  document.querySelector('#settings-button').addEventListener('click',()=>{render().catch(onError);});
}
