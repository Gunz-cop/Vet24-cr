import {runSyntheticScale,verifySyntheticScale} from './synthetic-scale.ts';
import {createHash} from 'node:crypto';
import {freezeEvaluationSet,poolCommitment,syntheticCandidates,verifyFreeze} from './evaluation-freeze.ts';
// H30: synthetic rehearsal at the 112-clinic scale plus the P2 freeze mechanism.
// No network, DNS, wall clock, disk or real data; the report holds counts and fixed codes only.
if(process.argv.length!==3||process.argv[2]!=='--synthetic'){
  console.error('Uso: node scripts/clinics/research-rehearse.ts --synthetic (sin acceso a red ni datos reales)');
  process.exitCode=1;
}else{
  const scale=await runSyntheticScale();
  const acceptance=verifySyntheticScale(scale);
  const candidates=syntheticCandidates(112);
  // This public fixture key exercises the mechanism with fictional data only.
  // H34: a constant key is now refused as degenerate; this one is derived from a public label.
  const fixtureKey=new Uint8Array(createHash('sha256').update('vet24 public synthetic fixture key').digest());
  const seed='h30-synthetic-seed';
  const committed=poolCommitment(candidates);
  const freeze=freezeEvaluationSet(candidates,seed,7,fixtureKey,committed);
  const verification=verifyFreeze(freeze,candidates,fixtureKey,{seed,pool:candidates});
  const freezeSummary={schemaVersion:freeze.schemaVersion,scope:freeze.scope,commitment:freeze.commitment,sample:freeze.entries.length,
    holdout:freeze.entries.filter(e=>e.holdout).length,manifestFingerprint:freeze.manifestFingerprint,verification,metrics:freeze.metrics};
  console.log(JSON.stringify({rehearsal:scale.report,acceptance,freeze:freezeSummary},null,2));
  if(!acceptance.pass||!verification.ok)process.exitCode=1;
}
