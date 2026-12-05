import {runSyntheticScale} from './synthetic-scale.ts';
import {freezeEvaluationSet,syntheticCandidates,verifyFreeze} from './evaluation-freeze.ts';
// H30: synthetic rehearsal at the 112-clinic scale plus the P2 freeze mechanism.
// No network, DNS, wall clock, disk or real data; the report holds counts and fixed codes only.
if(process.argv.length!==3||process.argv[2]!=='--synthetic'){
  console.error('Uso: node scripts/clinics/research-rehearse.ts --synthetic (sin acceso a red ni datos reales)');
  process.exitCode=1;
}else{
  const {report}=await runSyntheticScale();
  const candidates=syntheticCandidates(112);
  const freeze=freezeEvaluationSet(candidates,'h30-synthetic-seed');
  const verification=verifyFreeze(freeze,candidates);
  const freezeSummary={schemaVersion:freeze.schemaVersion,scope:freeze.scope,sample:freeze.entries.length,
    holdout:freeze.entries.filter(e=>e.holdout).length,manifestFingerprint:freeze.manifestFingerprint,verification,metrics:freeze.metrics};
  console.log(JSON.stringify({rehearsal:report,freeze:freezeSummary},null,2));
  if(report.batch.runStatus!==null||!verification.ok)process.exitCode=1;
}
