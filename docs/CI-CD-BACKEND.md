# CI/CD del backend Lunara Event-Driven

Este procedimiento cubre exclusivamente las Cloud Functions `subirCSV`, `procesarCSV` y `obtenerProductos` en el proyecto de desarrollo `lunara-iac-desarrollo`. No despliega Firebase Hosting, frontend, reglas/índices de Firestore, `health` ni `importarCSV`.

Los workflows de CI/CD fueron validados formalmente con `actionlint 1.7.12` sin errores. Esto verifica sintaxis/estructura y reglas estáticas del workflow; no representa una ejecución en GitHub, autenticación WIF ni despliegue.

## CI

`.github/workflows/app-ci.yml` se ejecuta en `push` y `pull_request` hacia `main` cuando cambian Functions, sus manifiestos y lockfiles, la configuración Firebase/Firestore relevante o cualquiera de los workflows CI/CD de la aplicación. Instala dependencias desde lockfiles, valida sintaxis/configuración, ejecuta pruebas Node y audita dependencias con severidad alta como umbral.

## Requisitos externos para CD

El workflow `.github/workflows/app-cd-dev.yml` solo admite `workflow_dispatch` desde `main`. Su YAML asocia el job al environment de GitHub llamado `dev`; **la declaración no crea ni garantiza reglas de protección**. Un administrador debe configurar y comprobar las reglas reales en Settings → Environments → `dev` (por ejemplo, limitar la rama a `main` y requerir aprobación, de acuerdo con la política). No habilitar ejecuciones manuales hasta validar esas protecciones. El job falla antes de autenticarse o desplegar si falta alguna variable, si el proyecto no coincide exactamente con `lunara-iac-desarrollo` o si la ejecución CI indicada no fue exitosa para el mismo commit.

Configurar estas **variables**, no secretos, en Settings → Environments → `dev`:

| Variable | Valor requerido |
| --- | --- |
| `GCP_PROJECT_ID` | `lunara-iac-desarrollo` |
| `GCP_WIF_PROVIDER` | Nombre completo del proveedor WIF creado/verificado por el administrador de Google Cloud. No está configurado en este repositorio. |
| `GCP_DEPLOYER_SERVICE_ACCOUNT` | Correo de una cuenta deployer separada, configurada/verificada por el administrador. No está configurado en este repositorio. |

### WIF e IAM: comprobaciones pendientes del administrador GCP

No se ha verificado la existencia, confianza ni los bindings IAM efectivos de WIF en Google Cloud. Antes de configurar las variables y habilitar el environment, el administrador debe confirmar lo siguiente:

| Principal/recurso | Permisos o configuración a verificar | Alcance/nota |
| --- | --- | --- |
| Proveedor WIF y cuenta deployer | Que la condición limite `repository_owner`, `repository`, `ref` y, si aplica, environment al repositorio/flujo autorizado; que el principal federado pueda impersonificar solo la cuenta deployer. | Confirmar project number, pool/provider, mapeo y condición de atributos, audiencia/binding y `roles/iam.workloadIdentityUser`. No se afirma que existan. |
| Cuenta deployer | Permisos para crear/actualizar únicamente las funciones seleccionadas y la configuración de trigger Eventarc; `iam.serviceAccounts.actAs` solo sobre cuentas runtime, build y trigger realmente usadas. | Google documenta `roles/cloudfunctions.developer` (o permisos equivalentes) para el despliegue por Cloud Functions v2 API y `roles/iam.serviceAccountUser` sobre las cuentas asociadas. El administrador debe confirmar si Firebase CLI y el proyecto requieren permisos adicionales de Eventarc, Service Usage o build. Restringir por recurso cuando sea posible. |
| Cuenta de servicio del trigger Eventarc | `roles/eventarc.eventReceiver` para recibir eventos y `roles/run.invoker` en el destino si la función destino requiere invocación autenticada. | Confirmar qué cuenta usa el trigger y los bindings efectivos; no asumir que coincide con la cuenta runtime. |
| Agente de servicio de Cloud Storage | Permiso de publicación Pub/Sub requerido para eventos directos de Cloud Storage. | Eventarc documenta `roles/pubsub.publisher` para el agente de servicio de Storage en este escenario. Confirmar principal real y binding. |
| Agentes de servicio de Google Cloud | Roles de servicio de Cloud Functions/Eventarc y permisos de build/Artifact Registry/Cloud Build según las cuentas efectivamente usadas. | Verificar que estén asignados a los agentes de servicio correctos, no al principal GitHub. No otorgar roles `serviceAgent` al deployer. |
| Consulta de URLs post-deploy | Permiso equivalente a `cloudfunctions.functions.get` para que `gcloud functions describe` resuelva las URI. | Verificar que el rol o rol personalizado del deployer lo incluya. El GET anónimo de `obtenerProductos` también requiere que su política de invocación permita dicho acceso; si debe ser privada, el administrador debe definir una identidad autorizada para ese smoke test. |

