# Taller Unidad 4 — arquitectura y flujos

Este documento describe los cambios locales verificables y separa explícitamente las capacidades que requieren recursos de Google Cloud. No acredita despliegues, métricas ni resultados operativos.

## Arquitectura actual y controles locales

```mermaid
flowchart LR
  Browser[Frontend Firebase Hosting] -->|HTTPS JSON| API[Function obtenerProductos]
  API --> FS[(Firestore productos)]
  Operator[Operador autorizado] -->|POST text/csv| Upload[Function privada subirCSV]
  Upload --> GCS[(Cloud Storage CSV)]
  GCS -->|Object finalized / Eventarc| Process[Function procesarCSV]
  Process --> Validate[Validación y límites CSV]
  Validate --> Batch[Upserts Firestore en lotes de 450]
  Batch --> FS
```

La consulta conserva el arreglo JSON completo que consume el frontend. La importación conserva los IDs de documento deterministas y por tanto es repetible para los productos ya existentes. Los límites implementados en el parser son 5 MiB y 5000 filas; deben ajustarse con evidencia de volumen antes de aumentarlos.

## CI de la aplicación

```mermaid
flowchart LR
  PR[Pull request / push a main] --> Install[npm ci con lockfile]
  Install --> Tests[node --test]
  Tests --> Audit[npm audit producción]
  PR --> CodeQL[CodeQL JavaScript]
  PR --> DepReview[Revisión de nuevas dependencias]
  Install -->|sin credenciales| Gate[Checks de aplicación]
```

Estos workflows no despliegan ni solicitan credenciales cloud. Los checks solo se ejecutarán al publicar la copia en un repositorio GitHub y habilitar los workflows.

## Despliegue: evaluación

| Estrategia | Ajuste a Lunara | Decisión para el taller |
|---|---|---|
| Rolling update | Cloud Functions de segunda generación usan infraestructura administrada basada en Cloud Run, pero este repo no configura ni verifica asignación gradual de tráfico. | No afirmar rollout gradual sin comprobar revisiones y tráfico en el servicio desplegado. |
| Canary | Permite validar una versión con tráfico controlado, pero requiere configuración de tráfico, métricas comparables y control del backend. | Posible evolución; requiere confirmar soporte operativo, observabilidad y permisos cloud. |
| Blue-Green | Canales de preview de Hosting pueden validar frontend por separado; no demuestran por sí solos el cambio de Functions/Eventarc/Firestore. | Recomendación para validar el frontend; el cambio de backend debe coordinarse y tener rollback probado. |

**Criterios antes de una promoción real:** checks CI verdes; smoke test de `/health` y catálogo en entorno no productivo; confirmar que la importación CSV crea/actualiza los productos esperados; observar errores y latencia; definir responsable y umbral de rollback. No se implementa promoción ni rollback cloud en esta entrega.

## Escalabilidad y resiliencia

- Se conserva `maxInstances: 10`; es un tope existente, no evidencia de capacidad medida ni de alta disponibilidad demostrada.
- El parser rechaza CSV superiores a 5 MiB/5000 filas y evita campos numéricos inválidos, IDs duplicados y rutas de imagen arbitrarias.
- Los productos se escriben en lotes secuenciales de 450 (por debajo del máximo por batch de Firestore). Un reintento vuelve a aplicar `set` al mismo ID; esto reduce efectos secundarios duplicados, pero no es una transacción global del archivo.
- La Function HTTP recibe `rawBody` ya preparado por el runtime; el límite de 5 MiB en el controlador/parser rechaza el archivo antes de persistirlo/procesarlo, pero no sustituye un límite de ingreso configurado en la plataforma.
- `retry: true` sigue habilitado para fallos transitorios de Storage/Firestore. Los CSV inválidos o demasiado grandes se registran y se reconocen sin retry; no hay dead-letter queue ni proceso de cuarentena automatizado.
- La API aún consulta todos los productos. Se mantiene así para no romper el contrato actual del frontend; una migración a paginación requerirá adaptar el cliente y definir orden/cursores.
- No se ha probado failover regional, multi-región, cuotas, carga máxima, recuperación de eventos fallidos ni réplica adicional de Firestore/Storage.

## SLI/SLO propuestos (no medidos)

| Indicador | Definición | Objetivo inicial para evaluación | Fuente que falta validar |
|---|---|---|---|
| Disponibilidad API | Solicitudes HTTP exitosas / solicitudes válidas | 99.5% mensual en dev (objetivo académico, no SLA) | Cloud Monitoring uptime check y logs de Functions |
| Latencia catálogo | p95 de solicitudes a `obtenerProductos` | ≤ 1.5 s en dev | Métrica de latencia HTTP de Cloud Functions/Run |
| Tasa de error | Respuestas 5xx / solicitudes a API | < 1% en ventana móvil de 5 min | Métrica basada en logs o métrica de servicio |
| Procesamiento CSV | Eventos válidos procesados correctamente / eventos válidos recibidos | ≥ 99% diario; alertar sobre errores continuos | Logs estructurados y métricas de Eventarc/Functions |

