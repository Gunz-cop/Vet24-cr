import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {runProposalRunner} from "../../src/lib/admin/proposal-runner.ts";

const read=(path:string)=>readFileSync(new URL("../../"+path,import.meta.url),"utf8");
const migrationBase=read("migrations/0001_admin_panel.sql"),migration=read("migrations/0002_proposal_runner.sql");

test("legacy migration retained without changing stored proposals",()=>{
 for(const column of ["next_attempt_at","lease_owner","lease_until","state_version","branch_name","commit_sha","blob_sha","tree_sha","parent_sha","evidence_blob_sha"])
  assert.match(migration,new RegExp("ADD COLUMN "+column));
 assert.match(migration,/idx_clinic_proposals_ready/);
});
test("retired writer never reads env or calls fetch, even with credentials",async()=>{
 const originalFetch=globalThis.fetch;
 let calls=0;
 try{
  globalThis.fetch=async()=>{calls++;throw new Error("unexpected outbound");};
  const env=new Proxy({},{get(){throw new Error("unexpected credential or DB read");}});
  assert.deepEqual(await runProposalRunner(env),{processed:0,skipped:true,reason:"LEGACY_WRITER_RETIRED"});
  assert.equal(calls,0);
 }finally{globalThis.fetch=originalFetch;}
});
test("legacy pending, branch_created and committed proposals remain private and unchanged",async()=>{
 const mf=new Miniflare(convertV4MiniflareOptions({name:"retired-proposal-runner",script:"export default { fetch(){return new Response('ok')} }",modules:true,d1Databases:["DB"]}));
 const originalFetch=globalThis.fetch;
 let calls=0;
 try{
  const db=await mf.getD1Database("DB");
  for(const sql of (migrationBase+"\n"+migration).replace(/^--.*$/gm,"").split(";").map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
  for(const [n,status,stage] of [[1,"pending","blob"],[2,"branch_created","blob"],[3,"branch_created","tree"],[4,"branch_created","commit"],[5,"branch_created","ref"],[6,"committed","commit"]] as const){
   await db.prepare("INSERT INTO clinic_proposals (operation_id,subject,idempotency_key,payload_hash,slug,base_commit,payload_json,status,stage,attempts,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,datetime('now'))")
    .bind("op-"+n,"editor","key-"+n,"hash","demo","base",JSON.stringify({bodyMarkdown:"PRIVATE_MARKER",evidence:{private:"PRIVATE_MARKER"}}),status,stage).run();
  }
  const before=(await db.prepare("SELECT * FROM clinic_proposals ORDER BY operation_id").all()).results;
  globalThis.fetch=async()=>{calls++;throw new Error("unexpected outbound");};
  for(const ADMIN_ENABLED of ["false","true"]){
   assert.deepEqual(await runProposalRunner({DB:db,ADMIN_ENABLED,GITHUB_API_URL:"https://api.github.test",GITHUB_REPOSITORY:"org/repo",GITHUB_TOKEN:"fixture-token"}),{processed:0,skipped:true,reason:"LEGACY_WRITER_RETIRED"});
  }
  assert.equal(calls,0);
  assert.deepEqual((await db.prepare("SELECT * FROM clinic_proposals ORDER BY operation_id").all()).results,before);
 }finally{globalThis.fetch=originalFetch;await mf.dispose();}
});
test("Worker does not import or schedule the legacy writer and cron is removed",()=>{
 const worker=read("src/worker.ts"),config=read("wrangler.toml"),runner=read("src/lib/admin/proposal-runner.ts");
 assert.doesNotMatch(worker,/runProposalRunner|async scheduled\s*\(/);
 assert.doesNotMatch(config,/^\s*crons\s*=/m);
 assert.doesNotMatch(runner,/\bfetch\s*\(|\.prepare\s*\(|GITHUB_TOKEN|git\/blobs|git\/refs/);
});
test("HTTP legacy intake and retry are retired; editor cannot submit a permanent proposal",()=>{
 const api=read("src/lib/admin/api.ts"),editor=read("src/pages/admin/editar/[slug].astro");
 assert.doesNotMatch(api,/INSERT INTO clinic_proposals|UPDATE clinic_proposals|runProposalRunner/);
 assert.match(api,/LEGACY_PROPOSALS_RETIRED/);
 assert.match(editor,/id="propose" type="button" disabled/);
 assert.doesNotMatch(editor,/\/api\/admin\/clinic-proposals|<form\b/);
});
