export function signalEvidenceValid(development:string,excerpt:string,source:string):boolean {
 const norm=(s:string)=>s.replace(/\s+/g," ").trim();
 const quote=norm(excerpt), claim=norm(development);
 if(quote.length<20||quote.length>350||!norm(source).includes(quote)||!claim)return false;
 const numbers=(s:string)=>s.match(/\d[\d,.]*(?:\s?[%+]|\s?(?:million|billion|trillion|[MBK])\b)?/gi)||[];
 if(numbers(claim).some(n=>!numbers(quote).some(q=>q.toLowerCase().replace(/\s/g,"")===n.toLowerCase().replace(/\s/g,""))))return false;
 if(/\b(experience|track record|demonstrated ability)\b/i.test(quote)&&/\b(is scaling|has grown|grew|currently employs|has reached)\b/i.test(claim))return false;
 return true;
}
