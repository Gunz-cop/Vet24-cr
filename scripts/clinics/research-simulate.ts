import { runSyntheticSimulation, summarizeSyntheticSimulation } from './synthetic-simulation.ts';
import {runSyntheticBatch,summarizeSyntheticBatch} from './synthetic-batch.ts';
if(process.argv.length!==3||process.argv[2]!=='--synthetic'){
  console.error('Uso: node scripts/clinics/research-simulate.ts --synthetic (sin acceso a red ni datos reales)');
  process.exitCode=1;
}else{
  const result=await runSyntheticSimulation();
  const batch=await runSyntheticBatch();
  console.log(JSON.stringify({...summarizeSyntheticSimulation(result),schemaVersion:6,batch:summarizeSyntheticBatch(batch)},null,2));
  if(result.passed!==result.caseCount||!batch.pass)process.exitCode=1;
}
