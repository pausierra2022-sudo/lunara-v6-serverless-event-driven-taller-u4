# Lunara Serverless Event-Driven — Taller U4

Esta copia de trabajo corresponde al **backend Event-Driven** de Lunara. El objetivo es recibir CSV por HTTP, almacenarlos en Cloud Storage, procesarlos mediante eventos Eventarc y persistir productos en Cloud Firestore. Las pruebas funcionales de API se realizan con Postman.

**Contexto académico:** Taller de la Unidad 4 — Automatización, despliegue continuo, escalabilidad, resiliencia y DevSecOps. **Autora:** Paula Marcela Sierra Gaber, Maestría en Arquitectura de Software, Politécnico Grancolombiano.

Firebase Hosting y los artefactos heredados de interfaz no pertenecen al alcance de este backend ni al pipeline de esta entrega. El workflow de CD publica exclusivamente Cloud Functions. La infraestructura y sus recursos base continúan bajo gestión del repositorio independiente `lunara-infraestructura`.

**Repositorios independientes:** `lunara-v6-serverless-event-driven-taller-u4` contiene la aplicación backend y su CI/CD; `lunara-infraestructura` contiene Terraform y la administración de recursos cloud. Este proyecto no incluye ni reemplaza el pipeline IaC. La documentación o código del repositorio IaC no se modifica desde esta copia.

## Arquitectura y flujo

```mermaid
flowchart LR
  Client[Postman / cliente API autorizado] -->|POST text/csv, autenticado| Upload[Cloud Function privada subirCSV]
  Upload -->|guarda objeto| Bucket[(Cloud Storage CSV)]
  Bucket -->|Object finalized / Eventarc| Process[Cloud Function procesarCSV]
  Process -->|valida, upsert por lotes| DB[(Cloud Firestore productos)]
  Client -->|GET| Query[Cloud Function obtenerProductos]
  Query -->|consulta| DB
```

## Componentes

- `subirCSV`: endpoint HTTP privado; acepta CSV hasta 5 MiB y crea un objeto en el bucket de desarrollo.
- `procesarCSV`: trigger de Cloud Storage (Eventarc/Cloud Functions Gen 2); valida el archivo, descarta objetos que no sean CSV y guarda productos con IDs deterministas en lotes de 450. Los errores transitorios se propagan para reintento; los CSV inválidos se registran y no se reintentan.
- `obtenerProductos`: endpoint HTTP de consulta que devuelve la colección ordenada por `id` como arreglo JSON.
- `functions/index.js` también exporta `health` e `importarCSV`; **no están incluidos en el alcance de CD U4**. `importarCSV` tiene efecto de escritura y su política de invocación debe revisarse antes de cualquier uso externo.
- `firestore.rules` deniega acceso directo del cliente. Las Cloud Functions usan Admin SDK y dependen de IAM de su cuenta runtime.

Configuración de desarrollo versionada: proyecto `lunara-iac-desarrollo`, región `us-central1` y bucket `lunara-iac-desarrollo-csv-548871935790`. Terraform declara Firestore, el bucket, APIs y la cuenta runtime/permisos base en el repositorio IaC independiente. La presencia de declaraciones en Terraform no certifica por sí sola el estado real de Google Cloud.

## Calidad, CI/CD y seguridad

- CI en `main`: `npm ci` desde lockfiles de raíz y Functions, chequeo de sintaxis, parseo de configuración JSON, pruebas Node y `npm audit` con nivel alto como umbral.
- CodeQL, Dependency Review y Dependabot son workflows/configuración separados.
- CD de desarrollo es manual, exige una ejecución CI exitosa del mismo SHA y usa GitHub OIDC/WIF con las variables del environment `dev`. El workflow despliega solo `subirCSV`, `procesarCSV` y `obtenerProductos`; no publica Hosting, Firestore Rules ni índices.
- Los valores del proveedor WIF y la cuenta deployer, bindings IAM y reglas de protección reales del environment deben configurarse/verificarse por administradores. No se almacenan claves JSON ni `FIREBASE_TOKEN`.
- Ambas Actions de CI/CD tienen validación formal satisfactoria mediante actionlint 1.7.12; esa comprobación es evidencia de sintaxis/estructura, no una ejecución de los workflows ni un despliegue.
- Los orígenes CORS alojados se retiraron; el código conserva solo localhost para desarrollo de navegador. Postman no depende de CORS.

## Validación local

Desde la raíz del proyecto:

```powershell
npm run check --prefix functions
npm test --prefix functions
npm audit --prefix functions --audit-level=high
npm audit --audit-level=high
```

Las pruebas `node:test` verifican parsing/validación de CSV y persistencia en lotes usando dobles locales; no acreditan acceso a GCP, creación del trigger ni escrituras reales en Firestore.

Última validación local de esta revisión: **11 pruebas aprobadas, 0 fallidas**. `npm audit` de raíz reportó 0 vulnerabilidades; Functions reportó **8 moderadas, 0 altas y 0 críticas**. La solución que npm propone para el grupo principal requiere una actualización major de `firebase-admin`; no se modificaron dependencias ni lockfiles en esta revisión. Estos resultados son una captura del momento de ejecución, no una garantía futura.

## Taller U4

La matriz consolidada de los siete puntos, decisiones de despliegue, SLI/SLO propuestos, límites de resiliencia, pendientes de IAM/observabilidad y evidencias académicas se encuentra en [docs/taller-u4/arquitectura-y-flujos.md](./docs/taller-u4/arquitectura-y-flujos.md). El procedimiento de CD y requisitos administrativos está en [docs/CI-CD-BACKEND.md](./docs/CI-CD-BACKEND.md).

## Límites de esta entrega

No se ejecutó un despliegue, Terraform, cambios IAM ni operaciones en Google Cloud/Firebase. No se midió disponibilidad, latencia ni carga real. La prueba end-to-end de Eventarc debe realizarse manualmente con CSV de prueba e IDs reservados en desarrollo porque genera escrituras en Storage y Firestore.
