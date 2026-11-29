# Sesiones desechables, conocimiento persistente

**Bitácora de ingeniería de software con agentes de IA** · 2026-11-29 · v0.1 · Documento vivo

Este documento registra experiencias, hipótesis, experimentos y reglas operativas del desarrollo de Vet24. Es independiente del contenido veterinario publicado por el sitio. No es documentación oficial de OpenAI ni una evaluación comparativa controlada de modelos.

## 1. Observación inicial

Durante la preparación del motor de fichas, GPT-6.2 Astra con esfuerzo máximo y velocidad estándar elaboró el plan de implementación. El mantenedor reportó que, al pasar a la implementación, alcanzó tres veces el límite de uso en sesiones de pocos minutos, incluso tras esperar la renovación del cupo.

El agente dejó avances parciales en GitHub. La existencia de la PR y de un documento de relevo permitió recuperar el estado sin depender de la conversación original.

**Hecho observado:** se alcanzó un límite de uso durante varias continuaciones de una sesión extensa. No se dispone de telemetría por turno, tokens, porcentaje de cupo inicial ni mediciones de caché. La duración es aproximada y declarada por el mantenedor.

**Hipótesis:** una tarea amplia combinada con contexto acumulado, herramientas y esfuerzo máximo puede consumir rápidamente el cupo. Un contexto reducido y una unidad de trabajo acotada podrían mejorar el rendimiento útil por unidad de consumo. No está demostrado que el contexto fuera la causa exclusiva ni que las sesiones nuevas siempre ahorren consumo.

La documentación oficial indica que el uso depende del modelo, contexto, razonamiento, herramientas, complejidad y velocidad. Una ventana de cinco horas no equivale a cinco horas de ejecución; Work y Codex comparten el cupo incluido, y según el plan también existe un límite semanal. Abrir un hilo nuevo no renueva el cupo. La plataforma puede reutilizar contexto en caché o compactarlo; no asumimos que cada turno relea literalmente todo el historial.

Fuentes consultadas el 29 de noviembre de 2026 (los modelos, planes y condiciones pueden cambiar):

