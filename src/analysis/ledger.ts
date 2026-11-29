// Keep the original array position as the citation identity, including after ranking.
type SourceText = {date?:string;title:string; snippet:string; url:string};
const terms = (text:string) => new Set(text.toLowerCase().match(/[a-z0-9-]{4,}/g) || []);
const business = /revenu|pricing|customer|competi|strategy|expan|launch|product|cost|own|decision|contract|margin|plan|hir|deploy|instead|already|however|limit/i;

function claimsBySource(value:unknown, result=new Map<string,string[]>()) {
  if (typeof value==="string") {
    for (const [,id] of value.matchAll(/\[(S\d+)\]/g)) result.set(id,[...(result.get(id)||[]),value]);
  } else if (value && typeof value==="object") {
    const row=value as Record<string,unknown>;
    if(typeof row.id==="string" && typeof row.quote==="string") result.set(row.id,[...(result.get(row.id)||[]),row.quote]);
    if (Array.isArray(row.source_ids)) {
      const context=Object.values(row).filter(v=>typeof v==="string").join(" ");
      for(const id of row.source_ids) if(typeof id==="string") result.set(id,[...(result.get(id)||[]),context]);
    }
    for(const child of Object.values(value)) claimsBySource(child,result);
  }
  return result;
}

export function evidenceLedger(sources:SourceText[], budget:number, claims?:unknown) {
  const byId=claimsBySource(claims);
  const ranked=sources.map((source,index)=>{
    const id="S"+(index+1), keywords=terms((byId.get(id)||[]).join(" "));
    // Break up long single-line extracts as well as conventional paragraphs.
    const passages=source.snippet.split(/\n+|(?<=[.!?])\s+/)
      .flatMap(sentence=>sentence.match(/.{1,360}(?:\s+|$)|.{1,360}/gu)||[]);
    const ranked=passages.map((quote,position)=>({quote:quote.trim(),position,
      score:[...terms(quote)].filter(t=>keywords.has(t)).length*4+Number(business.test(quote))}))
      .filter(p=>p.quote).sort((a,b)=>b.score-a.score||a.position-b.position);
    return {id,date:source.date,title:source.title.slice(0,180),url:source.url,ranked};
  }).sort((a,b)=>Number(byId.has(b.id))-Number(byId.has(a.id)));
  const result=ranked.map(({id,date,title,url})=>({id,title,...(date?{date}:{}),origin:new URL(url).hostname,excerpts:[] as string[]}));
  let remaining=budget-JSON.stringify(result).length;
  if(remaining<0) throw new Error("Evidence index exceeds the configured context budget.");
  for(let i=0;i<ranked.length && remaining>0;i++){
    const source=ranked[i];
    const allowance=Math.min(byId.size && !byId.has(source.id)?480:1600,Math.floor(remaining/(ranked.length-i)));
    let used=0;
    const selected=source.ranked.filter(p=>{
      const size=JSON.stringify(p.quote).length+1;
      if(used+size>allowance) return false;
      used+=size;
      return true;
    }).sort((a,b)=>a.position-b.position);
    if(!selected.length && allowance>=60 && source.ranked.length) {
      const quote=source.ranked[0].quote.slice(0,Math.floor((allowance-4)/2));
      selected.push({...source.ranked[0],quote});
      used=JSON.stringify(quote).length+1;
    }
    result[i].excerpts=selected.map(p=>p.quote);
    remaining-=used;
  }
  return result;
}

export function checkedClaims(value:unknown,sources:SourceText[],issues:string[]) {
  const kinds=["documented fact","stated ambition","inference","unknown"];
  if(!Array.isArray(value)) {issues.push("Missing claim ledger.");return [];}
  return value.flatMap(row=>{
    if(!row || !kinds.includes(row.kind) || typeof row.claim!=="string" || !row.claim.trim()) {
      issues.push("Malformed ledger claim.");return [];
    }
    const support=Array.isArray(row.support)?row.support:[];
    const valid=support.every((s:{id:string;quote:string})=>s && /^S[1-9]\d*$/.test(s.id) && typeof s.quote==="string" &&
      s.quote.trim().length>=8 && sources[Number(s.id.slice(1))-1]?.snippet.includes(s.quote));
    if(!valid || (!support.length && row.kind!=="unknown")) {
      issues.push("Claim lacks a matching source excerpt: "+row.claim.slice(0,120));return [];
    }
    if(row.kind==="documented fact" && /\b(?:uses|runs|deployed|operates)\b/i.test(row.claim) &&
      support.every((s:{quote:string})=>/experience (?:with|of)|familiarity with|required skills|nice.to.have|preferred qualification/i.test(s.quote))) {
      issues.push("Hiring qualifications cannot establish deployment: "+row.claim.slice(0,120));return [];
    }
    return [{kind:row.kind,claim:row.claim,support:support.map((s:{id:string;quote:string})=>({id:s.id,quote:s.quote}))}];
  });
}

export async function fingerprint(value:unknown) {
  const bytes=new TextEncoder().encode(JSON.stringify(value));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export async function evidenceManifest(sources:SourceText[]) {
  return Promise.all(sources.map(async(source,index)=>({
    id:"S"+(index+1),url:source.url,
    hash:await fingerprint([source.title,source.url,source.snippet])
  })));
}
