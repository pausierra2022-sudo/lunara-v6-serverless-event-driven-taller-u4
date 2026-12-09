# Taller U4 — cierre técnico de Lunara Event-Driven

## Alcance y estado de evidencia

Esta entrega corresponde al backend Event-Driven probado funcionalmente con Postman. No incluye frontend ni Firebase Hosting. El pipeline de aplicación publica exclusivamente `subirCSV`, `procesarCSV` y `obtenerProductos` en `lunara-iac-desarrollo`. La carpeta heredada `frontend/` queda fuera de la arquitectura y del despliegue.

Se distingue entre **implementado en código/workflow**, **propuesto/documentado** y **requiere comprobación externa**. No se atribuyen disponibilidad, latencia, ejecución de CD, funcionamiento cloud o protección IAM sin evidencia de una operación autorizada.

```mermaid
flowchart LR
  PM[Postman / cliente autorizado] -->|POST text/csv, invocación autenticada| Upload[subirCSV — HTTP privado]
  Upload -->|objeto CSV| GCS[(Cloud Storage dev)]
  GCS -->|finalización — Eventarc| Process[procesarCSV — Gen 2]
  Process -->|CSV validado / lotes de 450| DB[(Firestore productos)]
  PM -->|GET| Query[obtenerProductos — HTTP]
  Query --> DB
```

## 1. Pipeline CI/CD y automatización

### CI implementado

El workflow [app-ci.yml](../../.github/workflows/app-ci.yml) corre en `push` y `pull_request` hacia `main` cuando cambian Functions, manifiestos/lockfiles raíz y de Functions, configuración Firebase/Firestore relevante o cualquiera de los workflows de aplicación. Instala desde lockfiles; valida sintaxis JavaScript y JSON; corre `node:test`; ejecuta `npm audit` de raíz y Functions con umbral `high`.

Seguridad adicional: [CodeQL](../../.github/workflows/codeql.yml), [Dependency Review](../../.github/workflows/dependency-review.yml) y [Dependabot](../../.github/dependabot.yml). En esta revisión local: **11 pruebas aprobadas, 0 fallidas**. Actionlint `1.7.12` pasó ambos workflows; valida sintaxis/estructura, no ejecuta el pipeline.

### CD implementado en archivos, aún no ejecutado

El workflow [app-cd-dev.yml](../../.github/workflows/app-cd-dev.yml) es manual (`workflow_dispatch`) en `main`, asociado a environment `dev`, con `contents: read`, `actions: read` (para consultar el run CI) e `id-token: write`. Antes de WIF exige variables no vacías, valida que el proyecto sea `lunara-iac-desarrollo` y consulta que el run indicado de `app-ci.yml` esté completado, exitoso, en `main` y tenga el mismo SHA que el commit despachado. Usa WIF mediante variables GitHub; no admite clave JSON ni `FIREBASE_TOKEN`.

El workflow actualiza secuencialmente solo `subirCSV`, `procesarCSV` y `obtenerProductos`. Captura y exige que cada función esté estable y con 100% del tráfico en una revisión antes de tocarla; despliega la candidata, comprueba `Ready`, conserva la estable al 100%, y usa un tag temporal para probes de HTTP sin cambiar el porcentaje de tráfico. Solo después de aceptar la candidata conmuta a ella al 100%, verifica la asignación y continúa. No ejecuta un deploy global Firebase; no publica Hosting, Firestore Rules o índices; tampoco incluye `health` ni `importarCSV`. El smoke de `subirCSV` comprueba denegación anónima con un POST vacío, el de `procesarCSV` comprueba estado ACTIVE y configuración Eventarc sin generar evento y el de `obtenerProductos` ejecuta diez GET con 200/array y p95 de probes ≤1.5 s. Un fallo inicia restauración de tráfico de todas las funciones cuyo cambio había comenzado, verificando la revisión guardada; no revierte efectos de datos/trigger. No está probado en GCP.

**Estado externo pendiente:** `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SERVICE_ACCOUNT` y `GCP_PROJECT_ID` deben configurarse como variables del environment `dev`; no se inventan aquí los datos del proveedor ni deployer. El YAML solo declara el environment: sus reglas de rama/aprobación deben configurarse y comprobarse en GitHub. No se ha ejecutado CD ni validado la existencia de WIF, IAM, functions o triggers reales.

