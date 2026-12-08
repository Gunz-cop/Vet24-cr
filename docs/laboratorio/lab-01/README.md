# LAB-01 · Diseño y preparación del laboratorio Vet24CR

| Campo | Estado |
| --- | --- |
| Repositorio | `Gunz-cop/Vet24-cr` |
| Base verificada | `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4`, punta remota de `main` consultada el 7 de diciembre de 2026 |
| Réplica y D1 local | Verificadas |
| Diseño remoto | Pendiente de aprobación |
| `authorization` | `not_granted` |
| H-11 | Abierta |

La réplica se preparó en una extracción temporal del commit indicado. El parche adjunto se aplica sobre esa base exacta. La rama de integración `laboratorio` queda reservada en el diseño. No figuraba en el remoto durante la consulta. El modelo de Camino al Mil se tomó de la arquitectura indicada en el encargo. No se pudo contrastar su implementación.

## Inventario de Vet24CR

| Recurso | Evidencia y estado |
| --- | --- |
| Entrada pública | El registro de seguridad documenta `vet24cr.com` como dominio personalizado del Worker `vet24-cr` y `www` como CNAME con proxy y redirección al raíz. |
| Aplicación | Astro 7 con adaptador Cloudflare, páginas prerenderizadas y rutas dinámicas. `src/worker.ts` despacha consultas de estado, negociación HTML/Markdown, APIs y panel. La compilación genera una configuración de Wrangler efectiva bajo `dist/server/`. |
| D1 productiva | Binding `DB` → `vet24_db`. El registro de predespliegue del 6 de diciembre observó `clinic_overrides`, `reports` y `search_analytics`, con tablas administrativas ausentes. El commit contiene `migrations/0001_admin_panel.sql`, `0002_proposal_runner.sql` y el esquema histórico `scripts/schema.sql`. |
| KV y assets | `SESSION` usa un KV configurado en Wrangler. `ASSETS` sirve el contenido compilado. El adaptador puede inyectar bindings, por lo que CI debe inspeccionar la configuración efectiva. |
| Correo y cron | La configuración versionada declara el binding `EMAIL` y un cron por minuto. `scheduled` invoca el runner de propuestas. No se comprobó el estado activo de esos recursos en esta ejecución. |
| Variables y secretos | Wrangler versiona `ADMIN_ORIGIN`, `ADMIN_ENABLED`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y `ADMIN_SUBJECTS`. El registro describe `REPORT_IP_SALT` y `TURNSTILE_SECRET_KEY`. El runner admite `GITHUB_*`. El build general puede usar `LINKZIP_API_KEY`. Se inspeccionaron nombres y referencias de código. |
| Access | El registro documenta una aplicación de Access para rutas administrativas de producción, con el panel apagado en el último inventario documentado. La réplica requiere una aplicación y audiencia propias para todo el host. |
| Catálogo e integraciones | Las fichas públicas están versionadas. Hay caché de Linkzip, Turnstile en reportes, scripts de Ezoic e indexación. La réplica elimina la caché, desactiva Ezoic y el widget, deshabilita el botón de reportes y compila con `build:no-shorten`. |
| CI y publicación | `.github/workflows/ci.yml` verifica PR y pushes a `main` y `stack/astro-7` con permisos de lectura. El auto-despliegue de Workers Builds en `main`, los alias productivos, el plan y las cuotas de la cuenta siguen sin confirmar. |
| Host del laboratorio | La consulta DNS local no devolvió registros del host. Falta comprobar disponibilidad, registros de proxy, rutas, políticas e integración de builds en el panel antes de asignarlo. |

