# Rolling Update de Cloud Functions Gen 2 (dev)

Este documento es la definición operativa vigente de punto 2 para `lunara-iac-desarrollo`. La única estrategia es Rolling Update; no se configura Canary ni Blue-Green. No se ha desplegado ni probado en Google Cloud.

## Semántica y alcance

Cloud Functions Gen 2 se ejecuta sobre servicios Cloud Run con revisiones inmutables y permite asignar tráfico a revisiones. La acción `firebase deploy --only functions:NAME` crea/actualiza una revisión mediante la API Cloud Functions v2. Firebase CLI 15.38.1 no expone en este flujo una opción `--no-traffic` y su actualización de Function v2 no incluye explícitamente `allTrafficOnLatestRevision`. Por tanto, **no se presupone** que el CLI mantenga la distribución existente: el workflow captura/pinea la estable y verifica inmediatamente el estado observado; si la estable dejó de ser la única revisión con 100%, se considera fallo y se inicia rollback.

La revisión nueva se valida antes del corte completo. Un tag de revisión ofrece una URL de candidata sin asignarle porcentaje del tráfico normal; mientras se realizan los smoke tests la estable debe seguir con 100%. Tras aceptación, `gcloud run services update-traffic --to-revisions CANDIDATE=100` realiza una conmutación al 100%, no una transferencia porcentual progresiva ni reemplazo gradual de instancias. Es una estrategia de Rolling Update **secuencial a nivel de funciones/revisiones**, con preparación/validación antes del corte y rollback disponible. No garantiza cero interrupción durante el corte.

El source de Firebase CLI usado como referencia está fijado a [v15.38.1: mapeo de Function v2](https://github.com/firebase/firebase-tools/blob/v15.38.1/src/gcp/cloudfunctionsv2.ts) y [actualización de Function v2](https://github.com/firebase/firebase-tools/blob/v15.38.1/src/deploy/functions/release/fabricator.ts). Cloud Run documenta [revisiones y asignación de tráfico](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration) y la [respuesta del servicio v2](https://docs.cloud.google.com/run/docs/reference/rest/v2/projects.locations.services), con campos raíz `latestReadyRevision`, `latestCreatedRevision`, `trafficStatuses`, `reconciling` y estado de tráfico `revision`/`percent`/`tag`.

## Secuencia y aceptación

El workflow procesa una función por vez y en este orden: `subirCSV`, `procesarCSV`, `obtenerProductos`.

1. Lee el servicio Cloud Run y se detiene sin cambios si está reconciliando o no hay una sola revisión que reciba 100%. Guarda esa revisión estable.
2. Inmediatamente antes del deploy, vuelve a exigir que la revisión guardada permanezca como única destinataria del 100%, y la fija explícitamente con `--to-revisions STABLE=100`.
3. Despliega solo la función actual mediante Firebase CLI. Ningún comando despliega Hosting, Rules/índices, `health` o `importarCSV`.
4. Comprueba que se creó una revisión distinta y que tiene condición `Ready` exitosa. Después confirma en el servicio que la estable sigue al 100%; si no, detiene el rollout y recupera.
5. Asigna un tag único a la candidata, valida que el destino del tag sea esa revisión y que el tráfico porcentual siga íntegramente en la estable.
6. Smoke según contrato: `subirCSV` recibe únicamente un POST anónimo vacío y debe denegarlo con 401/403 (no prueba invocación autenticada); `obtenerProductos` recibe diez GET seriales de solo lectura, todos 200 con arreglo JSON y p95 de esa pequeña muestra ≤1.5 s; `procesarCSV` se verifica por revisión `Ready`, función `ACTIVE` y filtros Eventarc esperados, sin emitir evento.
7. Solo después de aceptación asigna 100% a la candidata, verifica `reconciling=false`, candidata única al 100% y elimina el tag temporal. Entonces inicia la siguiente función.

La revisión de `procesarCSV` **no tiene smoke funcional**: Eventarc apunta al servicio, no a la URI con tag; generar un evento requiere cargar objeto y puede escribir Firestore. Sin fixture autorizado, solo puede demostrarse el estado de revisión/configuración y el corte de tráfico, no que el código candidato procesó un CSV.

## Rollback ante fallos y fallos intermedios

Cada función se marca como intentada antes de la primera operación que pudiera cambiar tráfico. Ante fallo posterior al snapshot, el step de recuperación recorre solo las funciones intentadas, incluyendo una función cuya operación falló a mitad de deploy, y reasigna la revisión guardada a 100%. Si encuentra el tag de candidata, lo elimina. Espera hasta 60 segundos y verifica que la revisión anterior sea la única con 100%. Si no logra verificar, el run falla y requiere operador; la automatización no afirma recuperación.

Rollback de tráfico no elimina ni deshace la revisión fallida; no revierte objetos de Storage, escrituras de Firestore, entregas de eventos ni cambios de trigger/configuración. La secuencia también puede dejar temporalmente funciones en versiones diferentes si el job termina después de una promoción exitosa pero antes de completar el conjunto. Mantener compatibilidad hacia atrás de contratos y datos es prerrequisito.

## Cancelación manual y recuperación

El step automático usa `if: failure()`. GitHub Actions no garantiza su ejecución cuando la persona cancela el job (`cancelled()`), y cancelar el runner no asegura que una operación asíncrona de Google Cloud se haya detenido. **No se considera seguro automatizar rollback en ese escenario.** Procedimiento manual, solo con autorización de operación en dev:

1. Detener nuevas releases y revisar el resumen/log del run cancelado para identificar funciones intentadas, revisión estable capturada y tag `u4-RUN_ID-RUN_ATTEMPT`.
2. Consultar el servicio en Cloud Run. Esperar `reconciling=false`; no ejecutar el rollback si todavía cambia el control plane.
3. Usar únicamente la revisión guardada en el resumen/log. Si falta o es ambigua, no inferirla del nombre `latestReadyRevision`; escalar al administrador para revisar historial/estado.
4. Para cada función intentada, ejecutar en entorno dev:

   ```bash
   gcloud run services update-traffic FUNCTION --region us-central1 \
     --project lunara-iac-desarrollo --to-revisions STABLE_REVISION=100
   gcloud run services update-traffic FUNCTION --region us-central1 \
     --project lunara-iac-desarrollo --remove-tags u4-RUN_ID-RUN_ATTEMPT
   ```

5. Consultar otra vez el servicio y exigir `reconciling=false`, estable única con `percent: 100`, y ausencia del tag. Registrar salida y SHA. No reanudar CD hasta reconciliar todas las funciones afectadas.

Si el rollback de una función no se refleja o no tiene permisos, no repetir ciegamente: escalar al administrador de GCP. Esto no autoriza modificaciones a producción.

## Estado de evidencia

Implementado en YAML: guardia de distribución estable inicial y previa, deploys secuenciales de las tres funciones, verificación de revisión/tag/tráfico, smoke no escritor, restauración ante fallos detectados por el job. Pendiente de probar en nube: que Firebase CLI conserve tráfico estable durante cada actualización, permisos de lectura/traffic updates, tag URI y acceso efectivo, revisiones reales, cortes, rollback y cancelación. Evidencia académica obtenible tras autorización en dev: run de CI del mismo SHA, resumen de revisiones antiguas/nuevas, probes, confirmación de 100% antes de validar y tras promoción, y salida de rollback. No presentar validación estática como prueba de despliegue.
