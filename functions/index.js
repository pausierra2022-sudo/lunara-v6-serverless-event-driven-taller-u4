
/**
 * Importación de triggers de Cloud Functions.
 * Todas las funciones utilizan segunda generación.
 */

const { setGlobalOptions } = require("firebase-functions");
const { onRequest } = require("firebase-functions/v2/https");
const { onObjectFinalized } = require("firebase-functions/v2/storage");
const logger = require("firebase-functions/logger");

const {
  importarCSV,
  listarProductos,
  subirCSV
} = require("./controllers/catalogoController");

const {
  procesarCSV
} = require("./controllers/procesamientoController");

// Cuenta de servicio creada mediante Terraform.
const SERVICE_ACCOUNT =
  "lunara-functions-dev@lunara-iac-desarrollo.iam.gserviceaccount.com";

// Configuración global de las funciones.
setGlobalOptions({
  region: "us-central1",
  maxInstances: 10,
  serviceAccount: SERVICE_ACCOUNT
});

/**
 * Verifica el funcionamiento del servicio.
 */
exports.health = onRequest((request, response) => {

  logger.info("Health Check ejecutado.");

  response.status(200).json({
    status: "UP",
    servicio: "Lunara Serverless Event Driven",
    version: "1.0.0",
    mensaje: "Cloud Functions funcionando correctamente."
  });

});

/**
 * Importación local del catálogo.
 * Se conserva la funcionalidad original.
 */
exports.importarCSV = onRequest(importarCSV);

/**
 * Consulta de productos almacenados en Firestore.
 */
exports.obtenerProductos = onRequest(listarProductos);

/**
 * Recepción HTTP del archivo CSV.
 */
exports.subirCSV = onRequest(
  {
    invoker: "private"
  },
  subirCSV
);

/**
 * Procesamiento automático cuando termina
 * la carga de un archivo en Cloud Storage.
 */
exports.procesarCSV = onObjectFinalized(
  {
    bucket: "lunara-iac-desarrollo-csv-548871935790",
    retry: true
  },
  procesarCSV
);
