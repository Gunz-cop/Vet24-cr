# Bitácora: el plan que se perdió entre sesiones

Material base para artículos de LinkedIn. No es el artículo: son los hechos, en orden, y lo que aprendí. Se va llenando conforme avancemos.

Proyecto: Vet24cr.com, directorio de veterinarias de emergencia en Costa Rica (112 fichas).
Objetivo desde el inicio: un motor fiable que traiga bien los datos de cada veterinaria (web, redes, horario) y diga de dónde salió cada dato.

## 1. Qué pasó (hechos)

**29 de noviembre: el plan.**
- Diseñé el plan del motor con un modelo muy potente (Astra) a su máximo esfuerzo, para luego ejecutarlo en sesiones más livianas.
- El plan quedó en el repo: 6 entregas (0 a 5), de 14 a 22 días de trabajo, con pruebas concretas. Una de ellas era el caso Medical Care: su sitio vencido decía 9 a. m. a 9 p. m., pero Google Maps y sus redes dicen 24/7.
- El costo: tres límites de 5 horas en tres días. En el tercero hice una consulta para empezar a orquestar y el modelo se consumió todo el límite razonando, antes de contestar.
- Decisión: dejar ese modelo solo para el plan y seguir en otra herramienta, con otra cuota.

**Los días siguientes: la ejecución.**
- Seguí en un proyecto de ChatGPT con razonamiento máximo, como arquitecto que orquestaba a Codex y Claude Code. Yo pasaba los prompts copiando y pegando.
- La conversación se hizo tan larga que no pudo continuar. No logré que me diera un resumen.
- Abrí una sesión nueva, pegué el último mensaje y le pregunté si podía retomar. Dijo que sí, lo reconstruyó y seguimos. Confié en que había entendido todo el proyecto.
- Lo hice así tres veces. Nunca le pedí que releyera el plan ni los documentos.

**La señal que no supe leer.**
- El plan tenía pocas entregas. De pronto íbamos en hitos H11, H14, H20, H40.
- Cada auditoría traía hallazgos, cada hallazgo traía otra ronda. Hubo unas 20 rondas de auditoría interna.
- Me preguntaba: ¿por qué no avanzamos? El proyecto crecía, pero el motor no mejoraba.

**11 de diciembre: la revisión independiente.**
- En la cuarta sesión sumé a Claude como segundo arquitecto y auditor, con su propia cuota. Le pedí revisar el repo en solo lectura.
- Lo que encontró:
  - El plan original nunca llegó a producción ni al laboratorio.
  - Entregas 0 a 3: a medias, solo con datos de prueba.
  - Entrega 4 (que el horario salga igual en todo el sitio): nunca empezó. Es justo la causa del problema que ven los usuarios.
  - Entrega 5 (piloto con 42 veterinarias reales): no empezó.
  - Unos 200 commits del motor quedaron fuera de producción y del laboratorio.
  - El laboratorio terminó con 13 clínicas inventadas y un rediseño visual: el mismo motor con otro cascarón.
- El síntoma en producción: un viernes a las 10 a. m. el sitio marca 68 veterinarias abiertas de 112. Las otras 44 salen "por confirmar" porque el lector descarta el horario si trae texto extra o porque no hay horario.
- Lo que se perdió entre sesiones no fue la idea, fue el orden de las entregas.

## 2. Por qué pasó (mi lectura)

- **El contexto vivía en la conversación, no en el proyecto.** Cuando la conversación murió, el rumbo murió con ella.
- **"Retomar desde el último mensaje" reconstruye el tono, no el plan.** El modelo dijo que sí podía, y sonaba convincente.
- **Nadie comparaba el avance contra el plan.** Se medía el trabajo hecho, no la distancia al objetivo.
- **Auditar sin rumbo hace crecer el trabajo.** Cada hallazgo parecía urgente; ninguno acercaba la entrega 4.
- **Lo visible tapó lo importante.** El rediseño se veía avanzar; el motor no.

## 3. Lo que cambiamos (en curso)

- El plan de Astra es la fuente de verdad. Nada fuera del plan sin mi aprobación.
- Un documento de estado en el repo (`docs/coordinacion/ESTADO.md`): toda sesión, de cualquier agente, termina actualizándolo. Si no se actualizó, la sesión no terminó.
- Cada desviación se anota con fecha en `DECISIONES.md`.
- Papeles separados: un agente lleva el rumbo y audita, otro implementa. Quien implementa no se audita a sí mismo.
- Lo visual queda en pausa hasta que el motor sea fiable.

## 4. Pendiente de documentar

- Cómo se destraba la entrega 4 y si sube el número de abiertas a las 10 a. m.
- Si el motor detecta el caso Medical Care y los demás casos de prueba.
- Si la regla de ESTADO.md aguanta el siguiente cambio de sesión.

## 5. Ideas de artículos

1. **Cómo perdí una semana de trabajo con IA sin darme cuenta.** El plan potente, el costo, las sesiones que "retomaban", los hitos que crecían.
2. **Por qué necesitas un auditor que no sea el que implementa.** Cómo una revisión independiente encontró la desviación en una tarde.
3. **Cómo lo resolvimos.** El documento de estado, la vuelta al plan y los números antes y después. (Por escribir cuando terminemos.)
