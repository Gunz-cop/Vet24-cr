# Piloto de correcciones y reconstrucción factual — 2026-11-29

Estado: **evaluación editorial manual y primer módulo puro de revisión**, no ejecución del futuro investigador autónomo. Base de fichas: `main@8fb73f83eb43d6da19dabae63897abe7d40874a3`. No se incluyen correspondencia, contactos de reportantes, coordenadas de origen Google ni datos privados. Las fuentes externas son pistas de investigación; no se presume su independencia o permiso de reutilización sistemática.

## Auditoría del catálogo

CI [46278076875](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46278076875), commit `75d70ccc66f8b642ff410981f64b0d117d52d967`: success; 142 unitarias aprobadas, 0 fallos. Informe: 112 fichas, 86 parseables, 26 bloqueos estructurales, 46 incidencias (17 BOM, 9 delimitadores compactos, 20 URLs heredadas/invalidables por el contrato estricto). [Artefacto de auditoría](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46278076875/artifacts/15317210666). Cobertura de redes medida únicamente en las 86 parseables. La suma de incidencias no equivale al número de fichas con errores. Esta auditoría no confirma hechos operativos.

## 1. Medical Care — reconstrucción editorial por hechos

Referencia: [ficha versionada](https://github.com/Gunz-cop/Vet24-cr/blob/8fb73f83eb43d6da19dabae63897abe7d40874a3/src/content/clinicas/hospital-vet-medical-care-heredia.md). Elegimos 12 afirmaciones normalizadas; no son todas las claves del Markdown. La investigación externa fue dirigida por la identidad de la clínica y no fue ciega. Una coincidencia es concordancia semántica, no certeza de vigencia.

| Afirmación de referencia | Reconstrucción a partir de fuentes públicas | Resultado externo | Decisión de revisión |
| --- | --- | --- | --- |
| Identidad Hospital Veterinario Medical Care | Coincide | match | conservar |
| Heredia centro | Coincide | match | conservar |
| 25 m oeste Escuela Moya | Coincide en localización principal, sin afirmar otros detalles | match | conservar texto editorial |
| Teléfono principal 2262-6826 | Coincide | match | conservar |
| WhatsApp 8639-6793 | Coincide | match | conservar |
| Cirugía | Coincide (no prueba cirugía de urgencia) | match | conservar alcance histórico, revisar urgencias por separado |
| Internamiento | Coincide | match | conservar |
| Pequeños mamíferos exóticos | Coincide | match | conservar |
| No publicar web antigua | Dominio muestra vencimiento | match | conservar vacío; no restaurar por resultados indexados |
| Atención 24 h | Horario antiguo 9–21 en fuentes secundarias, alcance y vigencia no resueltos | unknown | conservar corrección histórica; revisar acceso vigente |
| Médico presencial toda la noche | Contratación nocturna publicada no prueba cobertura de todos los días | unknown | conservar corrección histórica; reconfirmar |
| Hotel exclusivo para gatos | Sin respaldo público suficiente en esta investigación | unknown | conservar corrección histórica, no cambiar especie ni condiciones |

Reconstrucción externa: 9/12 (75%) de concordancia; 3 abstenciones, no 100% de exactitud. Conservación propuesta: 12/12 de las afirmaciones seleccionadas (100%), al conservar los hechos históricos que no se pueden verificar de nuevo. Esta segunda métrica mide preservación, no redescubrimiento ni confirmación actual. Cirugía de urgencia, admisión sin cita, fechas, horarios por servicio, redes y coordenadas no se reconfirman en esta muestra. No se cambia la ficha ni se publica un estado presencial confirmado nuevo.

Fuentes públicas: [dominio vencido](https://hospitalveterinariomedicalcare.com/), [directorio de servicios](https://mascoticas.cr/listing/hospital-veterinario-medical-care/), [perfil republicado con teléfono y turnos de contratación](https://www.findglocal.com/CR/Heredia/100414985373799/Hospital-Veterinario-Medical-Care). El horario indexado de la web caducada no prevalece sobre la corrección histórica.

## 2. Drs. Chacón — completar una corrección parcial

Referencia: [ficha versionada](https://github.com/Gunz-cop/Vet24-cr/blob/8fb73f83eb43d6da19dabae63897abe7d40874a3/src/content/clinicas/hospital-vet-drs-chacon-guadalupe.md). El registro ya contiene seis de siete elementos del escenario de corrección: web, 24 h, presencia médica, teléfono principal, dirección y coordenadas coincidentes con la revisión anterior. La coincidencia de coordenadas no prueba su procedencia válida. El elemento faltante es el contacto secundario con alcance de urgencias. El número 8702-6433 aparece como contacto comercial en publicaciones de octubre; no se confirmó su función nocturna. Candidato: teléfono secundario general, con revisión editorial previa; mantener desconocido su alcance de urgencias. La web no fue accesible en esta consulta: no declararla caducada por ese fallo. La ubicación exige fuente autorizada y enlaces de navegación por texto.

Fuentes públicas: [publicaciones republicadas](https://www.voofla.com/CR/San-Jos%C3%A9/954707781256606/Hospital-Veterinario-Drs.-Chac%C3%B3n), [directorio con dirección y contacto](https://www.dogpackapp.com/es/services/costa-rica/san-jose/guadalupe/hospital-veterinario-drs-chacon-24-horas), [web reportada](https://hospitalveterinariodrschacon.com/urgencias/).

Cobertura literal inicial: 6/7 (85,7%). No elevar a 7/7 por encontrar el número en publicidad de tienda: el alcance de urgencias sigue sin verificar.

## 3. Atlantic Vet — corrección nueva

Referencia: [ficha versionada](https://github.com/Gunz-cop/Vet24-cr/blob/8fb73f83eb43d6da19dabae63897abe7d40874a3/src/content/clinicas/atlantic-vet-guapiles.md). Candidato para teléfono principal: 2710-0378, respaldado por [Cybo](https://es.cybo.com/CR-biz/veterinaria-atlantic-vet) y [TodosBiz](https://www.todosbiz.com/CR/veterinaria-atlantic-vet-2710-0378); una fuente histórica conserva el dato anterior. No se presume independencia. [PR editorial #55](https://github.com/Gunz-cop/Vet24-cr/pull/55): propuesta aislada, phone_verified false hasta confirmación directa. Cobertura de la única corrección: actual 0/1, propuesta 1/1; no publicada ni confirmada por llamada.

Candidatos adicionales: horario partido en directorios; el sábado presenta diferencias y no se debe sobrescribir. Perfil [Facebook candidato](https://www.facebook.com/563016724052724/) hallado a través de [Voofla](https://www.voofla.com/CR/Gu%C3%A1piles/563016724052724/Atlantic-Vet), no accesible para verificación directa; existe más de un identificador candidato. No publicar por parecido de nombre. WhatsApp queda sin nueva confirmación.

## Reglas extraídas y evaluación siguiente

- Preservar una decisión histórica sin confundirla con vigencia confirmada. No restablecer dominios caducados. Una nueva declaración directa revisada puede reabrir el caso, no restaurarlo automáticamente.
- Un contacto comercial y una línea operativa de emergencia son hechos diferentes. Ante fuentes contradictorias, ofrecer candidatos al editor, no elegir por mayoría de directorios.
- Mantener métricas separadas: cobertura sobre todas las afirmaciones, exactitud sobre evaluables, conservación y correcciones resueltas. Los desconocidos nunca desaparecen del denominador de cobertura. En la fase autónoma congelar la referencia y evaluar sin leer la respuesta esperada; no usar la ficha actual como fuente de redescubrimiento.
- `scripts/clinics/field-review.ts` implementa un primer planificador puro de decisiones por campo (sin adquisición ni escritura), con fixtures sintéticos de estas clases de fallo. Los estados de fuente son aportados por un revisor; no se atribuye autoridad automáticamente. Su salida no concede publicación ni cambia flags. El piloto real sigue siendo manual; falta integrar contratos de evidencia y vigencia, resolver identidad, obtener fuentes y ejecutar la comparación de forma independiente.
