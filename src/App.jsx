import React, {useMemo, useState} from 'react';
import { Upload, Route, Package, Trash2, Plus, Play, Download, RefreshCw, MapPin, CheckCircle2, AlertTriangle, Image as ImageIcon } from 'lucide-react';
import { createWorker } from 'tesseract.js';
import {cropForOcr, parseContract} from './scan.js';

const clean = s => (s || '').replace(/\s+/g,' ').trim();
const id = () => crypto.randomUUID();
const initial = [
  {id:id(),name:'Example package A',pickup:'Baijini Point',dropoff:'Shubin Mining Facility SCD-1',system:'Stanton',done:false},
  {id:id(),name:'Example package B',pickup:'Baijini Point',dropoff:'Gallete Family Farms',system:'Stanton',done:false},
  {id:id(),name:'Example package C',pickup:'Shubin Mining Facility SCD-1',dropoff:'Research Outpost',system:'Stanton',done:false}
];

// Greedy precedence-aware route builder. It visits pickup nodes before their delivery nodes.
// Distances are user-editable estimated travel costs; unknown pairs use a conservative default.
function optimise(missions, start) {
  const tasks = [];
  missions.filter(m=>!m.done).forEach(m=>{
    if(m.pickup) tasks.push({key:m.id+'-p',mission:m.id,kind:'Pickup',place:clean(m.pickup),name:m.name});
    if(m.dropoff) tasks.push({key:m.id+'-d',mission:m.id,kind:'Delivery',place:clean(m.dropoff),name:m.name});
  });
  const completed = new Set();
  const route=[]; let current=clean(start);
  const remaining=[...tasks];
  while(remaining.length){
    const available=remaining.filter(t=>t.kind==='Pickup'||completed.has(t.mission+'-p'));
    if(!available.length) break;
    available.sort((a,b)=>cost(current,a.place)-cost(current,b.place));
    const next=available[0];
    route.push({...next,from:current,score:cost(current,next.place)});
    current=next.place;
    if(next.kind==='Pickup') completed.add(next.mission+'-p');
    remaining.splice(remaining.findIndex(t=>t.key===next.key),1);
  }
  return route;
}
function cost(a,b){
  if(a===b) return 0;
  const key=[a,b].sort().join('|||');
  const custom=JSON.parse(localStorage.getItem('sc-route-costs')||'{}');
  return Number(custom[key] ?? 100);
}
function App(){
  const [missions,setMissions]=useState(initial);
  const [start,setStart]=useState('Baijini Point');
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[notice,setNotice]=useState('Upload screenshots to extract mission text. Review OCR results before optimising.');
  const [route,setRoute]=useState([]);
  const [scans,setScans]=useState([]);
  const [scanIndex,setScanIndex]=useState(0);
  const [pasteText,setPasteText]=useState('');
  const [showAdd,setShowAdd]=useState(false);
  const [draft,setDraft]=useState({name:'New package',pickup:'',dropoff:'',system:'Stanton'});
  const [costs,setCosts]=useState(()=>JSON.parse(localStorage.getItem('sc-route-costs')||'{}'));
  const [costFrom,setCostFrom]=useState(''),[costTo,setCostTo]=useState(''),[costValue,setCostValue]=useState('100');
  const [systemFilter,setSystemFilter]=useState('All');
  const systems=['All',...new Set(missions.map(m=>m.system||'Stanton'))];
  const visible=missions.filter(m=>systemFilter==='All'||m.system===systemFilter);
  const totals=useMemo(()=>({packages:missions.length,stops:missions.filter(m=>!m.done).length*2,done:missions.filter(m=>m.done).length}),[missions]);
  const update=(mid,field,value)=>setMissions(ms=>ms.map(m=>m.id===mid?{...m,[field]:value}:m));
  async function scan(files){
    if(!files?.length)return;
    setBusy(true);setNotice('');let worker;
    try{
      worker=await createWorker('eng',1,{logger:m=>{if(m.status==='recognizing text')setProgress(`Reading text ${Math.round(m.progress*100)}%`)}});
      const results=[];
      for(const file of files){
        setProgress(`Scanning ${file.name}`);
        const image=await createImageBitmap(file);
        try{
          const regions={};
          for(const zone of ['title','details','objectives']){
            const canvas=cropForOcr(image,zone);
            await worker.setParameters({tessedit_pageseg_mode:zone==='title'?'7':'6'});
            const {data}=await worker.recognize(canvas);
            regions[zone]=data.text||'';
          }
          const parsed=parseContract(regions,file.name);
          results.push({...parsed,source:file.name,image:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)}),packages:parsed.packages.map(m=>({...m,id:id()}))});
        }finally{image.close()}
      }
      setScans(results);setScanIndex(0);
      setNotice(`Scanned ${results.length} screenshot(s). Review each package and import when ready.`);
      setProgress('');
    }catch(e){setNotice('OCR failed: '+e.message+'. Check your internet connection; OCR downloads language data on first use.')}
    finally{if(worker)await worker.terminate();setBusy(false)}
  }
  function pasteContract(){
    if(!pasteText.trim()){setNotice('Paste contract text first.');return}
    const marker=pasteText.search(/PRIMARY OBJECTIVES?/i);
    const parsed=parseContract({title:pasteText.slice(0,marker<0?180:marker),details:marker<0?pasteText:pasteText.slice(0,marker),objectives:marker<0?pasteText:pasteText.slice(marker)},'Pasted text');
    setScans([{...parsed,source:'Pasted text',image:null,packages:parsed.packages.map(m=>({...m,id:id()}))}]);setScanIndex(0);
    setNotice(parsed.packages.length?`Found ${parsed.packages.length} package(s). Review and import below.`:'No delivery and collection pair found. Include the Primary Objectives text.');
  }
  function changeScanPackage(packageIndex,field,value){setScans(current=>current.map((scan,i)=>i===scanIndex?{...scan,packages:scan.packages.map((m,j)=>j===packageIndex?{...m,[field]:value}:m)}:scan))}
  function importScan(){
    const scan=scans[scanIndex];if(!scan)return;
    if(!scan.packages.length){setNotice('No packages found; correct the pasted text or scan another screenshot.');return}
    if(scan.packages.some(m=>!clean(m.pickup)||!clean(m.dropoff))){setNotice('Fill every pickup and delivery field before importing.');return}
    setMissions(ms=>[...ms,...scan.packages.map(m=>({...m,review:false}))]);setRoute([]);
    const next=scans.filter((_,i)=>i!==scanIndex);setScans(next);setScanIndex(i=>Math.min(i,Math.max(0,next.length-1)));
    setNotice(`Imported ${scan.packages.length} packages from ${scan.source}.`);
  }
  function addMission(){
    if(!clean(draft.pickup)||!clean(draft.dropoff)){setNotice('Enter both pickup and delivery locations.');return}
    setMissions(ms=>[...ms,{...draft,id:id(),done:false}]);setDraft({name:'New package',pickup:'',dropoff:'',system:'Stanton'});setShowAdd(false);setRoute([]);
  }
  function runRoute(){if(missions.some(m=>!m.done && m.source && m.review)){setNotice('Review OCR rows and click Confirm for each package before routing.');return}const r=optimise(missions,start);setRoute(r);setNotice(r.length?`Generated ${r.length} ordered stops. This is a greedy estimate, not a live in-game navigation calculation.`:'No pending pickup or delivery stops.')}
  function saveCost(){
    if(!costFrom||!costTo||costFrom===costTo||!Number.isFinite(+costValue)||+costValue<0){setNotice('Choose two different locations and enter a non-negative cost.');return}
    const next={...costs,[[costFrom,costTo].sort().join('|||')]:+costValue};setCosts(next);localStorage.setItem('sc-route-costs',JSON.stringify(next));setNotice('Travel cost saved. Recalculate the route to apply it.');
  }
  function exportCsv(){
    const rows=[['Mission','Pickup','Delivery','System','Complete'],...missions.map(m=>[m.name,m.pickup,m.dropoff,m.system,m.done?'Yes':'No'])];
    const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='star-citizen-package-missions.csv';a.click();URL.revokeObjectURL(a.href);
  }
  const locations=[...new Set(missions.flatMap(m=>[m.pickup,m.dropoff]).filter(Boolean))];
  return <main className="shell">
    <header><div className="brand"><div className="logo"><Route size={23}/></div><div><div className="eyebrow">STAR CITIZEN · STANTON / BEYOND</div><h1>Package Route Planner</h1><p>Screenshot OCR · mission sequencing · route optimisation</p></div></div><button className="secondary" onClick={exportCsv}><Download size={16}/> Export CSV</button></header>
    <section className="stats"><div><span>MISSIONS</span><strong>{totals.packages}</strong></div><div><span>OPEN STOPS</span><strong>{totals.stops}</strong></div><div><span>COMPLETED</span><strong>{totals.done}</strong></div><div><span>LOCATIONS</span><strong>{locations.length}</strong></div></section>
    <section className="panel upload">
      <div className="section-title"><div><span className="step">01</span><h2>Import mission screenshots</h2></div><span className="muted">PNG · JPG · WEBP</span></div>
      <label className="dropzone"><input type="file" accept="image/*" multiple onChange={e=>scan([...e.target.files])}/><ImageIcon size={28}/><strong>{busy?'Scanning screenshots…':'Drop screenshots here or browse'}</strong><span>{progress||'Multiple screenshots supported. OCR runs in your browser.'}</span></label>
      <div className="paste-area"><label htmlFor="contract-text">Or paste contract text</label><textarea id="contract-text" value={pasteText} onChange={e=>setPasteText(e.target.value)} placeholder="Paste title, details and Primary Objectives..." rows={3}/><button onClick={pasteContract}>Read pasted text</button></div>
      {scans.length>0&&<div className="ocr-review"><div className="review-head"><strong>Review scan {scanIndex+1} of {scans.length}: {scans[scanIndex].source}</strong><div><button onClick={()=>setScanIndex(Math.max(0,scanIndex-1))} disabled={scanIndex===0}>Previous</button><button onClick={()=>setScanIndex(Math.min(scans.length-1,scanIndex+1))} disabled={scanIndex===scans.length-1}>Next</button></div></div><div className="review-layout">{scans[scanIndex].image&&<img className="scan-preview" src={scans[scanIndex].image} alt="Uploaded contract screenshot"/>}<div className="review-fields">{scans[scanIndex].packages.length?scans[scanIndex].packages.map((m,i)=><div className="review-package" key={m.id}><strong>Package {i+1}</strong><label>Item / mission<input value={m.name} onChange={e=>changeScanPackage(i,'name',e.target.value)}/></label><label>Pickup<input value={m.pickup} onChange={e=>changeScanPackage(i,'pickup',e.target.value)}/></label><label>Delivery<input value={m.dropoff} onChange={e=>changeScanPackage(i,'dropoff',e.target.value)}/></label><button className="icon-btn" onClick={()=>setScans(current=>current.map((scan,j)=>j===scanIndex?{...scan,packages:scan.packages.filter((_,k)=>k!==i)}:scan))}>Remove package</button></div>):<p>No package pairs found. Check the text below.</p>}<details><summary>OCR text</summary><pre>{Object.entries(scans[scanIndex].raw).map(([k,v])=>`${k.toUpperCase()}\n${v}`).join('\n\n')}</pre></details><button className="primary" onClick={importScan}>Import these packages</button><button onClick={()=>{setScans(scans.filter((_,i)=>i!==scanIndex));setScanIndex(0)}}>Discard this scan</button></div></div></div>}
      <div className="notice"><AlertTriangle size={16}/><span>Scans the selected contract and pairs each Collect objective with its Deliver objective. Check every package row before building a route.</span></div>
    </section>
    <section className="panel">
      <div className="section-title"><div><span className="step">02</span><h2>Mission list</h2></div><div className="actions"><select value={systemFilter} onChange={e=>setSystemFilter(e.target.value)}>{systems.map(s=><option key={s}>{s}</option>)}</select><button onClick={()=>setShowAdd(!showAdd)}><Plus size={16}/> Add mission</button></div></div>
      {showAdd&&<div className="add-grid"><input placeholder="Mission name" value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/><input placeholder="Pickup location" value={draft.pickup} onChange={e=>setDraft({...draft,pickup:e.target.value})}/><input placeholder="Delivery location" value={draft.dropoff} onChange={e=>setDraft({...draft,dropoff:e.target.value})}/><input placeholder="System" value={draft.system} onChange={e=>setDraft({...draft,system:e.target.value})}/><button onClick={addMission}>Save mission</button></div>}
      <div className="table-wrap"><table><thead><tr><th>MISSION</th><th>PICKUP</th><th>DELIVERY</th><th>SYSTEM</th><th>DONE</th><th></th></tr></thead><tbody>{visible.map(m=><tr key={m.id}><td><input value={m.name} onChange={e=>update(m.id,'name',e.target.value)}/>{m.source&&<small>OCR: {m.source}{m.review?' · Check this row':''}</small>}{m.review&&<button className="review-btn" onClick={()=>{if(m.pickup&&m.dropoff)update(m.id,'review',false);else setNotice('Enter both locations before confirming.')}}>Confirm pickup & delivery</button>}</td><td><input value={m.pickup} placeholder="Pickup" onChange={e=>update(m.id,'pickup',e.target.value)}/></td><td><input value={m.dropoff} placeholder="Delivery" onChange={e=>update(m.id,'dropoff',e.target.value)}/></td><td><input className="system" value={m.system} onChange={e=>update(m.id,'system',e.target.value)}/></td><td><input type="checkbox" checked={m.done} onChange={e=>update(m.id,'done',e.target.checked)}/></td><td><button className="icon-btn" title="Delete mission" onClick={()=>{setMissions(ms=>ms.filter(x=>x.id!==m.id));setRoute([])}}><Trash2 size={16}/></button></td></tr>)}</tbody></table>{!visible.length&&<p className="empty">No missions in this filter.</p>}</div>
    </section>
    <section className="panel">
      <div className="section-title"><div><span className="step">03</span><h2>Optimise all missions</h2></div><span className="muted">Pickup must happen before delivery</span></div>
      <div className="route-controls"><label>Starting location<input value={start} onChange={e=>setStart(e.target.value)} placeholder="Your current location"/></label><button className="primary" onClick={runRoute}><Play size={16}/> Build best route</button></div>
      {route.length>0&&<div className="route-list"><div className="route-summary"><Route size={18}/> Suggested stop order <span>{route.length} stops</span></div>{route.map((s,i)=><div className="stop" key={s.key}><div className="stop-number">{i+1}</div><div className="stop-info"><strong>{s.place}</strong><span>{s.kind} · {s.name}</span></div><span className="leg">{s.score===0?'HERE':`${s.score} cost units`}</span><button className="icon-btn" title="Mark mission complete" onClick={()=>{if(s.kind==='Delivery')update(s.mission,'done',true);setRoute([])}}><CheckCircle2 size={17}/></button></div>)}</div>}
      <div className="notice"><AlertTriangle size={16}/><span>The optimiser uses a precedence-aware nearest-next-stop heuristic. Unknown travel costs default to 100. It is not a true shortest-path solver until you add route costs for your known in-game travel legs.</span></div>
    </section>
    <section className="panel">
      <div className="section-title"><div><span className="step">04</span><h2>Travel cost table</h2></div><span className="muted">Optional · local browser storage</span></div>
      <p className="helper">Set relative travel costs between locations (for example, 5 for a nearby stop and 40 for a long quantum trip). Costs are treated as symmetric.</p>
      <div className="cost-grid"><select value={costFrom} onChange={e=>setCostFrom(e.target.value)}><option value="">From location</option>{locations.map(x=><option key={x}>{x}</option>)}</select><select value={costTo} onChange={e=>setCostTo(e.target.value)}><option value="">To location</option>{locations.map(x=><option key={x}>{x}</option>)}</select><input type="number" min="0" value={costValue} onChange={e=>setCostValue(e.target.value)}/><button onClick={saveCost}>Save cost</button></div>
      {Object.keys(costs).length>0&&<div className="cost-list">{Object.entries(costs).map(([k,v])=><div key={k}><span>{k.split('|||').join(' ↔ ')}</span><strong>{v}</strong><button className="icon-btn" onClick={()=>{const n={...costs};delete n[k];setCosts(n);localStorage.setItem('sc-route-costs',JSON.stringify(n))}}><Trash2 size={14}/></button></div>)}</div>}
    </section>
    <footer><span>SC Package Route Planner · Local-first prototype</span><button className="text-btn" onClick={()=>{if(confirm('Reset all missions and saved travel costs?')){setMissions([]);setRoute([]);setCosts({});localStorage.removeItem('sc-route-costs');setNotice('Planner reset.')}}}><RefreshCw size={14}/> Reset planner</button></footer>
    {notice&&<div className="toast">{notice}</div>}
  </main>
}
export default App;