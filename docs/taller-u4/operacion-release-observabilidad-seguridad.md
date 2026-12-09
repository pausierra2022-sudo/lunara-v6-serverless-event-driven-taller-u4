# Operación de release, observabilidad y seguridad (dev)

> **Actualización de estrategia (2026-12-08):** para el procedimiento vigente de Rolling Update, corte de tráfico, límites del deploy Firebase CLI y recuperación tras cancelación, consulte [rolling-update.md](./rolling-update.md). Esa guía supersede las descripciones anteriores de release de este documento. El workflow conserva la revisión estable al 100% durante la validación cuando la plataforma lo confirma; el corte final es al 100%, no un reemplazo gradual de instancias.

Este documento prepara procedimientos para el proyecto `lunara-iac-desarrollo`. No acredita que se hayan ejecutado en Google Cloud. No usarlo para producción.

## Release: actualización de revisión con rollback

### Decisión de estrategia

Use la guía vigente [Rolling Update](./rolling-update.md) para la secuencia realmente codificada: valida la estabilidad, despliega secuencialmente, verifica la revisión candidata y usa tag solo en endpoints HTTP; la revisión estable debe conservar 100% durante esos probes. La promoción es un corte completo explícito al 100% y no un reemplazo gradual de instancias. Para `procesarCSV` la prueba es de control plane, no de procesamiento end-to-end. El workflow no configura Canary ni un entorno Blue-Green separado. No se ha ejecutado en Google Cloud.

### Prerrequisitos administrativos

- Confirmar identidad WIF de aplicación, deployer, permisos y protección efectiva del environment `dev`.
- Confirmar que los servicios Cloud Run asociados conservan los nombres de las Functions y que el deployer puede consultar sus revisiones y actualizar su tráfico. No conceder permisos hasta revisar el conjunto mínimo con el administrador.
- Trabajar solo en `lunara-iac-desarrollo`, con autorización expresa de despliegue. No ejecutar los comandos de esta sección durante la revisión local.

### Procedimiento ejecutable, una función por vez

En una terminal autenticada y apuntando al proyecto dev, guardar la revisión estable antes de actualizar cada función HTTP/event-driven:

```bash
PROJECT=lunara-iac-desarrollo
REGION=us-central1
FUNCTION=obtenerProductos # una de las tres funciones autorizadas
SERVICE="$(gcloud run services describe "$FUNCTION" --region "$REGION" --project "$PROJECT" --format=json)"
test "$(jq -r '.reconciling' <<< "$SERVICE")" = "false" || { echo "Servicio reconciliando; detener" >&2; exit 1; }
OLD_REVISION="$(jq -r '[.trafficStatuses[] | select(.percent == 100) | .revision | split("/") | last] | if length == 1 then .[0] else empty end' <<< "$SERVICE")"
test -n "$OLD_REVISION" || { echo "No hay exactamente una revisión estable al 100% para $FUNCTION" >&2; exit 1; }
printf 'Rollback disponible: %s=%s\n' "$FUNCTION" "$OLD_REVISION"
```

Ejecutar el workflow manual existente después de confirmar CI verde para el SHA exacto. El workflow despliega secuencialmente solo `subirCSV`, `procesarCSV` y `obtenerProductos`; no ejecuta Hosting, reglas ni índices de Firestore. Mantiene la revisión estable al 100% mientras valida la candidata donde el control plane lo permite, y realiza un corte explícito al 100% tras los probes. Ante fallo del job, restaura las revisiones guardadas de las funciones cuyo despliegue se inició. La configuración está en YAML, no se ha ejecutado ni validado en GCP.

Una vez terminado el deploy, identificar la revisión y tráfico activo:

```bash
gcloud run services describe "$FUNCTION" --region "$REGION" --project "$PROJECT" \
  --format='yaml(latestReadyRevision,latestCreatedRevision,trafficStatuses,reconciling)'
```

