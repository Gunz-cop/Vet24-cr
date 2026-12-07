# H39 · Evidencias de validación

[Informe](../../h39-auditoria-independiente-f4.md) · [Reproducción](../reproduccion.md)

| Evidencia | Resultado |
| --- | --- |
| [Sondas originales S01–S08](sondas.log) y [S09](registro-concurrente.log) | 8/8 y 1/1 con Node 24.22.3 y Git 2.56.1. Los contraejemplos reproducidos se detallan en la matriz de hallazgos. |
| [Sondas del paquete publicado](sondas-publicacion.log) | 9/9 al repetir juntas las sondas originales en el checkout de publicación. |
| [Suite dirigida](suite-dirigida.log) y [paridad D1](paridad-d1.log) | 73/73 y 100/100. D1 ejecutada localmente en Miniflare. |
| [H34, fronteras, escritor legacy y Worker](frontera-legacy.log) | 50/50 en la batería de fuentes y 5/5 del Worker compilado. |
| [Controles de frontera y build](fronteras-build.log) | Cuatro controles aprobados, con extracto de comandos y resultados. |
| [CI #224](ci224-regresiones.log) y [#225](ci225-regresiones.log) | Reproducción local de las dos regresiones. 0/2 en el primer SHA y 2/2 en el candidato. |
| [Resultado focalizado de mutación](mutacion-muestra.jsonl) y [resumen](mutacion-muestra.log) | Diez mutantes H38 muertos y cuatro equivalencias reproducidas bajo el arnés H38. |
| [Repetición de históricos y D15](replay-historico.log) | Seis históricos confirmados y D15 muerto con una sonda adicional de respuesta incierta. |
| [Corte H35](h35-historico.log) | 15/15 sondas originales sobre 3408fe2. |

Se abreviaron rutas absolutas del entorno local dentro de algunos logs. Los resultados y las aserciones se conservan. El extracto del build omite el inventario de páginas ajeno a los controles de frontera.

[CI oficial #224](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47904472957) · [CI oficial #225](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47915496598)