- [Cómo funciona el cupo de Astra en Work y Codex](https://help.openai.com/es-419/articles/20001516-managing-usage-with-gpt-6-astra-in-work-and-codex).
- [Uso de Codex con un plan ChatGPT](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan).
- [Niveles de ChatGPT Pro y factores de consumo](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers).
- [Consulta de consumo y Personal Analytics](https://help.openai.com/en/articles/20001478-reviewing-work-and-codex-usage-and-using-personal-analytics-in-chatgpt-desktop).

## 2. Principio de arquitectura del trabajo

La conversación es un espacio de ejecución temporal, no la fuente de verdad. El estado durable reside en Git: decisiones, especificaciones, issues, código, pruebas, resultados y relevo.

```mermaid
flowchart TD
    A[Arquitectura y especificación] --> G[Git: contratos y tareas]
    G --> I[Sesión de implementación acotada]
    I --> C[Commit, pruebas y relevo]
    C --> R[Auditoría independiente]
    R --> G
```

El modelo de mayor capacidad se reserva inicialmente para arquitectura, problemas complejos y auditorías. Para implementación convencional y documentación se prueba un modelo más económico con esfuerzo apropiado. Esta asignación es una hipótesis de trabajo: se ajustará según calidad, regresiones, coste y tiempo observados, no por prestigio del modelo.

## 3. Protocolo de relevo

Cada línea de desarrollo tiene un documento pequeño de estado actual; los detalles históricos extensos quedan en commits, issues y evidencias enlazadas. Cada incremento terminado registra:

- Rama, PR, commit de referencia y objetivo de la unidad de trabajo.
- Cambios realizados y criterios de aceptación cubiertos.
- Comandos ejecutados, resultado real y entorno.
- Pruebas pendientes, defectos detectados, decisiones y bloqueantes.
- Una siguiente tarea concreta y sus dependencias.

**Cuándo actualizar:** al cerrar un incremento verificable, al encontrar un bloqueo que cambia el siguiente paso y antes de abandonar voluntariamente una sesión. Siempre que sea razonable, incluir el relevo en el mismo commit que el cambio o en un commit inmediatamente posterior. No esperar a agotar el cupo. Ante una interrupción, el nuevo agente debe inspeccionar Git, no asumir que el relevo está al día.

No escribir secretos, datos de informantes, credenciales ni información privada en un repositorio público. No publicar un resultado de pruebas no ejecutadas. No hacer merge ni desplegar automáticamente por el mero hecho de terminar una sesión.

### Prompt de arranque reutilizable

> Lee AGENTS.md, el relevo y únicamente la especificación pertinente. Comprueba el HEAD remoto, la PR y CI. Ejecuta la siguiente tarea acotada; conserva las decisiones aprobadas salvo defecto comprobable. Escribe pruebas, guarda un incremento revisable y actualiza el relevo con resultados reales y el siguiente paso. No amplíes el alcance sin justificarlo. No despliegues ni hagas merge de código sin autorización.

## 4. Experimento de consumo

Comparar unidades de trabajo de dificultad semejante, idealmente sobre ramas o fixtures aislados con el mismo punto de partida. No repetir una mutación sobre producción. Mantener constantes el modelo, esfuerzo, velocidad, entorno y tipo de tarea. Variar primero solo la estrategia de sesión (hilo largo frente a hilo nuevo con relevo); posteriormente comparar configuraciones de esfuerzo y modelos por separado.

Registrar, cuando la interfaz lo permita, cupos de cinco horas y semanal antes y después, tiempo transcurrido, completitud de criterios, pruebas, cambios útiles, reintentos y posibles consumos concurrentes de Work/Codex. No atribuir diferencias a una sola variable cuando se hayan cambiado varias. Las lecturas de porcentaje pueden tener redondeo; repetir con más de una tarea.

| Fecha | Caso | Configuración | Consumo medido | Resultado |
| --- | --- | --- | --- | --- |
| 2026-11-29 | Continuaciones de implementación | Astra, máximo, estándar; sesión extensa | No disponible; límite reportado | Avance parcial; PR y relevo recuperables |
| Pendiente | Tarea comparable en sesión nueva | Misma configuración | Pendiente | Pendiente |

Métrica primaria: criterios de aceptación verificados por unidad de consumo, cuando el consumo sea observable. Métricas secundarias: tiempo, defectos, reintentos y coste editorial. La velocidad de respuesta no sustituye la calidad.

## 5. Registro de aprendizaje

### 2026-11-29 — El relevo permite retomar el trabajo

Caso Vet24: el plan quedó en [#50](https://github.com/Gunz-cop/Vet24-cr/pull/50), la implementación en [#51](https://github.com/Gunz-cop/Vet24-cr/pull/51) y un incremento de inventario en [#53](https://github.com/Gunz-cop/Vet24-cr/pull/53). Al retomar desde otra sesión se verificó la existencia de 112 fichas, se detectó un fallo concreto de CI y se sincronizaron las verificaciones del enrutamiento con un endpoint nuevo. Este resultado demuestra continuidad operativa, no una medición del ahorro de tokens.

## 6. Borrador de artículo para LinkedIn

**Sesiones desechables, conocimiento persistente: una lección desarrollando software con agentes de IA**

Estoy construyendo Vet24, un directorio de veterinarias de Costa Rica. Durante la preparación de un motor de investigación de fichas utilicé GPT-6.2 Astra con el máximo esfuerzo de razonamiento. El modelo elaboró una investigación y un plan de implementación, pero al continuar con el desarrollo alcancé el límite de uso varias veces en pocos minutos.

Mi primera reacción fue esperar a que se renovara el cupo y continuar el mismo hilo. Pero esa experiencia me llevó a cuestionar cómo estaba organizando el trabajo. El contexto acumulado, el razonamiento y las herramientas son factores de consumo. Todavía no he medido cuánto influyó cada uno.

Como arquitecto de software, prefiero resolverlo con un diseño de proceso que no dependa de una conversación infinita.

La idea es sencilla: el agente puede cambiar; el conocimiento no debe perderse.

La arquitectura, los contratos, las decisiones y el estado de implementación viven en Git. Cada sesión recibe una tarea delimitada, realiza un incremento, deja sus pruebas y actualiza un documento de relevo. La siguiente puede continuar a partir de esa evidencia, incluso con otro modelo.

Esto cambia también cómo asigno los recursos. Reservo el razonamiento más profundo para las decisiones difíciles y las auditorías. Para las tareas convencionales experimento con configuraciones menos costosas. No se trata de elegir siempre el modelo más potente, sino de emplearlo donde aporte valor.

Todavía estoy experimentando. No afirmo que abrir una sesión nueva reduzca necesariamente el consumo ni que esa haya sido la única causa de los límites que observé. Mi siguiente paso es comparar tareas equivalentes y medir resultados, no solo tiempos.

La lección preliminar sí es clara: un proyecto bien organizado puede sobrevivir a una sesión interrumpida.

**Sesiones desechables. Conocimiento persistente.**

¿Estás desarrollando con agentes de IA? ¿Cómo estás organizando la continuidad entre sesiones?

---

## Cómo mantener esta bitácora

Añadir entradas fechadas con contexto, observación, hipótesis, evidencia enlazada, resultado y decisión. Separar claramente las experiencias del mantenedor, los resultados reproducidos y las recomendaciones. Actualizar las referencias oficiales al preparar una nueva publicación. El artículo es un borrador editable; revisar mediciones y enlaces antes de difundirlo.
