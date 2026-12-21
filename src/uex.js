const base='https://api.uexcorp.uk/2.0';
const resources=['outposts','poi','space_stations','cities','terminals','commodities','items'];

export async function loadCatalog(){
  const results=await Promise.allSettled(resources.map(async resource=>{
    const response=await fetch(`${base}/${resource}`);
    if(!response.ok)throw Error(`${resource}: ${response.status}`);
    const body=await response.json();
    return {resource,rows:Array.isArray(body.data)?body.data:[]};
  }));
  const locations=new Set(), items=new Set(),failed=[];
  results.forEach((r,i)=>{
    if(r.status==='rejected'){failed.push(resources[i]);return}
    for(const row of r.value.rows){
      const name=String(row.name||row.fullname||row.displayname||'').trim();
      if(!name)continue;
      if(['items','commodities'].includes(r.value.resource))items.add(name);
      else locations.add(name);
    }
  });
  return {locations:[...locations].sort(),items:[...items].sort(),failed};
}

export function suggestName(value,names){
  const v=(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  if(v.length<4)return '';
  const exact=names.find(n=>n.toLowerCase().replace(/[^a-z0-9]/g,'')===v);
  if(exact)return exact;
  return '';
}
