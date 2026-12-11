# F4 · Limitaciones funcionales conocidas

**Registrado:** 2026-12-10, por decisión del dueño al cerrar H42.1.
**Candidato:** `b8145053b6f761fe7df5fc9571952f23f71b9d7a` (`fix/h42-1-f4-correctivo`). Este documento no lo modifica.
**Estado:** H42.1 completado como implementación correctiva, **pendiente de aceptación independiente**. La coordinación del proyecto gestiona H42.2.
**H-11 abierta. `authorization: not_granted`.**

Son límites de alcance aceptados para planificar. No son hallazgos de H42.2 ni autorizan correcciones.

| Nº | Limitación | Efecto | Dónde se resolvería |
| --- | --- | --- | --- |
| **L1** | Cobertura parcial de contactos y ubicación | La ficha experimental no puede completarse solo con F4 | Adaptador; el cantón exige ampliar F4 |
| **L2** | Sin horarios, disponibilidad ni servicios | Esos apartados siguen con los datos de LAB-05.0 | Ampliación futura de F4 |
| **L3** | El contrato de presentación no tiene enlaces web ni sociales | Lo único que F4 puede proponer no se puede mostrar | Contrato de LAB-05.0 |
| **L4** | Capacidad limitada del expediente | No cabe el catálogo completo; un expediente lleno deja de proponer | Diseño previo a producción |
| **L5** | Prueba E2E de cercanía: **pendiente de diagnóstico funcional** | Puede indicar un orden incorrecto en el sitio y hacer fallar la CI | Sitio principal, tarea propia |

## L1 · Contactos y ubicación

- **Contactos:** F4 guarda teléfonos y WhatsApp como candidatos privados. El contrato solo prevé «Línea de atención» y «Correo»: WhatsApp no tiene canal y F4 no aporta correos.
- **Ubicación:** F4 guarda provincia, dirección, zona y ubicación. El contrato exige cantón, que F4 no tiene como campo propio.

El adaptador no debe inventar el cantón ni deducirlo de la dirección o la zona.

## L2 · Horarios, disponibilidad y servicios

El motor compara horarios, pero no entran en el expediente. Disponibilidad y servicios no tienen ninguna cobertura. La ausencia se muestra como `unknown` o con los datos ficticios de LAB-05.0, **nunca como `not-offered`**, que exige una negativa expresa con fuente.

## L3 · Enlaces web y sociales

Web, Facebook e Instagram son los únicos campos que F4 puede llevar a una propuesta. `Branch`, en `src/laboratorio/fichas/model.ts` (`4047c8f`), no tiene dónde mostrarlos. Hay que **incorporarlos al contrato** antes de que el adaptador pueda enseñar el resultado principal de F4. El cambio corresponde a LAB-05.0 y se acuerda con quien lo mantiene; aquí no se modifica el PR #67.

## L4 · Capacidad

| Límite | Valor | Al alcanzarlo |
| --- | --- | --- |
| Expedientes por almacén | 64 | No se abre otro: `dossier_limit` |
| Entradas ordinarias por expediente | 256 | No se admiten más: `entry_limit` al anexar, u omitidos y contados al registrar una ejecución |
| Reserva para hallazgos y rechazos | 64 | Expediente saturado |
| Tamaño del expediente | 1 MiB, menos 128 bytes reservados | Los candidatos que no caben se omiten; si no cabe un hallazgo, expediente saturado |

Un expediente saturado no deja salir ninguna propuesta: falla cerrado. El catálogo ronda las 112 sedes, así que no cabe en un almacén. Las seis organizaciones de LAB-05.0 ocupan siete expedientes y no se acercan al límite.

## L5 · Prueba E2E de cercanía

`tests/e2e/tier1-features.spec.ts:53` comprueba que las clínicas se ordenan por distancia. En las dos CI de la rama H42.1 ([48693722769](https://github.com/Gunz-cop/Vet24-cr/actions/runs/48693722769) y [48695146586](https://github.com/Gunz-cop/Vet24-cr/actions/runs/48695146586)) falló al primer intento y pasó al reintentar. Los valores son idénticos en ambas: una tarjeta a 78,7 km aparecía antes que otra a 3,7 km.

**Estado: pendiente de diagnóstico funcional.** No se clasifica como intermitencia inocua: pasar al reintentar no demuestra que el orden sea correcto. Puede ser una lectura prematura de la prueba o un defecto real de ordenación. H42.1 no cambia `src/` ni las pruebas E2E, y tampoco investigó la causa.

## Decisiones aceptadas

1. **Importación selectiva** de F4, según la [propuesta LAB-05 §3](propuesta-lab-05.md#3-cómo-incorporar-f4).
2. **Adaptador futuro** entre F4 y el contrato de presentación experimental, según §4.1.

Aceptar la vía no autoriza a ejecutarla. F4 no se integra hasta contar con el dictamen de H42.2 y una autorización expresa de LAB-05.1.

Los límites de seguridad y continuidad se mantienen aparte, en el [informe H42.1 §4](../auditorias/h42/informe-h42-1.md#4-límites-que-permanecen).
