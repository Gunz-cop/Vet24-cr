# Vet24CR — Referencia visual y funcional de producción

Recorrido del sitio público [Vet24 Costa Rica](https://vet24cr.com/) capturado el 11 de diciembre de 2026 en hora de Costa Rica. Sirve como referencia para el rediseño del directorio experimental. Documenta qué se ve, qué hace la persona y qué cambia en cada estado observado.

## Cómo leer las capturas

- El índice reúne 27 estados con cuatro vistas por estado. Cada fila registra la URL después de la acción, el estado, la acción y la respuesta visible. Las columnas nombran el dispositivo y el tema de cada imagen. Las URL `/` se repiten porque búsqueda, filtros, mapa y recomendación actualizan Inicio sin abrir otra página.
- **Móvil** usa Chromium con emulación táctil y viewport de **393 × 852 px CSS**. Las imágenes WebP miden **786 × 1704 px** para conservar legibilidad. **Escritorio** usa **1440 × 900 px CSS** con imágenes de **1440 × 900 px**. Se capturaron pantallas completas del viewport, incluidos los elementos fijos cuando aparecen. Las imágenes del índice se pueden abrir al tamaño original.
- El origen fue producción. Se usaron contextos de navegador nuevos y geolocalización simulada cerca del centro de San José. El marcador «Tu ubicación» representa ese punto ficticio. La alternativa al permiso de ubicación concedido queda fuera de esta captura.
- Los horarios, conteos y estados corresponden al momento de la visita. La recomendación y la distancia cambian con la ubicación. Se inspeccionaron los enlaces de contacto y navegación en pantalla sin efectuar llamadas, abrir destinos externos ni enviar formularios o reportes.

## Recorrido de la experiencia

### Inicio y cabecera

En la primera pantalla, la cabecera fija muestra la marca, el botón de tema y **Emergencia**. En escritorio también se ven **Inicio**, **Directorio** y **Blog**. En móvil la cabecera pública se concentra en marca, tema y emergencia. El acceso al directorio aparece en el bloque principal y el enlace al blog se encuentra en el pie. El tema se conserva al navegar entre Inicio, fichas y directorios durante la sesión capturada.

El bloque principal combina un título orientado a encontrar atención abierta, un texto breve y dos acciones. En móvil los botones se apilan y en escritorio comparten una fila. Debajo se muestran el conteo de abiertas y el total del catálogo. **Buscar en el directorio** lleva a `/#directorio`, donde el título de la sección da paso al acceso de urgencias, el buscador, los filtros y los resultados. La cabecera sigue visible al desplazarse.

### Emergencia y contacto

Hay tres entradas visibles en Inicio. La cabecera ofrece **Emergencia**, el bloque principal muestra **Es una emergencia** y el directorio incluye **Buscar ayuda ahora**. Para las capturas se pulsó **Emergencia** en la cabecera. Los otros dos accesos se probaron en móvil y llevaron a la misma recomendación con el punto simulado. Con ubicación disponible, la interfaz se desplaza hacia una recomendación insertada dentro del directorio y activa el filtro **Abierto ahora**.

La recomendación muestra el tipo de resultado, el nombre, la zona y dirección, el horario publicado y una descripción. La distancia se identifica como aproximada y en línea recta, con un enlace que explica el cálculo. El ejemplo fue Hospital Veterinario VEHASA (Beasa), a aproximadamente 2,1 km del punto simulado. La descripción de ese resultado indica que las urgencias nocturnas dependen de la disponibilidad de personal.

**Llamar de inmediato** es la acción de mayor énfasis y muestra el número en la tarjeta. Los accesos secundarios abren Waze para iniciar la ruta y Google Maps para ver la ubicación. El enlace de llamada usa el esquema `tel:`. La captura 03 muestra las tres opciones juntas. La captura 11 muestra su equivalente en una ficha, junto con WhatsApp cuando está disponible.

### Buscar, filtrar y entender los resultados

El buscador admite nombre, zona o cantón según el texto de ayuda. Al escribir **Santivet**, la URL permanece en Inicio y el contador baja a una coincidencia. La **×** del campo ofrece borrar el texto. Una consulta de prueba sin coincidencias muestra el contador en cero, un mensaje vacío y **Restablecer filtros**. Al pulsarlo se limpia la búsqueda y vuelve el listado. La interfaz también muestra el aviso **Llama antes de salir** para las alternativas cercanas que pueden estar cerradas.

La fila de filtros rápidos reúne **Abierto ahora**, **Emergencias 24/7**, **Cerca de mí**, las categorías de animales y **Hotel para mascotas**. La ubicación simulada cambia **Cerca de mí** a **Ordenado por cercanía**. La fila es horizontal y se desliza en móvil. La captura 27 muestra los chips de especies al desplazarla hasta **Exóticos**. Por debajo están el contador, el restablecimiento y las filas **Filtrar por provincia** e **Ir a mi zona**.

Al pulsar **Emergencias 24/7** o **Exóticos**, cambia el subconjunto visible y la página desplaza la vista hacia los resultados. Las capturas 08 y 27 vuelven al control para mostrar el estado activo. La captura 26 muestra la vista a la que se desplaza el filtro 24/7. Durante la visita también se comprobó que **Abierto ahora** reduce los resultados.

Las tarjetas se apilan en móvil y se presentan en tres columnas en escritorio. Cada una puede mostrar estado de apertura, distancia aproximada, distintivo de modalidad, nombre, zona, dirección, horario, especies o servicios y una descripción. Las acciones dependen de cada registro. Se observan **Llamar**, **WhatsApp**, **Waze**, **Ver detalles** y **Compartir**. El nombre y **Ver detalles** sirven de entrada a la ficha. La captura 21 muestra el inicio del orden ascendente por cercanía y las capturas 04 a 06 y 24 permiten comparar modalidades.

- **Petopia Hospital Veterinario** muestra **Emergencias 24/7** y **24/7 todos los días**.
- **Hospital Veterinario VEHASA (Beasa)** muestra un horario semanal con una nota de disponibilidad para urgencias nocturnas.
- **PETS+ Gravilias** muestra **Cierra tarde (después de 9 p. m.)** y su horario reportado.
- **Hospital Veterinario Hipermascotas** muestra **Horario por confirmar** y mantiene visibles las vías de contacto del registro.

### Mapa

En móvil, el bloque del mapa empieza colapsado. **Ver en mapa** carga el panel y **Ocultar mapa** lo vuelve a cerrar. En escritorio el panel aparece abierto en el directorio principal y también se puede ocultar. Se ven el conteo de clínicas con ubicación, controles de zoom, marcadores de clínicas y el marcador de ubicación simulada. Pulsar un marcador de clínica abre un panel sobre el mapa con el nombre y accesos al contacto y a su ficha. La captura 09 muestra el mapa desplegado y la 25 muestra una clínica seleccionada.

### Fichas de clínicas

La entrada de la ficha reúne **Volver al Directorio**, distintivos de modalidad, disponibilidad, estado de información, nombre y ubicación. Siguen **Datos rápidos** y **Estado de esta información**. En móvil el contenido ocupa una columna y el contacto aparece como una cuadrícula dentro del recorrido vertical. En escritorio, la ficha presenta contenido principal y un lateral que puede mostrar urgencia, contacto y enlaces relacionados.

La ficha de **Petopia** muestra la modalidad 24/7, el horario publicado y la zona. Más abajo aparecen las acciones de llamada, WhatsApp y navegación, junto a secciones de preguntas, servicios y contacto. La Vete Mall Oxígeno muestra el distintivo de cierre tardío y el horario de lunes a sábado hasta las 9 p. m. en datos rápidos. **Santivet** muestra **Información Parcial**, **Horario por confirmar** y **Consultar horario**. Su bloque de estado distingue el dato reportado, la confirmación oficial y los servicios de emergencia sin confirmar. La revisión de la ficha y la confirmación del dato se presentan por separado.

### Navegación local, blog y pie

Los enlaces provinciales abren un directorio con su nombre, conteo propio, buscador, filtros y accesos a zonas destacadas. **San José** y **Heredia** sirven de referencia. Las páginas de zona **Curridabat** y **Guápiles** muestran métricas de clínicas, opciones 24/7 y fichas revisadas, además del acceso de emergencia y el listado de esa zona.

La portada del **Blog** muestra ruta de navegación, una introducción, accesos a temas y tarjetas de artículos con categoría, título, resumen, fecha y autoría. El escritorio usa varias columnas y el móvil apila las tarjetas. Al final de Inicio se ve un segundo grupo de accesos a zonas antes del pie. El pie agrupa directorio, información del sitio, políticas y blog, junto con el aviso de que horarios y servicios pueden cambiar.

## Funciones que conviene conservar

- Acceso persistente a **Emergencia**, entradas en Inicio y en el directorio, y recomendación con ubicación, horario y contacto directo.
- Estado de apertura, modalidad y grado de confirmación como datos distintos. Mantener visibles los casos 24/7, los de horario prolongado y los que requieren confirmar.
- Búsqueda, filtros rápidos, filtros por tipo de animal y hotel, conteo de coincidencias, limpieza de consulta y recuperación ante cero resultados.
- Geolocalización, distancia aproximada con explicación y orden ascendente por cercanía. Mapa desplegable, marcadores y acceso a las fichas.
- Llamada, WhatsApp cuando figura en el registro, Waze, Google Maps, compartir y acceso a detalles, según la superficie y los datos publicados.
- Navegación entre Inicio, provincias, zonas, fichas y blog, con tema claro y oscuro y una cabecera compacta en móvil.

## Índice visual

Las miniaturas de Inicio y Emergencia muestran el primer estado del recorrido y su resultado en móvil. Las tablas enlazan los originales de los cuatro perfiles.

| Inicio · móvil claro | Emergencia · móvil oscuro |
| --- | --- |
| <img src="./mobile/light/01-inicio-navegacion.webp" width="220" alt="Inicio móvil en claro con cabecera y los botones Es una emergencia y Buscar en el directorio"> | <img src="./mobile/dark/03-emergencia-recomendacion.webp" width="220" alt="Resultado de emergencia móvil en oscuro con distancia, Llamar, Waze y Google Maps"> |


### Inicio y urgencias

| Estado | URL | Acción y respuesta visible | Móvil claro | Móvil oscuro | Escritorio claro | Escritorio oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| 01 · Inicio, primera pantalla | [/](https://vet24cr.com/) | Abrir Inicio y activar el tema claro. Logo, tema y Emergencia en la cabecera. Los enlaces principales de escritorio se ocultan. La cabecera muestra Inicio, Directorio y Blog junto a tema y Emergencia. | [Móvil claro](./mobile/light/01-inicio-navegacion.webp) | [Móvil oscuro](./mobile/dark/01-inicio-navegacion.webp) | [Escritorio claro](./desktop/light/01-inicio-navegacion.webp) | [Escritorio oscuro](./desktop/dark/01-inicio-navegacion.webp) |
| 02 · Entrada al directorio y acceso de emergencia | [/#directorio](https://vet24cr.com/#directorio) | Pulsar Buscar en el directorio. El enlace lleva a la sección con el acceso Buscar ayuda ahora. | [Móvil claro](./mobile/light/02-entrada-directorio.webp) | [Móvil oscuro](./mobile/dark/02-entrada-directorio.webp) | [Escritorio claro](./desktop/light/02-entrada-directorio.webp) | [Escritorio oscuro](./desktop/dark/02-entrada-directorio.webp) |
| 03 · Recomendación de emergencia | [/](https://vet24cr.com/) | Pulsar Emergencia en la cabecera y esperar el desplazamiento automático. Hospital Veterinario VEHASA (Beasa). A ~2.1 km en línea recta. Se comprobaron por inspección los destinos de Llamar, Waze y Google Maps. | [Móvil claro](./mobile/light/03-emergencia-recomendacion.webp) | [Móvil oscuro](./mobile/dark/03-emergencia-recomendacion.webp) | [Escritorio claro](./desktop/light/03-emergencia-recomendacion.webp) | [Escritorio oscuro](./desktop/dark/03-emergencia-recomendacion.webp) |

### Tarjetas, distancia y búsqueda

| Estado | URL | Acción y respuesta visible | Móvil claro | Móvil oscuro | Escritorio claro | Escritorio oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| 21 · Primeros resultados ordenados por cercanía | [/](https://vet24cr.com/) | Desplazarse hasta el comienzo de los resultados. Hospital Veterinario VEHASA (Beasa), A ~2.1 km · Petopia Hospital Veterinario, A ~2.9 km · Hospital Veterinario Hipermascotas, A ~3.8 km. El listado conserva el orden ascendente para la ubicación simulada. | [Móvil claro](./mobile/light/21-listado-por-distancia.webp) | [Móvil oscuro](./mobile/dark/21-listado-por-distancia.webp) | [Escritorio claro](./desktop/light/21-listado-por-distancia.webp) | [Escritorio oscuro](./desktop/dark/21-listado-por-distancia.webp) |
| 04 · Tarjeta con distintivo Emergencias 24/7 | [/](https://vet24cr.com/) | Desplazarse hasta Petopia Hospital Veterinario. La tarjeta reúne estado, distancia, horario, tipo de atención y accesos de contacto. | [Móvil claro](./mobile/light/04-tarjeta-24-7.webp) | [Móvil oscuro](./mobile/dark/04-tarjeta-24-7.webp) | [Escritorio claro](./desktop/light/04-tarjeta-24-7.webp) | [Escritorio oscuro](./desktop/dark/04-tarjeta-24-7.webp) |
| 05 · Tarjeta con atención diurna | [/](https://vet24cr.com/) | Desplazarse hasta Hospital Veterinario VEHASA (Beasa). El horario semanal y la nota de urgencias sujetas a disponibilidad describen la modalidad. | [Móvil claro](./mobile/light/05-tarjeta-diurna.webp) | [Móvil oscuro](./mobile/dark/05-tarjeta-diurna.webp) | [Escritorio claro](./desktop/light/05-tarjeta-diurna.webp) | [Escritorio oscuro](./desktop/dark/05-tarjeta-diurna.webp) |
| 24 · Tarjeta de horario prolongado | [/](https://vet24cr.com/) | Desplazarse hasta PETS+ Gravilias. El distintivo Cierra tarde (después de 9 p. m.) separa esta modalidad de Emergencias 24/7. | [Móvil claro](./mobile/light/24-tarjeta-cierra-tarde.webp) | [Móvil oscuro](./mobile/dark/24-tarjeta-cierra-tarde.webp) | [Escritorio claro](./desktop/light/24-tarjeta-cierra-tarde.webp) | [Escritorio oscuro](./desktop/dark/24-tarjeta-cierra-tarde.webp) |
| 06 · Tarjeta con horario por confirmar | [/](https://vet24cr.com/) | Desplazarse hasta Hospital Veterinario Hipermascotas. La tarjeta comunica la incertidumbre del horario y mantiene los accesos disponibles. | [Móvil claro](./mobile/light/06-tarjeta-horario-por-confirmar.webp) | [Móvil oscuro](./mobile/dark/06-tarjeta-horario-por-confirmar.webp) | [Escritorio claro](./desktop/light/06-tarjeta-horario-por-confirmar.webp) | [Escritorio oscuro](./desktop/dark/06-tarjeta-horario-por-confirmar.webp) |
| 07 · Filtros visibles y ordenación por cercanía | [/](https://vet24cr.com/) | Móvil · Deslizar la fila hasta Ordenado por cercanía. Escritorio · Volver al buscador y comprobar el indicador de ordenación. La ubicación simulada activa Ordenado por cercanía. Los filtros rápidos y la búsqueda forman parte del directorio. | [Móvil claro](./mobile/light/07-filtros-cercania.webp) | [Móvil oscuro](./mobile/dark/07-filtros-cercania.webp) | [Escritorio claro](./desktop/light/07-filtros-cercania.webp) | [Escritorio oscuro](./desktop/dark/07-filtros-cercania.webp) |
| 08 · Filtro Emergencias 24/7 activo | [/](https://vet24cr.com/) | Tras activar Emergencias 24/7, volver a la barra de filtros. El chip queda activo, el contador muestra 21 de 112 y Restablecer filtros queda disponible. | [Móvil claro](./mobile/light/08-filtro-24-7-activo.webp) | [Móvil oscuro](./mobile/dark/08-filtro-24-7-activo.webp) | [Escritorio claro](./desktop/light/08-filtro-24-7-activo.webp) | [Escritorio oscuro](./desktop/dark/08-filtro-24-7-activo.webp) |
| 26 · Listado tras activar Emergencias 24/7 | [/](https://vet24cr.com/) | Pulsar el filtro Emergencias 24/7 y esperar el desplazamiento automático. El sitio lleva la vista hacia el listado filtrado y quedan visibles tarjetas con el distintivo 24/7. | [Móvil claro](./mobile/light/26-filtro-24-7-resultados.webp) | [Móvil oscuro](./mobile/dark/26-filtro-24-7-resultados.webp) | [Escritorio claro](./desktop/light/26-filtro-24-7-resultados.webp) | [Escritorio oscuro](./desktop/dark/26-filtro-24-7-resultados.webp) |
| 27 · Filtro Exóticos activo | [/](https://vet24cr.com/) | Móvil · Desplazar la fila horizontal hasta Exóticos, pulsar y volver a la barra de filtros. Escritorio · Pulsar Exóticos y volver a la barra de filtros. La categoría de animales modifica el conjunto de coincidencias. La fila contiene también las otras categorías y el filtro de hotel. | [Móvil claro](./mobile/light/27-filtro-exoticos.webp) | [Móvil oscuro](./mobile/dark/27-filtro-exoticos.webp) | [Escritorio claro](./desktop/light/27-filtro-exoticos.webp) | [Escritorio oscuro](./desktop/dark/27-filtro-exoticos.webp) |
| 22 · Búsqueda por nombre con un resultado | [/](https://vet24cr.com/) | Móvil · Escribir Santivet en el buscador. Escritorio · Colapsar el mapa y escribir Santivet en el buscador. El contador cambia a un resultado y se ofrece un control para borrar el texto. El resultado lleva a la ficha de Santivet. | [Móvil claro](./mobile/light/22-busqueda-santivet.webp) | [Móvil oscuro](./mobile/dark/22-busqueda-santivet.webp) | [Escritorio claro](./desktop/light/22-busqueda-santivet.webp) | [Escritorio oscuro](./desktop/dark/22-busqueda-santivet.webp) |
| 23 · Búsqueda sin coincidencias | [/](https://vet24cr.com/) | Sustituir el texto por zzzzvet24. Aparece el mensaje de cero coincidencias y un botón para restablecer filtros. | [Móvil claro](./mobile/light/23-busqueda-sin-resultados.webp) | [Móvil oscuro](./mobile/dark/23-busqueda-sin-resultados.webp) | [Escritorio claro](./desktop/light/23-busqueda-sin-resultados.webp) | [Escritorio oscuro](./desktop/dark/23-busqueda-sin-resultados.webp) |

### Mapa

| Estado | URL | Acción y respuesta visible | Móvil claro | Móvil oscuro | Escritorio claro | Escritorio oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| 09 · Mapa desplegado con marcadores | [/](https://vet24cr.com/) | Móvil · Pulsar Ver en mapa y esperar los marcadores y las teselas. Escritorio · Desplazarse al mapa abierto y esperar los marcadores y las teselas. El mapa muestra clínicas, controles de zoom y la ubicación simulada. | [Móvil claro](./mobile/light/09-mapa.webp) | [Móvil oscuro](./mobile/dark/09-mapa.webp) | [Escritorio claro](./desktop/light/09-mapa.webp) | [Escritorio oscuro](./desktop/dark/09-mapa.webp) |
| 25 · Mapa abierto con una clínica seleccionada | [/](https://vet24cr.com/) | Pulsar un marcador de clínica. El panel de la clínica muestra su nombre y ofrece accesos de contacto y a la ficha. | [Móvil claro](./mobile/light/25-mapa-marcador.webp) | [Móvil oscuro](./mobile/dark/25-mapa-marcador.webp) | [Escritorio claro](./desktop/light/25-mapa-marcador.webp) | [Escritorio oscuro](./desktop/dark/25-mapa-marcador.webp) |

### Fichas

| Estado | URL | Acción y respuesta visible | Móvil claro | Móvil oscuro | Escritorio claro | Escritorio oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| 10 · Ficha de Petopia, inicio | [/clinica/petopia-tibas/](https://vet24cr.com/clinica/petopia-tibas/) | Abrir la ficha desde el nombre en la tarjeta. El encabezado y los datos rápidos muestran horario, Emergencias 24/7 y zona. | [Móvil claro](./mobile/light/10-ficha-24-7.webp) | [Móvil oscuro](./mobile/dark/10-ficha-24-7.webp) | [Escritorio claro](./desktop/light/10-ficha-24-7.webp) | [Escritorio oscuro](./desktop/dark/10-ficha-24-7.webp) |
| 11 · Ficha de Petopia, acciones de contacto y ruta | [/clinica/petopia-tibas/](https://vet24cr.com/clinica/petopia-tibas/) | Desplazarse hasta Llamar ahora. Se ven Llamar, Waze y Google Maps. Enlaces observados sin abrir destinos externos. | [Móvil claro](./mobile/light/11-ficha-24-7-contacto.webp) | [Móvil oscuro](./mobile/dark/11-ficha-24-7-contacto.webp) | [Escritorio claro](./desktop/light/11-ficha-24-7-contacto.webp) | [Escritorio oscuro](./desktop/dark/11-ficha-24-7-contacto.webp) |
| 12 · Ficha de La Vete Mall Oxígeno, inicio | [/clinica/la-vete-mall-oxigeno/](https://vet24cr.com/clinica/la-vete-mall-oxigeno/) | Abrir la ficha de La Vete Mall Oxígeno. La ficha indica atención hasta las 9 p. m. entre semana y muestra el horario en datos rápidos. | [Móvil claro](./mobile/light/12-ficha-horario-extendido.webp) | [Móvil oscuro](./mobile/dark/12-ficha-horario-extendido.webp) | [Escritorio claro](./desktop/light/12-ficha-horario-extendido.webp) | [Escritorio oscuro](./desktop/dark/12-ficha-horario-extendido.webp) |
| 13 · Ficha de Santivet, inicio | [/clinica/santivet-san-isidro/](https://vet24cr.com/clinica/santivet-san-isidro/) | Abrir Santivet en San Isidro de El General. Muestra Horario por confirmar e Información Parcial junto a la zona y el horario por consultar. | [Móvil claro](./mobile/light/13-ficha-santivet.webp) | [Móvil oscuro](./mobile/dark/13-ficha-santivet.webp) | [Escritorio claro](./desktop/light/13-ficha-santivet.webp) | [Escritorio oscuro](./desktop/dark/13-ficha-santivet.webp) |
| 14 · Ficha de Santivet, estado de los datos | [/clinica/santivet-san-isidro/](https://vet24cr.com/clinica/santivet-san-isidro/) | Desplazarse hasta Estado de esta información. La ficha distingue el horario reportado de la confirmación oficial y ofrece indicaciones para confirmar antes de ir. | [Móvil claro](./mobile/light/14-ficha-santivet-verificacion.webp) | [Móvil oscuro](./mobile/dark/14-ficha-santivet-verificacion.webp) | [Escritorio claro](./desktop/light/14-ficha-santivet-verificacion.webp) | [Escritorio oscuro](./desktop/dark/14-ficha-santivet-verificacion.webp) |

### Provincias, zonas, blog y pie

| Estado | URL | Acción y respuesta visible | Móvil claro | Móvil oscuro | Escritorio claro | Escritorio oscuro |
| --- | --- | --- | --- | --- | --- | --- |
| 15 · Directorio provincial de San José | [/provincia/san-jose/](https://vet24cr.com/provincia/san-jose/) | Abrir la portada de San José. El directorio provincial publica su propio conteo y reutiliza la búsqueda y los filtros. | [Móvil claro](./mobile/light/15-provincia-san-jose.webp) | [Móvil oscuro](./mobile/dark/15-provincia-san-jose.webp) | [Escritorio claro](./desktop/light/15-provincia-san-jose.webp) | [Escritorio oscuro](./desktop/dark/15-provincia-san-jose.webp) |
| 16 · Directorio provincial de Heredia | [/provincia/heredia/](https://vet24cr.com/provincia/heredia/) | Abrir la portada de Heredia. Segundo ejemplo de directorio provincial con el mismo patrón de encabezado y filtros. | [Móvil claro](./mobile/light/16-provincia-heredia.webp) | [Móvil oscuro](./mobile/dark/16-provincia-heredia.webp) | [Escritorio claro](./desktop/light/16-provincia-heredia.webp) | [Escritorio oscuro](./desktop/dark/16-provincia-heredia.webp) |
| 17 · Directorio de la zona Curridabat | [/zona/curridabat/](https://vet24cr.com/zona/curridabat/) | Abrir el directorio de Curridabat. La portada muestra conteos de clínicas, 24/7 y fichas revisadas. | [Móvil claro](./mobile/light/17-zona-curridabat.webp) | [Móvil oscuro](./mobile/dark/17-zona-curridabat.webp) | [Escritorio claro](./desktop/light/17-zona-curridabat.webp) | [Escritorio oscuro](./desktop/dark/17-zona-curridabat.webp) |
| 18 · Directorio de la zona Guápiles | [/zona/guapiles/](https://vet24cr.com/zona/guapiles/) | Abrir el directorio de Guápiles. Segundo ejemplo de directorio por zona con conteos propios. | [Móvil claro](./mobile/light/18-zona-guapiles.webp) | [Móvil oscuro](./mobile/dark/18-zona-guapiles.webp) | [Escritorio claro](./desktop/light/18-zona-guapiles.webp) | [Escritorio oscuro](./desktop/dark/18-zona-guapiles.webp) |
| 19 · Índice del blog | [/blog/](https://vet24cr.com/blog/) | Abrir Blog. El índice reúne temas y artículos con categoría, resumen, fecha y autoría. | [Móvil claro](./mobile/light/19-blog.webp) | [Móvil oscuro](./mobile/dark/19-blog.webp) | [Escritorio claro](./desktop/light/19-blog.webp) | [Escritorio oscuro](./desktop/dark/19-blog.webp) |
| 20 · Pie de página del directorio | [/](https://vet24cr.com/) | Desplazarse al final de Inicio. El pie enlaza directorio, blog y políticas, y muestra el aviso sobre vigencia de horarios. | [Móvil claro](./mobile/light/20-pie.webp) | [Móvil oscuro](./mobile/dark/20-pie.webp) | [Escritorio claro](./desktop/light/20-pie.webp) | [Escritorio oscuro](./desktop/dark/20-pie.webp) |