Para `obtenerProductos`, el workflow ejecuta diez GET seriales: requiere diez HTTP 200, respuesta JSON array y p95 de esos diez probes ≤1.5 s. La muestra es una compuerta de release pequeña, **no** una estimación estadística confiable del SLO ni medición de ventana de 15 minutos. Para `subirCSV`, el smoke anónimo envía POST vacío y exige 401/403, sin cargar archivo ni escribir; confirma el límite de acceso, **no** disponibilidad para un invocador autorizado. Para `procesarCSV`, se verifica Function ACTIVE, nueva revisión y filtros del trigger Storage finalized/bucket esperado; no se envía evento ni se prueba el procesamiento E2E. Una prueba funcional queda pendiente hasta que se autorice subir fixture no productiva y comprobar el `eventId` en logs y resultado de Firestore.

Si falla la aceptación, reencaminar la función a la revisión estable capturada antes del deploy:

```bash
gcloud run services update-traffic "$FUNCTION" --region "$REGION" --project "$PROJECT" \
  --to-revisions "${OLD_REVISION}=100"
gcloud run services describe "$FUNCTION" --region "$REGION" --project "$PROJECT" \
  --format='yaml(trafficStatuses,reconciling)'
```

Confirmar en `trafficStatuses` que la revisión estable recibe 100% antes de cerrar el incidente. Registrar SHA desplegado, nombres de revisión, hora, resultado de aceptación y rollback. **No se ejecutó este procedimiento** y la disponibilidad de los permisos requeridos debe confirmarse administrativamente.

### Criterios objetivos de aceptación y rollback

| Señal | Aceptación | Acción si no cumple |
|---|---|---|
| Revisión | Candidata `Ready`; estable conserva 100% durante probes; después de aceptación, candidata única al 100% y `reconciling=false` | Detener y restaurar la revisión estable guardada |
| `obtenerProductos` | 10 GET; 10/10 HTTP 200 con JSON array; p95 de probes ≤1.5 s | Rollback inmediato; la muestra no equivale a SLO mensual |
| `subirCSV` | POST anónimo vacío devuelve 401 o 403; no se envía archivo | Rollback y revisar invocación; no publicar acceso |
| Servicio HTTP | 5xx ≤1% en ventana de 5 min con ≥20 solicitudes; sin errores de smoke | Rollback si se supera; con bajo volumen, señal insuficiente, no “SLO cumplido” |
| `procesarCSV` | Revisión nueva `Ready`, estable al 100% durante verificación; tras promoción candidata al 100%, Function ACTIVE y Eventarc con evento/bucket esperados | Si falla el control-plane, rollback. La aceptación E2E queda pendiente de evento fixture autorizado y evidencia de Firestore |

### Disponibilidad e impacto

