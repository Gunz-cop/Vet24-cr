// Server-owned URLs only. Bounds apply to decoded response bytes, not just
// Content-Length. Never follow redirects or log remote response data.
export const GITHUB_READ_BUDGET_MS=10_000;
const MAX_RESPONSE_BYTES=1024*1024;
const MAX_REQUEST_MS=5_000;
type Result={status:number;value:unknown};
export async function readBoundedGithubJson(url:string,headers:Record<string,string>,deadline:number):Promise<Result>{
 const remaining=Math.min(MAX_REQUEST_MS,deadline-Date.now());
 if(!Number.isFinite(remaining)||remaining<=0)throw new Error('GITHUB_READ_TIMEOUT');
 const controller=new AbortController();
 let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 let timer:ReturnType<typeof setTimeout>|undefined;
 const timeout=new Promise<never>((_,reject)=>{
  timer=setTimeout(()=>{controller.abort();reject(new Error('GITHUB_READ_TIMEOUT'));},remaining);
 });
 const read=async():Promise<Result>=>{
  const response=await fetch(url,{headers,method:'GET',redirect:'manual',signal:controller.signal});
  if(controller.signal.aborted){void response.body?.cancel().catch(()=>{});throw new Error('GITHUB_READ_TIMEOUT');}
  if(!response.ok){void response.body?.cancel().catch(()=>{});return {status:response.status,value:null};}
  const length=response.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_RESPONSE_BYTES)){
   void response.body?.cancel().catch(()=>{});throw new Error('GITHUB_READ_LIMIT');
  }
  if(!response.body)throw new Error('GITHUB_READ_EMPTY');
  reader=response.body.getReader();
  // Fixed-size buffer avoids accumulating arbitrarily many tiny chunks.
  const bytes=new Uint8Array(MAX_RESPONSE_BYTES);
  let used=0;
  while(true){
   const chunk=await reader.read();
   if(controller.signal.aborted)throw new Error('GITHUB_READ_TIMEOUT');
   if(chunk.done)break;
   if(chunk.value.byteLength>MAX_RESPONSE_BYTES-used)throw new Error('GITHUB_READ_LIMIT');
   bytes.set(chunk.value,used);used+=chunk.value.byteLength;
  }
  if(Date.now()>=deadline)throw new Error('GITHUB_READ_TIMEOUT');
  return {status:response.status,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)))};
 };
 try{return await Promise.race([read(),timeout]);}
 finally{
  if(timer!==undefined)clearTimeout(timer);
  if(reader){void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{/* already released */}}
  controller.abort();
 }
}