## 2. Estrategia de despliegue

| Estrategia | Encaje | Estado y decisión |
|---|---|---|
| Rolling Update | Sustitución secuencial de la versión activa por una nueva, con disponibilidad de las instancias/revisiones anteriores durante preparación y rollback. | **Única estrategia seleccionada.** El workflow local prepara una revisión Gen 2 sin tráfico porcentual (tag directo), la valida cuando el contrato lo permite y realiza corte completo 100%; no es reemplazo gradual de instancias. El mecanismo es compatible con un rollout secuencial de revisiones, pero queda sin validación cloud y el corte puede causar interrupción. |

**Aceptación para una futura release dev:** CI exitoso del SHA exacto; aprobación del environment conforme a la política; cada candidata está `Ready`; la revisión estable conserva 100% durante su validación; los probes no escriben datos; tras el corte, la nueva revisión queda con 100% y estado no reconciling antes del siguiente deploy. Diez GET seriales de `obtenerProductos` devuelven 200/array y p95 ≤1.5 s; POST vacío anónimo a `subirCSV` obtiene 401/403; `procesarCSV` está ACTIVE y mantiene filtros Eventarc esperados. Esto último no prueba que la candidata procese eventos: requiere fixture autorizada, logs con `eventId` y verificación del resultado en Firestore.