La preparación de la candidata ocurre con tráfico normal en la revisión estable; el corte al 100% se realiza después de las validaciones que se pueden ejecutar sin escritura. No es reemplazo gradual de instancias ni garantiza cero interrupción en el corte. Hay una ventana de versiones mezcladas entre el primer y tercer paso. Los contratos y datos deben mantenerse compatibles entre revisiones. Una falla después de la promoción puede implicar que la versión nueva ya haya atendido tráfico o procesado eventos. El rollback restaura **tráfico de servicio/revisión**; no deshace escrituras ya realizadas en Firestore, objetos ya recibidos en Storage, cambios de trigger o cualquier efecto externo. El rollback puede fallar por permisos, API o revisión no disponible; tampoco se garantiza al cancelar manualmente. Seguir el procedimiento de recuperación manual de [rolling-update.md](./rolling-update.md#cancelación-manual-y-recuperación).

## Observabilidad: consultas y procedimiento

Los logs estructurados de la función de evento ya incluyen `eventId`, bucket, objeto y generación. Ahora el código añade `duracionMs` al resultado/error del procesamiento. Esto crea contexto consultable; **no crea dashboards, alert policies ni demuestra disponibilidad de logs en el proyecto**.

En Logs Explorer de `lunara-iac-desarrollo`, ajustar el periodo y el resource type que realmente aparece en los logs. Cloud Functions puede aparecer como `cloud_function`; la ejecución en Cloud Run Gen 2 puede aparecer como `cloud_run_revision`.

Errores de Functions:

```text
resource.type="cloud_function"
resource.labels.function_name=("subirCSV" OR "procesarCSV" OR "obtenerProductos")
severity>=ERROR
```

Alternativa para logs de contenedor/revisión:

```text
resource.type="cloud_run_revision"
resource.labels.service_name=("subirCSV" OR "procesarCSV" OR "obtenerProductos")
severity>=ERROR
```

Correlacionar el evento (reemplazar el ID real):

```text
resource.type="cloud_function"
resource.labels.function_name="procesarCSV"
jsonPayload.eventId="EVENT_ID"
```

Si el log está bajo `cloud_run_revision`, usar ese resource type y `resource.labels.service_name="procesarCSV"`. Para errores HTTP/request logs:

```text
resource.type="cloud_run_revision"
resource.labels.service_name=("subirCSV" OR "obtenerProductos")
log_id("run.googleapis.com/requests")
httpRequest.status>=500
```

En Metrics Explorer, seleccionar y agrupar por función/revisión, comprobando primero disponibilidad de las series en el proyecto:

- `cloudfunctions.googleapis.com/function/execution_count`: ejecuciones y estado.
- `cloudfunctions.googleapis.com/function/execution_times`: distribución de duración de invocaciones de Functions.
- `run.googleapis.com/request_count` y `run.googleapis.com/request_latencies`: solicitudes HTTP y distribución de latencia por revisión Cloud Run.
- p95/p99: usar percentiles de la distribución de latencias y filtrar por `service_name`/revisión; no extrapolar p95/p99 de promedios.
- Procesamiento Eventarc: consultar `jsonPayload.duracionMs` en logs de éxito/error; todavía no hay métrica agregada de negocio para duración extremo a extremo.

### Métricas / umbrales de release y alertas (solo smoke local en YAML; alertas no configuradas)

- **Disponibilidad del probe HTTP** = respuestas de contrato esperado / 10 probes. `obtenerProductos` exige 100% (10/10); no es SLI de disponibilidad real porque la muestra es pequeña y GET anónimo.
- **Errores HTTP** = respuestas 5xx / probes. Para pasar `obtenerProductos` se exige 0/10 5xx y cualquier status distinto de 200 detiene la release. Para `subirCSV`, 401/403 es resultado esperado del smoke de privacidad, no error de aplicación ni medida de disponibilidad autenticada.
- **Latencia** = `curl time_total` por GET de `obtenerProductos`; el workflow calcula p95 de las diez muestras y detiene si supera 1.5 s. La invocación anónima a `subirCSV` imprime su latencia de borde, pero no mide ejecución interna.
- **Estado de revisión** = `latestCreatedRevision` distinta de la estable y condición `Ready` exitosa; durante los probes la estable conserva 100%, y tras promoción la candidata es única al 100% con `reconciling=false`. Rollback = tráfico de la revisión previa comprobado en 100% después de la operación.
- **`procesarCSV`** = estado ACTIVE + configuración Eventarc esperada. No se calcula disponibilidad, tasa de eventos fallidos ni latencia end-to-end en este workflow porque no genera evento ni tiene ventana/volumen de eventos de prueba.

Alertas propuestas, aún no creadas:

1. **Errores HTTP**: tasa 5xx >1% durante 5 minutos y mínimo de 20 solicitudes; notificación al responsable de dev.
2. **Latencia API**: p95 >1.5 s durante 10 minutos con volumen suficiente.
3. **Errores de ejecución**: incremento de ejecuciones fallidas durante 5 minutos; filtrar revisiones y funciones para separar una release defectuosa.
4. **Procesamiento Eventarc**: error en `procesarCSV` o `duracionMs` superior a 30 s en al menos tres eventos dentro de 10 minutos; validar el umbral con datos antes de convertirlo en SLO.
5. **Disponibilidad**: SLI inicial propuesto ≥99.5% mensual. No afirmar cumplimiento sin ventana de medición y denominador suficiente.

El administrador debe comprobar métricas disponibles, agregación, ausencia de exclusiones de logs, canal de notificación, permisos y coste antes de crear dashboard/alertas. Esta guía solo prepara filtros, consultas y criterios; no crea recursos de Monitoring.

## Hallazgos de seguridad de endpoints

| Endpoint | Evidencia de código | Riesgo / decisión requerida |
|---|---|---|
| `subirCSV` | Declarado con `invoker: "private"`; acepta POST `text/csv`, límite de 5 MiB y escribe en Storage | El código expresa invocación privada; verificar IAM real y que el endpoint sin autenticación responda 401/403. No hacer público. |
| `obtenerProductos` | Consulta y devuelve todos los documentos de `productos`; CD hace GET anónimo como smoke test | Puede exponer el catálogo completo y crecer sin paginación. Confirmar que su acceso público es intencional y que el conjunto no contiene datos sensibles. No cambiar política ni contrato sin aprobación. |
| `importarCSV` | HTTP POST lee dataset local y escribe Firestore mediante Admin SDK; no declara `invoker: "private"` en su export | Riesgo de escritura no autorizada si su invocación efectiva es pública. No está en el CD aprobado. Confirmar IAM real antes de restringir/remover, pues cambia contrato de acceso y podría afectar consumidores. |

Las reglas de Firestore que deniegan acceso directo desde clientes no restringen una Function que usa Admin SDK. La revisión de código no permite inferir la política IAM efectiva de funciones desplegadas.

## Auditoría de dependencias

Reporte consultado en esta fase con `npm audit --json`, sin cambiar manifiestos ni lockfiles:

- Raíz: 0 vulnerabilidades (3 dependencias de producción reportadas por npm).
- Functions: 8 moderadas, 0 altas y 0 críticas en el snapshot del registro consultado. Directa afectada: `firebase-admin` (instalada `13.10.0`, en rango reportado); transitivas: `@google-cloud/firestore`, `@google-cloud/storage`, `google-gax`, `gaxios`, `retry-request`, `teeny-request` y `uuid`.
- La solución sugerida para el grupo principal es `firebase-admin@14.6.0`, marcada como actualización major. El `npm audit fix --dry-run` conserva las 8 moderadas y no propuso una corrección segura sin cambio major. No se actualizó dependencia: falta validar compatibilidad de Admin SDK, pruebas de integración con Firestore/Storage/Eventarc y una revisión de breaking changes.
- [vulnerabilidades-detalle.txt](../../functions/vulnerabilidades-detalle.txt) es un inventario anterior/no fechado y registra severidades altas/críticas ya no reportadas en la auditoría actual; no debe tratarse como estado vigente. No borrar el archivo ni sobrescribir evidencia histórica. Reconciliar sus advisories individualmente antes de declararlos corregidos.

Comandos de consulta (solo lectura de dependencias):

```bash
npm audit --json
npm audit --prefix functions --json
npm audit fix --prefix functions --dry-run --json
```

La corrección de vulnerabilidades moderadas queda pendiente hasta validar upgrade major con pruebas compatibles. CI usa umbral `high`, por lo que estas moderadas no fallan el pipeline actual.

## Referencias técnicas

- [Cloud Run: gradual rollouts, traffic migration y rollback](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)
- [Cloud Run functions: comparación, revisiones y soporte de traffic splitting](https://docs.cloud.google.com/run/docs/functions/comparison)
- [gcloud run services update-traffic](https://docs.cloud.google.com/sdk/gcloud/reference/run/services/update-traffic)
- [Métricas de Cloud Run functions](https://docs.cloud.google.com/monitoring/api/metrics_gcp_c)
- [Consultas de Cloud Logging](https://docs.cloud.google.com/logging/docs/view/query-library)
