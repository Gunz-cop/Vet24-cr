import { runSyntheticSimulation, summarizeSyntheticSimulation } from './synthetic-simulation.ts';
import {runSyntheticBatch,summarizeSyntheticBatch} from './synthetic-batch.ts';
import {evaluateSyntheticP1} from './synthetic-p1-acceptance.ts';
import {runAdditionalContactSimulation} from './synthetic-additional-contacts.ts';
if(process.argv.length!==3||process.argv[2]!=='--synthetic'){
  console.error('Uso: node scripts/clinics/research-simulate.ts --synthetic (sin acceso a red ni datos reales)');
  process.exitCode=1;
}else{
  const result=await runSyntheticSimulation();
  const batch=await runSyntheticBatch();
  const individualReport=summarizeSyntheticSimulation(result),batchReport=summarizeSyntheticBatch(batch);
  const acceptance=evaluateSyntheticP1(individualReport,batchReport);
  const additionalContacts=await runAdditionalContactSimulation();
  console.log(JSON.stringify({...individualReport,schemaVersion:8,batch:batchReport,acceptance,additionalContacts},null,2));
  if(result.passed!==result.caseCount||!batch.pass||acceptance.status!=='passed'||!additionalContacts.pass)process.exitCode=1;
}