**Rollback de revisión preparado, no ejecutado:** si falla deploy o smoke, el workflow reasigna tráfico a las revisiones capturadas de todas las funciones cuyo despliegue se inició, incluyendo fallos intermedios; espera hasta 60 segundos por función y verifica revisión/100%. Solo continúa si la distribución previa es inequívocamente 100% en una única revisión. La cancelación manual no ejecuta el paso `if: failure()` de rollback y puede detener al runner mientras la operación cloud continúa: aplicar el procedimiento manual documentado en [rolling-update.md](./rolling-update.md#cancelación-manual-y-recuperación). El rollback no revierte datos ni cambios del trigger; cambios incompatibles del esquema CSV requieren plan separado.

## 3. Escalabilidad y alta disponibilidad

### Capacidades presentes en el código

- `maxInstances: 10` es un límite configurado globalmente; no constituye una prueba de capacidad ni una garantía de disponibilidad.
- CSV limitado a 5 MiB y 5000 filas; cabeceras/campos validados; IDs positivos y deterministas.
- Persistencia por lotes de 450 con `set` sobre IDs estables, que soporta reintentos idempotentes para los mismos productos. No es una transacción atómica del archivo completo.
- `procesarCSV` habilita `retry: true` para fallos que se propagan; archivos inválidos o fuera de límites se registran y se reconocen sin reintento.
- `obtenerProductos` carga y devuelve la colección completa. No hay paginación.

### Límites / trabajo futuro

Región declarada: `us-central1`; no se ha verificado redundancia multirregional, failover, recuperación de eventos, dead-letter/quarantine, cuotas, concurrencia/configuración de instancias mínimas ni carga máxima. Las ubicaciones y replicación de Firestore/Storage deben confirmarse contra el estado real administrado por Terraform. Para escalar catálogo: paginación por cursores con cambio coordinado del contrato API; para CSV mayores: procesamiento incremental/streaming y política de archivo/reintentos. Antes de variar instancias o regiones, medir latencia, tasa, errores y coste en dev.

## 4. Observabilidad, SLI y SLO

### Señales presentes

El código emite logs con `logger` para recepción/proceso CSV, errores, `eventId`, bucket, nombre y generación del objeto; la función HTTP `health` existe en código pero no está dentro del selector CD actual. Los logs son verificables como implementación local, pero no se leyeron logs de GCP ni se configuró dashboard/alerta.

### SLI/SLO iniciales propuestos (no medidos ni activos)

| SLI | Definición | Objetivo inicial propuesto | Medición/alerta necesaria |
|---|---|---|---|
| Disponibilidad API | solicitudes válidas no-5xx / total de solicitudes válidas | ≥ 99.5% mensual en dev | Uptime check/Cloud Monitoring; alertar por caída sostenida. |
| Latencia de consulta | p95 de `obtenerProductos` | ≤ 1.5 s | Métrica HTTP de Cloud Functions/Run, dashboard y alerta sostenida. |
| Errores HTTP | 5xx / solicitudes HTTP | < 1% en ventana móvil de 5 min | Métrica de servicio o basada en logs; alertar en varias ventanas consecutivas. |
| Procesamiento de eventos | CSV válidos completados / CSV válidos recibidos | ≥ 99% diario | Métrica correlacionada por `eventId`; alertar en errores repetidos y eventos sin terminación. |

Son metas académicas iniciales sujetas a revisión con datos; no son mediciones ni SLA. Un administrador debe crear/revisar dashboard, uptime checks y políticas de alerta en el proyecto correcto. No se crea ningún recurso cloud en esta entrega.

## 5. DevSecOps, seguridad e IAM

- `npm audit` está en CI para los dos lockfiles, con bloqueo en alta severidad; Dependency Review cubre PR; CodeQL analiza JavaScript; Dependabot revisa npm y Actions semanalmente.
- La última auditoría local registrada para esta copia pasó el umbral `high`, reportó 8 vulnerabilidades moderadas en dependencias de Functions y 0 en raíz. No se ejecutó `npm audit fix`; evaluar actualización compatible con tests.
- Las Actions de CI/CD están fijadas a SHA completos verificados; las versiones/refs se documentan en [CI-CD-BACKEND.md](../CI-CD-BACKEND.md). La validación `actionlint` no verifica permisos o ejecución real.
- La autenticación prevista de CD es OIDC/WIF con identidad deployer separada de runtime. El administrador debe verificar trust condition limitada a repositorio/ref/environment; `roles/iam.workloadIdentityUser` para el principal federado; permisos de despliegue Cloud Functions v2; `iam.serviceAccounts.actAs` acotado a runtime/build/trigger; permisos Eventarc del trigger; permisos de Storage service agent/Pub/Sub y lectura `cloudfunctions.functions.get` para los smoke tests. Confirmar roles/grants efectivos y APIs requeridas según el método real; no se afirma que estén concedidos. No usar Owner/Editor, service-account keys ni credenciales Terraform como identidad de aplicación.
- Environment `dev` debe tener las reglas de protección en GitHub configuradas aparte del YAML. Variables WIF/proyecto/cuenta no están rellenadas en este repositorio.
- `subirCSV` tiene `invoker: "private"` en el source y el smoke confirma denegación anónima; el acceso efectivo cloud aún requiere comprobar IAM. El CORS alojado fue retirado y se conserva solo localhost para pruebas de navegador. Postman no depende de CORS.
- `importarCSV` sigue exportada y modifica Firestore; está fuera del CD y su invocación efectiva debe inventariarse/protegerse en GCP. `obtenerProductos` no declara `invoker: private`; comprobar que la política real sea la deseada antes del smoke anónimo.
- `.gitignore` es una precaución local, no prevención suficiente de exposición; secret scanning y push protection deben verificarse en configuración GitHub.

No se cambió Terraform/IAM, no se leyeron políticas cloud, no se crearon secretos y no se desplegó.

## 6. Retroalimentación y mejoras arquitectónicas

Decisiones incorporadas por el alcance del taller: backend-only y Postman como cliente de pruebas; exclusión de Hosting/frontend de CD; WIF en lugar de claves; CD manual y limitado por funciones; no mezclar el repo de aplicación con IaC. Cambios técnicos verificables presentes en la copia: validación de esquema/tamaño/filas, upserts deterministas, batches acotados y tests `node:test` (9 aprobados según la ejecución registrada). El contrato de consulta permanece como arreglo completo para no realizar una migración incompatible.

Mejoras futuras priorizadas: autenticar/restringir `importarCSV` o retirarlo tras verificar inventario; validar acceso real a `obtenerProductos`; conservar sólo orígenes CORS necesarios; definir fixture aislado para probar trigger; añadir paginación versionada; y crear métricas/alertas después de acordar SLI/SLO y coste.

## 7. Reflexión final y evolución

La decisión prioriza una release manual, trazable por SHA y con superficie de despliegue reducida. El compromiso es que no hay promoción automática ni evidencia operativa mientras falten la identidad WIF, protecciones y permisos cloud. La idempotencia limita duplicados lógicos al reintentar los mismos IDs; los límites de tamaño/filas hacen predecible el uso de memoria, a costa de rechazar archivos grandes. Una sola región y un catálogo sin paginar son restricciones explícitas, no disponibilidad alta demostrada.

La evolución responsable es: validar WIF/IAM/environment; ejecutar Rolling Update solo en dev con aprobación; confirmar métricas y rollback; ejecutar evento con fixture e IDs reservados y observarlo durante una ventana acordada; después evaluar paginación y procesamiento incremental. No promover a producción sin plan de rollback y prueba revisada.

## Matriz consolidada de los siete puntos

| Punto | Implementado/evidencia local | Estado real | Evidencia/acción pendiente |
|---|---|---|---|
| 1. CI/CD y automatización | CI, CD manual de tres funciones, gate CI mismo SHA, WIF por variables, actionlint 1.7.12 declarado satisfactorio. | Workflows implementados/validados; CD no ejecutado; WIF y environment no confirmados. | Capturar CI exitoso y luego CD de dev cuando el administrador configure variables/protecciones/IAM. |
| 2. Estrategia de despliegue | Rolling Update secuencial, aceptación y recuperación a revisiones estables. | Workflow preparado/validado estáticamente; no hay ejecución real ni rollback probado. | Evidencia de release, smoke y rollback verificado en dev después de autorización. |
| 3. Escalabilidad y alta disponibilidad | `maxInstances:10`, límites CSV, batch 450, upsert determinista, retry. | Controles de código; sin load test, failover ni replicación comprobados. | Capturar volumen, latencia, errores, cuotas y topología real. |
| 4. Observabilidad | Logs estructurados/correlacionables y SLI/SLO sugeridos. | Código de logging presente; SLO no medidos, alertas/dashboard no creados. | Crear configuración aprobada y capturar serie temporal real. |
| 5. DevSecOps | npm audit, CodeQL, Dependency Review, Dependabot, WIF previsto, no claves. | Checks versionados; findings moderados; IAM, secret scanning/push protection externos pendientes. | Capturas de Security/Dependabot y validación de permisos/identidad sin exponer secretos. |
| 6. Retroalimentación/mejora | Alcance backend/Postman, tests/validaciones CSV y lotes; CORS sin origen hosted ajeno. | Incorporado localmente; paginación y política de acceso final quedan para evolución. | Evidencia Postman y validación de cliente/accesos. |
| 7. Reflexión/evolución | Decisiones, compromisos, riesgos y secuencia futura documentados. | Documentado; no equivale a pruebas cloud. | Usar métricas y resultado del despliegue dev para actualizar retrospectiva. |

## Evidencias académicas a capturar manualmente

1. GitHub Actions: CI con commit/SHA visible; resultado de actionlint 1.7.12; workflow CD manual seleccionado y sus checks, sin mostrar variables sensibles.
2. Settings → Environments: reglas reales de `dev`, ramas permitidas y aprobación configurada; mostrar sólo nombres/valores no secretos necesarios, ocultando IDs sensibles según política.
3. Configuración WIF: proveedor/condición limitada al repositorio/ref y binding de impersonación, con claves/tokens ocultos; IAM del deployer/runtime/trigger y service agents según confirmación del administrador.
4. GCP: proyecto dev, funciones/URI/región/configuración, invoker privado de `subirCSV`, trigger Eventarc y bucket; no usar recursos de producción.
5. Postman: status/respuesta de `obtenerProductos`; prueba autenticada autorizada de `subirCSV` sólo con fixture; no mostrar tokens.
6. Prueba de evento en dev: fixture CSV con IDs reservados, objeto, logs con eventId/generation y documentos Firestore resultantes; documentar limpieza aprobada.
7. Cloud Monitoring: uptime check, dashboard/policies y datos de la ventana acordada; registrar SLI medidos, no sólo configuración.
8. Security/Dependabot: auditoría/Dependency Review, CodeQL y PR de actualización revisado.
9. Release/rollback: SHA desplegado, aceptación observada y rollback si se prueba de forma autorizada; no afirmar antes de ejecutar.