Fuentes del inventario. [Código de la revisión exacta](https://github.com/Gunz-cop/Vet24-cr/tree/c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4) · [Registro de seguridad](https://github.com/Gunz-cop/Vet24-cr/blob/c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4/docs/seguridad-aplicada.md) · [Dictamen de predespliegue](https://github.com/Gunz-cop/Vet24-cr/blob/c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4/docs/admin/auditorias/dictamen-predespliegue.md)

## Réplica local

El [parche](replica-local.patch) reemplaza Wrangler únicamente en la copia del laboratorio. Declara el Worker `vet24-cr-laboratorio`, D1 `vet24_db_laboratorio`, KV de sesiones y assets con identificadores ficticios locales. El Worker atiende por loopback, aplica `X-Robots-Tag: noindex, nofollow, noarchive` y `Cache-Control: private, no-store`, y muestra «Laboratorio Vet24CR · entorno experimental» en el layout público de Astro. El `robots.txt` bloquea el rastreo y el build omite sitemap. El panel, reportes, analítica retirada y cron HTTP quedan bloqueados. El Worker solo conserva la ruta de lectura de estado y las superficies públicas. Astro conserva sus rutas internas de prerender para compilar. El artefacto de ejecución local las rechazó.

Ejecutar desde una copia descartable y limpia del SHA indicado. La réplica usa el build de Workers, ya que `astro dev` por sí solo no sirve como prueba de sus controles.

```powershell
git apply --check "$rutaEntrega/replica-local.patch"
git apply "$rutaEntrega/replica-local.patch"
npm ci
npm run build:no-shorten
npx --no-install wrangler d1 migrations apply vet24_db_laboratorio --local --persist-to .wrangler-laboratorio
npx --no-install wrangler d1 execute vet24_db_laboratorio --local --persist-to .wrangler-laboratorio --file lab/seed.sql
npx --no-install wrangler dev --ip 127.0.0.1 --port 8796 --persist-to .wrangler-laboratorio
```

Prueba de lectura. `GET http://127.0.0.1:8796/api/status-override?slug=lab-clinica-sintetica` debe devolver 200, revisión 1 y el texto «SIMULACIÓN · cierre de prueba».

| Prueba realizada | Resultado |
| --- | --- |
| `git apply --check` sobre una extracción limpia | Aceptó el parche |
| Build Astro y configuración generada | Compiló con `ASSETS`, `SESSION` y `DB` local, sin correo, cron, previews ni `workers.dev` configurados |
| D1 | Aplicó `0001` y `0002` en almacenamiento local y sirvió la fila sintética por HTTP |
| Inicio, ficha, provincia, zona y blog | 200, con aviso experimental y cabecera de no indexación |
| Catálogo JSON, robots y favicon | 200, con `X-Robots-Tag`. Robots declara `Disallow: /` |
| Sitemap, panel, ruta de cron y URL inexistente | 404, con `X-Robots-Tag` |
| POST de reportes y POST de prerender durante la ejecución | Reportes 405. Rutas internas de prerender 403 |
| Archivos servidos por el cliente | La búsqueda de URLs de Linkzip, el widget de Turnstile y el script de Ezoic quedó sin coincidencias |

Wrangler usó metadatos locales de respaldo para `Request.cf` tras un error de certificado al obtener sus metadatos de prueba. Las comprobaciones HTTP y D1 terminaron con el emulador local. Quedan pendientes pruebas de navegador de filtros y móvil, además de toda la validación remota.

## Aislamiento remoto propuesto

**Cuenta Cloudflare exclusiva para el laboratorio.** Es la frontera que impide que el Worker o un operador de migraciones vincule la D1 de producción, incluso si se modifica un identificador por error. Cloudflare permite restringir un token a un Worker existente, pero editar un Worker basta para desplegar con bindings a recursos de la misma cuenta sin permisos D1 directos. Un token así en la cuenta productiva no cumple por sí solo el requisito de aislamiento. [Permisos de Workers y bindings](https://developers.cloudflare.com/workers/authorization/workers/)

| Componente | Configuración remota por aprobar |
| --- | --- |
| Worker y dominio | `vet24-cr-laboratorio` y dominio personalizado `laboratorio.vet24cr.com`. Evaluar la delegación de ese subdominio como zona separada en la cuenta del laboratorio. El dominio personalizado requiere una zona compatible en la cuenta del Worker. La modalidad de zona hija de Cloudflare depende de elegibilidad Enterprise y exige una delegación puntual desde la zona padre. Si no es viable, mantener el laboratorio local hasta aprobar un dominio alternativo aislado o un ingreso entre cuentas verificado. |
| Persistencia | `DB` → `vet24_db_laboratorio` y `SESSION` → KV `vet24_session_laboratorio`. IDs reales solo tras aprovisionar y cotejar con la cuenta. `ASSETS` usa el artefacto de ese mismo build. |
| Variables y sesión | Origen y audiencia Access propios, `ADMIN_ENABLED=false`, cookies de aplicación host-only con nombre dedicado cuando se usen, `Secure`, `HttpOnly` y `SameSite`. Usar el IdP existente con MFA si está disponible, por medio de una configuración autorizada exclusivamente para la aplicación del laboratorio. |
| Efectos externos | Cero cron y handlers de ejecución programada, correo, publicación, acortamiento, scraping, analítica publicitaria o trabajos de indexación. D1 solo con fixtures sintéticos. Si se prueba un reporte más adelante, usar una interfaz simulada con bandeja local a D1 y casos de prueba con identidades sintéticas. |
| Secretos de operación | El Worker no recibe tokens de despliegue ni secretos productivos. CI usa un token de cuenta del laboratorio, rol Editor para el Worker existente, sin acceso a la zona padre, D1, DNS ni Access. Operador de migraciones separado con acceso D1 en la cuenta exclusiva. Aprovisionamiento y DNS se realizan con credenciales administrativas fuera de CI tras la aprobación. |

[Dominios personalizados de Workers](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Configuración de subdominios](https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-subdomain/) · [Delegación DNS](https://developers.cloudflare.com/dns/manage-dns-records/how-to/subdomains-outside-cloudflare/)

### Access e indexación

Crear primero una aplicación autoalojada de Access para el hostname completo, sin restringirla a un prefijo. Política Allow por grupo de laboratorio y MFA en el IdP, sesión inicial de 8 horas y denegación por defecto. Sin política Bypass. Si hace falta un smoke automático, añadir Service Auth con token independiente, vencimiento corto y alcance exclusivo a esa aplicación. El worker remoto sustituye el guard de loopback por host exacto y verificación de firma, emisor, audiencia y vigencia del JWT de Access antes de servir rutas o assets. Mantener `run_worker_first = true`, `workers_dev = false` y `preview_urls = false`. Probar también que la navegación directa a assets, APIs, errores y variantes de ruta exige autenticación. [Access para aplicaciones autoalojadas](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

Conservar `robots.txt`, meta robots y cabecera global, junto con sitemap ausente y caché privada. La protección efectiva para tráfico anónimo es Access. El bloqueo en robots es complementario y no garantiza por sí solo que una URL quede fuera de un índice. Antes de abrir el acceso, revisar metadatos, OpenAPI, formato Markdown y enlaces de discovery para evitar identificadores que presenten el laboratorio como producción. Los enlaces de referencia del contenido público se preservan según la ficha.

### Migraciones

1. Usar `migrations/` como historial del laboratorio. Inicializar D1 vacía con `0001` y `0002`; reservar `scripts/schema.sql` para su contexto histórico. Si una prueba futura requiere `search_analytics`, crear una migración explícita y revisar su utilidad primero.
2. Aplicar cada lote a una D1 local nueva y a otra que simule la versión previa del laboratorio. Verificar `d1_migrations`, tablas, consultas y segunda ejecución sin pendientes. Mantener semilla idempotente como paso independiente. El ID ficticio y la ruta de estado local deben mantenerse fuera de la configuración remota.
3. Tras aprobación, listar migraciones remotas con configuración explícita del laboratorio y comprobar cuenta, nombre, UUID y estado previo. Tomar bookmark de Time Travel o snapshot si aplica y qué cambios quedarán fuera de la restauración. Aplicar `wrangler d1 migrations apply vet24_db_laboratorio --config <config-lab-remota> --remote` con credencial exclusiva y ejecución serializada. Verificar el ledger y la lectura con datos sintéticos antes de desplegar.
4. Usar migraciones aditivas y compatibles con la versión anterior del Worker. Ante fallo, detener el lote, revisar qué migraciones quedaron aplicadas y preferir corrección hacia adelante. Para restaurar, cerrar primero el acceso al lab y coordinar el rollback de código con el bookmark de D1.

[Referencia de migraciones D1](https://developers.cloudflare.com/d1/reference/migrations/) · [Comandos D1 de Wrangler](https://developers.cloudflare.com/d1/wrangler-commands/)

## CI y despliegue

1. **Antes de habilitar GitHub.** Aprobar el diseño, confirmar el modelo de cuenta y dominio, revisar los triggers de Workers Builds, fijar base y abrir `laboratorio` desde un commit aprobado de `main`. Adaptar el CI heredado en esa rama antes de su primer push. Sin fusiones hacia `main` ni hacia ramas de F4. Llevar cambios futuros a la rama del lab mediante PR revisado.
2. **CI sin secretos.** En PR a `laboratorio` y pushes de esa rama, usar `contents: read`, Node 24 y dependencias bloqueadas. Compilar con `build:no-shorten`, generar tipos de laboratorio, ejecutar unitarias compatibles, migración local, smoke HTTP y Playwright de catálogo, filtros y móvil. Inspeccionar el config de entrada y el generado bajo `dist/server/` con lista permitida de bindings, variables, cuenta y nombres. Fallar si el bundle o el config habilita cron, correo, APIs externas operativas, alias públicos o recursos productivos. Separar los checks que dependen intencionadamente de contratos de producción.
3. **Aprovisionamiento aprobado.** Crear cuenta o confirmar una dedicada, D1 y KV exclusivos. Configurar Access con política cerrada y preparar la delegación de DNS aprobada. Reemplazar los IDs ficticios en el config remoto, implementar la validación JWT y verificarlo con el mismo build que se usará en CI. Crear el Worker y conectar solo el hostname del lab mediante operación administrativa. Habilitar el hostname cuando estén listos los controles de borde y de aplicación.
4. **Publicación del laboratorio.** Workflow manual desde `refs/heads/laboratorio`, entorno GitHub protegido `laboratorio`, revisión por un responsable, artefacto ligado al SHA y concurrencia de uno. Inyectar secretos solo en el job protegido. Ejecutar migración remota por separado cuando corresponda. Publicar la versión del Worker sin cambios de rutas mediante token Editor específico. Probar acceso anónimo, identidad admitida y no admitida, D1 sintética, cabeceras y navegación. Registrar SHA, versión del Worker, migraciones y resultado.
5. **Reversión.** Si una prueba posterior falla, bloquear Access para el grupo del laboratorio y restaurar la última versión funcional del Worker. Si hay incompatibilidad de esquema, recuperar solo la D1 del lab siguiendo el bookmark documentado. Conservar los recursos aislados para el siguiente intento.

## Coste operativo estimado

| Escenario | Estimación mensual |
| --- | --- |
| Solo local, fase actual | USD 0 en recursos remotos |
| Piloto remoto con Workers Free y Access Free | USD 0 de consumo estimado para hasta 10 participantes, 20 000 invocaciones al mes, hasta 2 000 en un día, 100 000 filas leídas y 20 000 escritas al mes, y hasta 100 escrituras KV en un día. Verificar picos diarios durante el piloto. Ejemplo de límites diarios Free: Workers 100 000 solicitudes, D1 5 millones de filas leídas y 100 000 escritas, KV 100 000 lecturas y 1 000 escrituras. |
| Workers Paid en cuenta dedicada | Desde USD 5 al mes antes de excedentes. D1 y KV del piloto caben en los tramos incluidos con los supuestos anteriores. |
| Access de pago | Tarifa pública desde USD 7 por usuario al mes según modalidad. Verificar el contrato aplicable. El piloto presupone Access Free. |
| Dominio y CI | La cifra de USD 0–5 cubre consumo base de plataforma. La delegación Cloudflare entre cuentas puede requerir Enterprise y cotización, que queda fuera de ese rango. Confirmar elegibilidad y coste del hostname. Verificar minutos y retención de artefactos de GitHub Actions según plan y ejecutor. |

[Workers](https://developers.cloudflare.com/workers/platform/pricing/) · [D1](https://developers.cloudflare.com/d1/platform/pricing/) · [KV](https://developers.cloudflare.com/kv/platform/pricing/) · [Access](https://www.cloudflare.com/sase/products/access/)

## Criterios de aceptación remota

- [ ] Aprobación explícita registrada antes del primer cambio remoto y decisión sobre la ruta de DNS entre cuentas.
- [ ] Cuenta, Worker, dominio, D1, KV, audiencia Access y secretos del laboratorio comprobados contra un inventario de IDs aprobados. El principal de CI carece de capacidad para publicar en producción y el operador D1 carece de permisos sobre la cuenta productiva.
- [ ] Access niega tráfico anónimo, usuarios fuera del grupo, JWT vencidos o de audiencia ajena, y está activo para HTML, assets, API y rutas sin barra. No existe acceso alternativo por preview o `workers.dev`.
- [ ] Inicio, búsqueda y filtros, ficha, provincia, zona, blog, JSON y lectura sintética comprobados en móvil y escritorio según aplique. El aviso persiste durante la navegación HTML.
- [ ] Cabecera de no indexación en HTML, recursos estáticos, redirecciones del Worker, APIs y errores. Meta robots en HTML, robots restrictivo y sitemap ausente. Sin altas en herramientas de indexación.
- [ ] Config efectiva con cero bindings productivos, correo, cron, Linkzip, scraping o credenciales de publicación editorial. Una inspección del tráfico del navegador y del Worker confirma que los recorridos de prueba no invocan esos servicios.
- [ ] Migración ensayada en D1 local nueva y actualizada. Ledger remoto, fixture y reversión verificados dentro del laboratorio. Versiones, pruebas y costes del piloto registrados.