Los roles anteriores son referencias para validación administrativa, **no una afirmación de que existan ni una instrucción para concederlos indiscriminadamente**. Confirmar el conjunto mínimo efectivo y preferir permisos personalizados acotados cuando sean operables. No usar la cuenta runtime como deployer ni conceder Owner/Editor; no usar claves JSON ni `FIREBASE_TOKEN`. Referencias oficiales: [permisos de Cloud Run functions con Eventarc](https://docs.cloud.google.com/eventarc/standard/docs/functions/roles-permissions), [roles de Cloud Functions](https://docs.cloud.google.com/functions/docs/reference/iam/roles), [permisos IAM de Firebase](https://firebase.google.com/docs/projects/iam/permissions) y [WIF para pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).

## Ejecución manual

La estrategia Rolling Update, la semántica de revisiones/tag/tráfico, sus criterios de aceptación y la recuperación manual tras cancelación están detalladas en [rolling-update.md](./taller-u4/rolling-update.md).

1. Esperar un CI exitoso en `main` para el commit a desplegar.
2. Copiar el ID numérico de esa ejecución desde GitHub Actions.
3. En Actions → **Deploy Lunara Event-Driven Functions (dev)** → Run workflow, seleccionar `main` e ingresar `ci_run_id`.
4. El CD consulta la ejecución y exige workflow `.github/workflows/app-ci.yml`, estado completado exitosamente, rama `main` y SHA igual al commit despachado.
5. Revisar el despliegue y smoke tests. La concurrencia del workflow serializa los despliegues.

Firebase CLI recibe selectores individuales y el workflow despliega secuencialmente solo `subirCSV`, `procesarCSV` y `obtenerProductos`. Antes de cada actualización exige una única revisión estable al 100%; luego verifica que la candidata esté `Ready` mientras la estable sigue al 100%. Para HTTP, usa un tag temporal sin porcentaje de tráfico para los smoke tests; tras aceptación hace una conmutación explícita al 100% de la candidata y verifica revisión/tráfico antes de continuar. Para `procesarCSV` comprueba estado ACTIVE y filtros Eventarc (tipo finalized y bucket configurado), sin generar un evento de prueba. El workflow no gestiona el bucket ni Firestore, recursos administrados por Terraform. No invoca deploy general de Firebase, Hosting ni publicación de Rules/índices. Consulte [rolling-update.md](./taller-u4/rolling-update.md) para límites y semántica.

Los smoke tests miden diez GET anónimos seriales a `obtenerProductos` (10/10 HTTP 200, array JSON y p95 de probes ≤1.5 s) y envían un POST anónimo vacío a `subirCSV`, que debe responder 401/403; este último no contiene CSV y no escribe datos. La validación Eventarc es de configuración y estado, no de entrega/procesamiento real. `obtenerProductos` es anónima: confirmar que concuerda con la política de acceso deseada. `subirCSV` conserva `invoker: "private"`; el workflow no asigna invocación pública ni usa `--allow-unauthenticated`.

Ante un fallo del job, el workflow intenta restaurar solo las funciones cuyo despliegue se había iniciado y verifica hasta 60 segundos que cada una tenga 100% en la revisión guardada. Si una restauración o verificación falla, el job queda fallido y requiere intervención administrativa. Una cancelación manual puede omitir ese paso; seguir la recuperación manual documentada en [rolling-update.md](./taller-u4/rolling-update.md#cancelación-manual-y-recuperación). El rollback solo revierte tráfico, no escrituras Firestore/Storage ni cambios de trigger. No se afirma cero interrupción: la promoción es un corte completo al 100% por revisión y pueden coexistir temporalmente versiones diferentes entre funciones. No se configuran porcentajes Canary ni un entorno Blue-Green separado.

## Prueba controlada del evento

El workflow no sube automáticamente un archivo de prueba: hacerlo produciría un objeto en Cloud Storage y escrituras en Firestore. Para una verificación end-to-end académica, acordar un CSV pequeño con IDs reservados, cargarlo solo en el bucket de desarrollo, revisar logs de `procesarCSV` y documentos resultantes, y definir antes una limpieza segura. No usar datos/recursos de producción. Este paso manual no queda probado por los smoke tests HTTP.

## Fijación de GitHub Actions

Las referencias `uses` de los dos workflows están fijadas a SHAs completos verificados en los repositorios oficiales. Los comentarios conservan la versión legible:

| Acción | Release oficial verificado | SHA fijado |
| --- | --- | --- |
| `actions/checkout` | `v7.0.1` | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | `v7.1.0` | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `google-github-actions/auth` | `v3.0.0` | `7c6bc770dae815cd3e89ee6cdf493a5fab2cc093` |
| `google-github-actions/setup-gcloud` | `v3.0.1` | `aa5489c8933f4cc7a4f7d45035b3b1440c9c10db` |

Los releases y `action.yml` de los commits [checkout](https://github.com/actions/checkout/releases/tag/v7.0.1), [setup-node](https://github.com/actions/setup-node/releases/tag/v7.1.0), [auth](https://github.com/google-github-actions/auth/releases/tag/v3.0.0) y [setup-gcloud](https://github.com/google-github-actions/setup-gcloud/releases/tag/v3.0.1) fueron comprobados en sus repositorios oficiales. Las cuatro referencias usan runtime Node 24. GitHub retiró Node 20 de runners el 23 de septiembre de 2026; por eso se fijaron estas releases actuales compatibles, no las versiones Node 20 previas ([aviso oficial](https://github.blog/changelog/2026-09-23-node-20-is-no-longer-available-in-github-actions/)). Revisar y actualizar deliberadamente los SHAs cuando se actualicen las versiones.

## Límites

- La existencia y condición real de confianza WIF, los permisos IAM efectivos y las protecciones del environment requieren validación externa por el administrador.
- No se incluye prueba autenticada positiva de `subirCSV`; requiere una identidad de invocación autorizada y un fixture con efectos de datos.
- No hay despliegue de producción ni publicación de Hosting.
- Firebase CLI se fija en `15.38.1`; revisar deliberadamente cualquier actualización.
