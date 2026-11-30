// Browser-side presentation only. No authorization, no persistent state.
const fields=['web','facebook','instagram'] as const;
const labels={web:'Sitio web',facebook:'Facebook',instagram:'Instagram'};
const reasons={
 unchanged:'Sin modificación propuesta.',
 explicit_removal:'Retiro explícito previsto; no guardado.',
 no_link:'Sin enlace.',
 invalid_link:'Formato o destino no admitido.',
 retired_link:'Enlace retirado; no restaurar automáticamente.',
 review_required:'Sin revisión editorial vigente.',
 review_stale:'Revisión vencida o fuera de vigencia.',
 unresolved_negative_review:'Hallazgo negativo sin resolución editorial positiva vigente.',
 redirect_review:'Redirección pendiente de revisión.',
 unrelated_content:'Contenido no relacionado con la veterinaria.',
 expired_domain:'Dominio vencido o reutilizado.',
 wrong_branch:'Enlace de otra sucursal.',
 unavailable:'Destino no disponible; no implica cierre.',
 ambiguous:'Identidad del destino no confirmada.',
 matched_branch:'Destino revisado para esta sucursal.',
 snapshot_mismatch:'La revisión de la ficha no coincide.',
 shortener_review_required:'El enlace abreviado requiere revisión.',
 ambiguous_review:'Hay revisiones contradictorias.'
} as const;
const dispositions={preserve:'Sin cambio',allow_removal:'Retiro previsto',ready_for_editor:'Listo para revisión editorial',hold:'Requiere revisión'} as const;
type Row={field:string;label:string;message:string;disposition:string};
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function parseLinkDiagnosticView(raw:unknown):{summary:string;rows:Row[]}|null{
 if(!record(raw)||raw.scope!=='links_only_no_publication_authority'||(raw.status!=='hold'&&raw.status!=='ready_for_editor')||
 !Array.isArray(raw.diagnostics)||raw.diagnostics.length!==fields.length)return null;
 const rows:Row[]=[];
 for(const field of fields){
  const matches=raw.diagnostics.filter((r:unknown)=>record(r)&&r.field===field);
  if(matches.length!==1)return null;
  const d=matches[0] as Record<string,unknown>;
  if(typeof d.reason!=='string'||!Object.hasOwn(reasons,d.reason)||typeof d.disposition!=='string'||!Object.hasOwn(dispositions,d.disposition)||
    !['unchanged','remove','replace'].includes(String(d.change)))return null;
  if(d.change==='unchanged'&&d.disposition!=='preserve'&&d.disposition!=='hold')return null;
  if(d.change==='remove'&&d.disposition!=='allow_removal'&&d.disposition!=='hold')return null;
  if(d.change==='replace'&&d.disposition!=='ready_for_editor'&&d.disposition!=='hold')return null;
  rows.push({field,label:labels[field],message:reasons[d.reason as keyof typeof reasons],disposition:dispositions[d.disposition as keyof typeof dispositions]});
 }
 return {summary:raw.status==='hold'?'Hay enlaces que requieren atención.':'Consulta completada; no autoriza guardar ni publicar.',rows};
}
/** Ignore stale responses even if fetch cancellation is not honored. */
export function createDiagnosticGeneration(){
 let generation=0;
 return {invalidate:()=>++generation,begin:()=>++generation,isCurrent:(id:number)=>id===generation};
}