Estos valores son propuestas para validar, no resultados ni garantías. Para operarlos se requiere crear dashboard, políticas de alerta y uptime checks en el proyecto correcto; no se crean recursos cloud desde este repositorio.

## Riesgos y DevSecOps

- El workflow ejecuta auditoría de dependencias directas y de desarrollo con umbral de bloqueo alto, revisa nuevas dependencias en PR y analiza JavaScript con CodeQL. Dependabot propone actualizaciones semanales.
- Se retiró `firebase-functions-test`, que no era utilizado por las nuevas pruebas `node:test`, para reducir dependencias de desarrollo.
- Los reportes de auditoría ya presentes son snapshots históricos: listaban 14 hallazgos (1 crítico, 3 altos, 9 moderados, 1 bajo) en `audit-prod.json` y 30 en `audit-report.json`. La auditoría local actual tras actualizar dependencias muestra solo hallazgos moderados bajo el umbral configurado; la vigencia debe seguir controlándose en CI.
- `.gitignore` excluye `.env*`, claves y archivos habituales de credenciales. Esto reduce errores de inclusión, pero no sustituye el escaneo de secretos ni los controles de GitHub; habilitar secret scanning/push protection requiere revisar configuración del repositorio.
- Firestore Rules niega acceso directo al cliente; el Admin SDK de Functions las omite y depende del service account. Revisar roles reales y permisos de escritura es una tarea IAM que no se ejecuta aquí.
- `subirCSV` está configurada privada. `importarCSV` permanece HTTP sin restricción de invocador en el código actual y tiene efecto de escritura; antes de usarla públicamente se debe restringir invocación/autorización y revisar su uso operacional.
- Los workflows CI no usan WIF porque no despliegan. Un pipeline de CD requiere una identidad WIF dedicada a la aplicación, permisos mínimos y environment con protección; no se reutiliza una credencial Terraform.

## Evidencias académicas a capturar posteriormente

1. Checks de pull request: prueba, CodeQL, Dependency Review y auditoría npm con commit/fecha visibles.
2. Registro de Dependabot mostrando propuesta y revisión de actualización.
3. Configuración de protección de rama y environment de despliegue, una vez definida por el mantenedor.
4. Google Cloud: service account runtime, IAM mínimo, trigger Eventarc y bucket privado; no incluir secretos ni datos de clientes en capturas.
5. Cloud Monitoring: dashboard, uptime check, políticas/umbrales y ventana temporal de datos reales.
6. Evidencia de importación controlada de un CSV de prueba en un entorno autorizado, conteo antes/después y logs correlacionados por evento.
7. Evidencia de preview/promotion/rollback únicamente después de definir y ejecutar el procedimiento con autorización.

## Reflexión y evolución

Se conserva el flujo serverless existente y el contrato del catálogo para reducir riesgo. Los lotes reducen llamadas secuenciales, mientras que límites explícitos acotan consumo de memoria; el compromiso es rechazar archivos grandes hasta diseñar procesamiento incremental. La estrategia gradual y los objetivos de servicio no se presentan como operativos sin datos y control de tráfico reales. La siguiente evolución debería priorizar autenticación de la carga/importación, paginación del catálogo, observabilidad con datos, validación de IAM y pruebas de carga antes de ajustar cuotas o regiones.

## Matriz de cobertura del taller

| Punto | Implementación local | Estado / evidencia |
|---|---|---|
| 1. CI/CD y automatización | CI de tests, sintaxis/config, audit npm; CodeQL, Dependency Review y Dependabot. | CI implementado en `.github/workflows/`; CD queda pendiente de identidad WIF de aplicación y protección de environment. |
| 2. Estrategia de despliegue | Evaluación de rolling, canary y blue-green; criterios de aceptación y rollback. | Documentado. No hay promoción/rollback operativos ni despliegue en esta entrega. |
| 3. Escalabilidad y alta disponibilidad | CSV limitado, Firestore en lotes, upsert repetible, límite global existente documentado. | Límites y código local implementados; HA multi-región, carga y cuotas sin medir. |
| 4. Observabilidad avanzada | Logs estructurados con IDs de evento/objeto; propuestas SLI/SLO y fuentes de métricas. | Logging implementado en código; SLO, dashboards y alertas son objetivos/propuestas, no recursos creados. |
| 5. DevSecOps | Auditoría de dependencias en CI, Dependency Review, CodeQL, Dependabot y exclusiones de secretos en `.gitignore`. | Checks locales/versionados implementados; secret scanning del repositorio e IAM real requieren configuración externa. |
| 6. Retroalimentación/mejora arquitectónica | Pruebas del CSV real, validación estricta y límites, escritura Firestore por lotes. | Implementado y probado localmente; paginación se difiere para conservar el contrato del frontend. |
| 7. Reflexión y evolución | Compromisos, riesgos y siguientes pasos documentados. | Documentado; no constituye evidencia de disponibilidad ni seguridad en producción. |
