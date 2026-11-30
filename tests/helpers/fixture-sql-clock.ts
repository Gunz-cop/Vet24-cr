/** Only for historical synthetic fixtures. Replace the exact clock
 * expression at the D1 boundary; never install in application code. */
export function withFixtureSqlClock(db:D1Database,clock:()=>number):D1Database{
 const rewrite=(sql:string)=>{
  const t=clock();if(!Number.isSafeInteger(t)||t<0)throw new Error('invalid fixture clock');
  return sql.replaceAll("unixepoch('now')",String(t));
 };
 return new Proxy(db,{get(target,key){
  if(key==='prepare')return (sql:string)=>target.prepare(rewrite(sql));
  if(key==='withSession')return (...args:Parameters<D1Database['withSession']>)=>{
   const session=target.withSession(...args);
   return new Proxy(session,{get(s,k){
    if(k==='prepare')return (sql:string)=>s.prepare(rewrite(sql));
    const v=Reflect.get(s,k,s);return typeof v==='function'?v.bind(s):v;
   }});
  };
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
 }});
}
