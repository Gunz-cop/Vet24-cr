// Shared pure cache contract. This verifies syntax and exact textual
// uniqueness, not the effective destination or ownership of a remote alias.
export const LINKZIP_CACHE_MAX_BYTES=256*1024;
export const LINKZIP_CACHE_MAX_ENTRIES=4096;
export const isLinkzipAlias=(value:unknown):value is string=>
 typeof value==='string'&&/^https:\/\/linkzip\.uk\/[A-Za-z0-9_-]{1,128}$/.test(value);
const validKey=(key:string)=>!!key&&key.length<=2048&&!['__proto__','constructor','prototype'].includes(key);
export function validLinkzipCache(value:unknown):value is Record<string,string>{
 if(!value||typeof value!=='object'||Array.isArray(value)||
  ![Object.prototype,null].includes(Object.getPrototypeOf(value)))return false;
 const entries=Object.entries(value);
 if(entries.length>LINKZIP_CACHE_MAX_ENTRIES||
  entries.some(([key,alias])=>!validKey(key)||!isLinkzipAlias(alias)))return false;
 return new Set(entries.map(([,alias])=>alias)).size===entries.length;
}
/** Decode only a flat JSON object of strings. Inspect decoded key tokens
 * before constructing the object: JSON.parse on the whole object would erase
 * duplicate keys (including equivalent Unicode escapes). Strict JSON grammar,
 * bounded bytes/entries, no raw values or exception messages returned. */
export function parseLinkzipCache(input:Uint8Array|string):Record<string,string>|null{
 try{
  if(typeof input==='string'&&input.length>LINKZIP_CACHE_MAX_BYTES)return null;
  const bytes=typeof input==='string'?new TextEncoder().encode(input):input;
  if(bytes.byteLength>LINKZIP_CACHE_MAX_BYTES)return null;
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  let pos=0;
  const whitespace=/[ \t\r\n]*/y;
  const quoted=/"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  const skip=()=>{whitespace.lastIndex=pos;whitespace.exec(text);pos=whitespace.lastIndex;};
  const take=(char:string)=>{skip();if(text[pos]!==char)return false;pos++;return true;};
  const string=():string|null=>{
   skip();quoted.lastIndex=pos;const match=quoted.exec(text);if(!match)return null;
   pos=quoted.lastIndex;return JSON.parse(match[0]) as string;
  };
  if(!take('{'))return null;
  const entries=new Map<string,string>(),aliases=new Set<string>();
  if(!take('}')){
   while(true){
    const key=string();
    if(key===null||!validKey(key)||entries.has(key)||!take(':'))return null;
    const alias=string();
    if(!isLinkzipAlias(alias)||aliases.has(alias)||entries.size>=LINKZIP_CACHE_MAX_ENTRIES)return null;
    entries.set(key,alias);aliases.add(alias);
    if(take('}'))break;
    if(!take(','))return null;
   }
  }
  skip();if(pos!==text.length)return null;
  return Object.fromEntries(entries);
 }catch{return null;}
}
