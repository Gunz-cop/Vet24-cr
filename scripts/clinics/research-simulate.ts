import { runSyntheticSimulation, summarizeSyntheticSimulation } from './synthetic-simulation.ts';
if(process.argv.length!==3||process.argv[2]!=='--synthetic'){
  console.error('Uso: node scripts/clinics/research-simulate.ts --synthetic (sin acceso a red ni datos reales)');
  process.exitCode=1;
}else{
  const result=await runSyntheticSimulation();
  console.log(JSON.stringify(summarizeSyntheticSimulation(result),null,2));
  if(result.passed!==result.caseCount)process.exitCode=1;
}
