import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createWorker} from 'tesseract.js';
import {cropForOcr,parseContract} from './scan.js';
import {loadCatalog,suggestName} from './uex.js';
import './style.css';

const uuid=()=>crypto.randomUUID();
const clean=s=>String(s||'').trim();
const normal=s=>clean(s).toLowerCase().replace(/\s+/g,' ');
const createMission=()=>({id:uuid(),title:'New package mission',source:'manual',packages:[{id:uuid(),name:'Package',pickup:'',dropoff:'',done:false}]});
const stored=()=>{try{return JSON.parse(localStorage.getItem('sc-router-missions-v2')||'[]')}catch{return []}};
function optimise(missions,start){
  const packages=missions.flatMap(m=>m.packages.filter(p=>!p.done).map(p=>({...p,missionId:m.id,missionTitle:m.title})));
  const tasks=packages.flatMap(p=>[{id:p.id+'-p',packageId:p.id,kind:'Pickup',place:clean(p.pickup),item:p.name,mission:p.missionTitle},{id:p.id+'-d',packageId:p.id,kind:'Drop-off',place:clean(p.dropoff),item:p.name,mission:p.missionTitle}]);
  const remaining=new Map(tasks.map(t=>[t.id,t])),picked=new Set(),stops=[];let current=clean(start);
  const costs=(()=>{try{return JSON.parse(localStorage.getItem('sc-route-costs')||'{}')}catch{return {}}})();
  const cost=(a,b)=>normal(a)===normal(b)?0:Number(costs[[a,b].sort().join('|||')]??100);
  while(remaining.size){
    const available=[...remaining.values()].filter(t=>t.kind==='Pickup'||picked.has(t.packageId));
    available.sort((a,b)=>cost(current,a.place)-cost(current,b.place));
    if(!available.length)break;
    const next=available[0],place=next.place,actions=[];
    // Finish all available work here, including deliveries unlocked by pickups here.
    let changed=true;
    while(changed){changed=false;for(const task of [...remaining.values()]){
      if(normal(task.place)!==normal(place))continue;
      if(task.kind==='Drop-off'&&!picked.has(task.packageId))continue;
      remaining.delete(task.id);if(task.kind==='Pickup')picked.add(task.packageId);
      actions.push(task);changed=true;
    }}
    stops.push({place,actions,score:cost(current,place)});current=place;
  }
  return stops;
}
function ZoomImage({src}){
  const [zoom,setZoom]=useState(1),[pan,setPan]=useState({x:0,y:0});
  const viewport=useRef(null),image=useRef(null),drag=useRef(null);
  const clamp=(pos,z)=>{
    const view=viewport.current,img=image.current;if(!view||!img)return pos;
    const width=img.offsetWidth*z,height=img.offsetHeight*z;
    return {x:width<=view.clientWidth?(view.clientWidth-width)/2:Math.min(0,Math.max(view.clientWidth-width,pos.x)),y:height<=view.clientHeight?0:Math.min(0,Math.max(view.clientHeight-height,pos.y))};
  };
  const zoomBy=delta=>setZoom(z=>Math.min(4,Math.max(1,Math.round((z+delta)*4)/4)));
  useEffect(()=>{setZoom(1);setPan({x:0,y:0})},[src]);
  useEffect(()=>{setPan(p=>clamp(p,zoom))},[zoom,src]);
  useEffect(()=>{
    const el=viewport.current;if(!el)return;
    const wheel=e=>{e.preventDefault();e.stopPropagation();zoomBy(e.deltaY>0?-.25:.25)};
    el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);
  },[]);
  return <div className="ocr-image-viewport" ref={viewport} onPointerDown={e=>{if(e.button!==0||e.target.closest('.ocr-zoom-overlay'))return;e.currentTarget.setPointerCapture(e.pointerId);drag.current={x0:e.clientX,y0:e.clientY,x:pan.x,y:pan.y}}} onPointerMove={e=>{if(!drag.current)return;setPan(clamp({x:drag.current.x+(e.clientX-drag.current.x0),y:drag.current.y+(e.clientY-drag.current.y0)},zoom))}} onPointerUp={()=>{drag.current=null}} onPointerCancel={()=>{drag.current=null}}>
    <div className="ocr-image-world" style={{transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})`}}><img ref={image} src={src} draggable={false} alt="Selected contract screenshot" onLoad={()=>setPan(p=>clamp(p,zoom))}/></div>
    <div className="ocr-zoom-overlay" onPointerDown={e=>e.stopPropagation()}><button type="button" aria-label="Zoom out" onClick={()=>zoomBy(-.25)}>−</button><span>{Math.round(zoom*100)}%</span><button type="button" aria-label="Zoom in" onClick={()=>zoomBy(.25)}>+</button></div>
  </div>;
}
function App(){
  const [missions,setMissions]=useState(stored);
  const [modal,setModal]=useState(null),[batch,setBatch]=useState([]),[index,setIndex]=useState(0);
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[notice,setNotice]=useState('');
  const [paste,setPaste]=useState('');
  const [catalog,setCatalog]=useState({locations:[],items:[],failed:[]});
  const [start,setStart]=useState(''),[route,setRoute]=useState([]),[routeStep,setRouteStep]=useState(0);
  useEffect(()=>{localStorage.setItem('sc-router-missions-v2',JSON.stringify(missions))},[missions]);
  useEffect(()=>{let active=true;loadCatalog().then(c=>{if(active)setCatalog(c)}).catch(()=>{});return()=>{active=false}},[]);
  const packageGroups=useMemo(()=>{
    if(!modal)return [];
    const groups=new Map();
    modal.packages.forEach((p,index)=>{
      // Keep distinct packages editable; grouping changes presentation only.
      const pair=normal(p.pickup)+'|'+normal(p.dropoff);
      if(!groups.has(pair))groups.set(pair,[]);
      groups.get(pair).push({package:p,index});
    });
    return [...groups.values()];
  },[modal]);
  const current=batch[index];
  function openMission(m){setModal({...m,packages:m.packages.map(p=>({...p}))});setBatch([])}
  function editPackage(i,field,value){setModal(m=>({...m,packages:m.packages.map((p,j)=>j===i?{...p,[field]:value}:p)}))}
  function saveMission(){
    if(!modal.packages.length||modal.packages.some(p=>!clean(p.pickup)||!clean(p.dropoff))){setNotice('Every package needs both pickup and drop-off.');return}
    setMissions(ms=>ms.some(m=>m.id===modal.id)?ms.map(m=>m.id===modal.id?modal:m):[...ms,modal]);
    setRoute([]);setModal(null);setNotice('Mission saved.');
  }
  function useScan(i){let c=batch[i];if(!c)return;setIndex(i);setModal({...c.mission,packages:c.mission.packages.map(p=>({...p}))})}
  async function scan(files){
    if(!files?.length)return;setBusy(true);setNotice('');let worker;
    try{
      worker=await createWorker('eng',1,{logger:m=>{if(m.status==='recognizing text')setProgress(`${Math.round(m.progress*100)}%`)}});
      const result=[];
      for(const file of files){
        setProgress(`Reading ${file.name}`);const bitmap=await createImageBitmap(file),regions={};
        try{for(const zone of ['title','details','objectives']){
          await worker.setParameters({tessedit_pageseg_mode:zone==='title'?'7':'6'});
          regions[zone]=(await worker.recognize(cropForOcr(bitmap,zone))).data.text||'';
        }}finally{bitmap.close()}
        const parsed=parseContract(regions,file.name);
        const image=await new Promise((resolve,reject)=>{let reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file)});
        result.push({image,raw:regions,source:file.name,mission:{id:uuid(),title:parsed.heading,source:file.name,packages:parsed.packages.map(p=>({id:uuid(),name:p.name.split(' · ').at(-1),pickup:p.pickup,dropoff:p.dropoff,done:false}))}});
      }
      setBatch(result);useScanFromResult(result);setNotice(`Scanned ${result.length} screenshot(s). Review each package before saving.`);
    }catch(e){setNotice(`OCR failed: ${e.message}`)}finally{if(worker)await worker.terminate();setBusy(false);setProgress('')}
  }
  function useScanFromResult(result){if(result.length){setIndex(0);setModal({...result[0].mission})}}
  function readPaste(){
    const marker=paste.search(/PRIMARY OBJECTIVES?/i),regions={title:paste.slice(0,200),details:marker<0?paste:paste.slice(0,marker),objectives:marker<0?paste:paste.slice(marker)};
    const parsed=parseContract(regions,'Pasted text');const result=[{image:null,raw:regions,source:'Pasted text',mission:{id:uuid(),title:parsed.heading,source:'Pasted text',packages:parsed.packages.map(p=>({id:uuid(),name:p.name.split(' · ').at(-1),pickup:p.pickup,dropoff:p.dropoff,done:false}))}}];
    setBatch(result);useScanFromResult(result);setNotice(parsed.packages.length?'Review the parsed packages.':'No package pairs found; add them manually below.');
  }
  function buildRoute(){
    if(!missions.length){setNotice('Add a mission first.');return}
    let r=optimise(missions,start);setRoute(r);setRouteStep(0);setNotice(r.length?`${r.length} grouped stops. Travel costs are estimates unless you have set your own.`:'No pending packages.');
  }
  const stats=useMemo(()=>({missions:missions.length,packages:missions.reduce((n,m)=>n+m.packages.length,0),pending:missions.reduce((n,m)=>n+m.packages.filter(p=>!p.done).length,0)}),[missions]);
  const stops=route[routeStep];
  const suggestions=[...new Set([...catalog.locations,...missions.flatMap(m=>m.packages.flatMap(p=>[p.pickup,p.dropoff]))])].filter(Boolean);
  return <main className="shell companion">
    <header><div><p className="eyebrow">STAR CITIZEN · PACKAGE ROUTES</p><h1>Package Route Planner</h1></div><button onClick={()=>openMission(createMission())}>+ Add mission</button></header>
    <section className="stats"><div><span>MISSIONS</span><strong>{stats.missions}</strong></div><div><span>PACKAGES</span><strong>{stats.packages}</strong></div><div><span>TO DELIVER</span><strong>{stats.pending}</strong></div><div><span>ROUTE STOPS</span><strong>{route.length}</strong></div></section>
    <section className="workspace-grid"><section className="panel"><h2>Missions</h2><div className="upload-bar"><label className="upload-control">{busy?`Scanning ${progress}`:'Upload contract screenshots'}<input type="file" accept="image/*" multiple onChange={e=>{scan([...e.target.files]);e.target.value=''}}/></label><button onClick={()=>openMission(createMission())}>Manual entry</button></div>
      <p className="helper">Upload one screenshot per selected contract. A popup lets you check every package before saving.</p>
      <div className="mission-cards">{missions.map(m=><article className="mission-card" key={m.id}><div className="mission-card-head"><strong>{m.title}</strong><span>{m.packages.length} package{m.packages.length===1?'':'s'}</span></div><div className="mission-groups"><div><b>Pick up</b>{Object.entries(Object.groupBy(m.packages,p=>p.pickup)).map(([place,ps])=><span key={place}>{place} <em>×{ps.length}</em></span>)}</div><div><b>Drop off</b>{Object.entries(Object.groupBy(m.packages,p=>p.dropoff)).map(([place,ps])=><span key={place}>{place} <em>×{ps.length}</em></span>)}</div></div><div className="mission-actions"><button onClick={()=>openMission(m)}>Edit / review</button><button className="icon-btn" onClick={()=>{setMissions(ms=>ms.filter(x=>x.id!==m.id));setRoute([])}}>Delete</button></div></article>)}{!missions.length&&<p className="empty">No missions yet. Scan a contract screenshot to begin.</p>}</div></section>
      <section className="panel"><h2>Route</h2><div className="route-controls"><label>Current location<input value={start} list="uex-locations" onChange={e=>setStart(e.target.value)} placeholder="Where are you now?"/></label><button className="primary" onClick={buildRoute}>Calculate route</button></div><p className="helper">All packages are routed; pickups happen before their deliveries. Actions at the same location share a stop.</p>
      {stops&&<><div className="route-nav"><button disabled={routeStep===0} onClick={()=>setRouteStep(routeStep-1)}>Previous</button><strong>Stop {routeStep+1} / {route.length}</strong><button disabled={routeStep===route.length-1} onClick={()=>setRouteStep(routeStep+1)}>Next</button></div><div className="current-stop"><span>CURRENT STOP</span><h3>{stops.place}</h3>{['Pickup','Drop-off'].map(kind=><div key={kind}><h4>{kind}</h4>{stops.actions.filter(a=>a.kind===kind).map(a=><p key={a.id}>{a.item} <small>· {a.mission}</small></p>)}{!stops.actions.some(a=>a.kind===kind)&&<p className="muted">None</p>}</div>)}</div><ol className="stop-list">{route.map((stop,i)=><li key={i}><button className={i===routeStep?'active':''} onClick={()=>setRouteStep(i)}><span>{i+1}. {stop.place}</span><small>{stop.actions.filter(a=>a.kind==='Pickup').length} pick up · {stop.actions.filter(a=>a.kind==='Drop-off').length} drop off</small></button></li>)}</ol></>}
      </section></section>
    <datalist id="uex-locations">{suggestions.map(n=><option key={n} value={n}/>)}</datalist><datalist id="uex-items">{catalog.items.map(n=><option key={n} value={n}/>)}</datalist>
    {modal&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setModal(null)}}><section className="mission-popup" role="dialog" aria-modal="true" aria-label="Review package mission"><div className="popup-head"><div><span className="eyebrow">{batch.length?'OCR REVIEW':'MISSION EDITOR'}</span><h2>{batch.length?`Screenshot ${index+1} of ${batch.length}`:'Package mission'}</h2></div><button onClick={()=>{setModal(null);setBatch([])}}>Close</button></div>
      <div className="popup-main"><div className="popup-image-column">{batch.length>0&&<><div className="batch-nav"><button disabled={index===0} onClick={()=>useScan(index-1)}>Previous</button><strong>{batch[index].source}</strong><button disabled={index===batch.length-1} onClick={()=>useScan(index+1)}>Next</button></div>{batch[index].image&&<ZoomImage src={batch[index].image}/>}<details><summary>Show OCR text</summary><pre>{Object.entries(batch[index].raw).map(([k,v])=>`${k.toUpperCase()}\n${v}`).join('\n\n')}</pre></details></>}
      {!batch.length&&<div className="popup-upload"><label className="upload-control">Scan screenshot<input type="file" accept="image/*" multiple onChange={e=>{scan([...e.target.files]);e.target.value=''}}/></label><textarea value={paste} onChange={e=>setPaste(e.target.value)} placeholder="Or paste contract title, details and primary objectives" rows={5}/><button onClick={readPaste}>Read pasted text</button></div>}</div>
      <div className="popup-form"><label>Mission title<input value={modal.title} onChange={e=>setModal({...modal,title:e.target.value})}/></label><div className="package-heading"><h3>Packages</h3><button onClick={()=>setModal(m=>({...m,packages:[...m.packages,{id:uuid(),name:'Package',pickup:'',dropoff:'',done:false}]}))}>+ Package</button></div><p className="helper">Rows with the same pickup and drop-off are grouped. Each row remains a separate package.</p>
      <div className="package-table-wrap"><table className="package-table"><thead><tr><th>ITEM</th><th>PICKUP</th><th>DROP-OFF</th><th aria-label="Delivered">DONE</th><th aria-label="Remove package"></th></tr></thead><tbody>{packageGroups.map((group,g)=><React.Fragment key={`${normal(group[0].package.pickup)}|${normal(group[0].package.dropoff)}`}>
        {group.length>1&&<tr className="package-group-row"><td colSpan="5">Same pickup & drop-off · {group.length} packages</td></tr>}
        {group.map(({package:p,index:i})=><tr key={p.id}><td><input aria-label={`Item for package ${i+1}`} list="uex-items" value={p.name} onChange={e=>editPackage(i,'name',e.target.value)}/></td><td><input aria-label={`Pickup for package ${i+1}`} list="uex-locations" value={p.pickup} onChange={e=>editPackage(i,'pickup',e.target.value)}/></td><td><input aria-label={`Drop-off for package ${i+1}`} list="uex-locations" value={p.dropoff} onChange={e=>editPackage(i,'dropoff',e.target.value)}/></td><td><input aria-label={`Delivered package ${i+1}`} type="checkbox" checked={!!p.done} onChange={e=>editPackage(i,'done',e.target.checked)}/></td><td><button type="button" aria-label={`Remove package ${i+1}`} className="icon-btn" onClick={()=>setModal(m=>({...m,packages:m.packages.filter((_,j)=>j!==i)}))}>×</button></td></tr>)}
      </React.Fragment>)}</tbody></table></div>
      <div className="popup-actions"><button className="primary" onClick={saveMission}>Save mission</button></div><p className="helper">UEX: {catalog.locations.length} locations · {catalog.items.length} items/commodities{catalog.failed.length?` · unavailable: ${catalog.failed.join(', ')}`:''}. Names remain editable.</p></div></div></section></div>}
    {notice&&<div className="toast" role="status">{notice}<button onClick={()=>setNotice('')}>×</button></div>}
  </main>;
}
export default App;
