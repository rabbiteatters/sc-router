// Coordinates are fractions of the 1920×1080 Contracts screen. Only the selected
// contract is read: the list on the left contains OTHER accepted contracts.
const zones = {
  title: [0.351, 0.181, 0.312, 0.071],
  details: [0.351, 0.278, 0.275, 0.47],
  objectives: [0.635, 0.279, 0.281, 0.47],
};

export function cropForOcr(image, zone) {
  const [x,y,w,h] = zones[zone];
  const source = document.createElement('canvas');
  source.width = Math.round(image.width*w);
  source.height = Math.round(image.height*h);
  source.getContext('2d').drawImage(image, image.width*x, image.height*y,
    image.width*w, image.height*h, 0, 0, source.width, source.height);
  const output = document.createElement('canvas');
  output.width = source.width*3;
  output.height = source.height*3;
  const ctx = output.getContext('2d', {willReadFrequently:true});
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(source,0,0,output.width,output.height);
  const pixels = ctx.getImageData(0,0,output.width,output.height);
  // White lettering on dark blue panels: invert luminance to dark text on white.
  for(let i=0;i<pixels.data.length;i+=4){
    const [r,g,b] = pixels.data.slice(i,i+3);
    const v=255-Math.min(255,Math.max(0,(r*.20+g*.54+b*.26-18)*1.25));
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;
  }
  ctx.putImageData(pixels,0,0);
  return output;
}

const tidy = s => (s||'').replace(/\s+/g,' ').replace(/[.,;:]+$/,'').trim();
const location = s => tidy(s).replace(/^(?:the )?(?:marked point at|area surrounding)\s+/i,'').replace(/\s+(?:and continue(?: delivery)?|and transport multiple boxes).*$/i,'');
const key = s => tidy(s).toLowerCase().replace(/[^a-z0-9]/g,'');

export function parseContract({title='',details='',objectives=''}, source='Screenshot') {
  const heading=tidy(title.split('\n').find(line=>/COURIER NEEDED/i.test(line))||title.split('\n')[0]||'Courier mission');
  const detail=details.replace(/\r/g,'').replace(/\n\s*\n/g,'\n');
  const pickupSingle=detail.match(/PICKUP LOCATIONS?\s*[-–:]\s*([\s\S]*?)(?=DROP\s*OFF LOCATIONS?|DROPOFF LOCATIONS?|THREAT LEVEL|$)/i)?.[1]||'';
  const dropSingle=detail.match(/DROP\s*OFF LOCATIONS?\s*[-–:]\s*([\s\S]*?)(?=THREAT LEVEL|TRAVEL\s*[-–:]|$)/i)?.[1]||'';
  const pickupHint=location(pickupSingle.match(/(?:marked point at|go to)\s+([\s\S]*?)(?=\s+and (?:continue|transport)|\.|$)/i)?.[1]||'');
  const dropHint=location(dropSingle.match(/marked point at\s+([^\n.]+)/i)?.[1]||'');

  // Each primary Deliver objective is followed by its indented Collect objective.
  // A wrapped objective line is joined before extracting the place after to/from.
  const lines=objectives.split(/\n/).map(tidy).filter(Boolean);
  const entries=[];
  for(const line of lines){
    const stripped=line.replace(/^[^A-Za-z]*(?=(?:Deliver|Collect)\b)/i,'');
    if(/^(?:Deliver|Collect)\s/i.test(stripped)) entries.push(stripped);
    else if(entries.length && !/^(?:PRIMARY OBJECTIVES|DETAILS)/i.test(stripped)) entries[entries.length-1]+=' '+stripped;
  }
  const packages=[];
  for(let i=0;i<entries.length;i++){
    const delivery=entries[i].match(/^Deliver\s+(.+?)\s+to(?:\s+(.+))?$/i);
    if(!delivery) continue;
    const collection=entries[i+1]?.match(/^Collect\s+(.+?)\s+from\s+(.+)$/i);
    if(collection) i++;
    let pickup=location(collection?.[2]||pickupHint);
    let dropoff=location(delivery[2]||dropHint);
    if(pickupHint && (pickup.length<16 || /^(?:Rayari )?Cartwright Grove and/i.test(pickup))) pickup=pickupHint;
    if(dropHint && (dropoff.length<8 || key(dropoff).startsWith(key(dropHint).slice(0,8)))) dropoff=dropHint;
    // The explicit briefing is usually clearer than OCR of a repeated objective.
    if(pickupHint && key(pickup).slice(0,8)===key(pickupHint).slice(0,8) && key(pickup).length<key(pickupHint).length+4) pickup=pickupHint;
    if(dropHint && key(dropoff).slice(0,8)===key(dropHint).slice(0,8)) dropoff=dropHint;
    packages.push({name:`${heading} · ${tidy(delivery[1])}`,pickup,dropoff,system:'Nyx',done:false,source,review:!collection||!pickup||!dropoff});
  }
  // Resolve a clipped first objective against a repeated, fully read location.
  for(const p of packages){
    if(p.pickup.length<21){
      const suffix=p.pickup.split(/\s+/).slice(-2).join(' ').toLowerCase();
      const match=packages.find(x=>x!==p && x.pickup.toLowerCase().endsWith(suffix) && x.pickup.length>p.pickup.length);
      if(match)p.pickup=match.pickup;
    }
  }
  return {packages,heading,raw:{title,details,objectives}};
}
