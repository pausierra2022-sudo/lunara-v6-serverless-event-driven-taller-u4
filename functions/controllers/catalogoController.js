
const {
  leerProductosCSV
} = require("../services/csvService");
const { MAX_CSV_BYTES } = require("../services/csvValidation");

const {
  guardarProductos,
  obtenerProductos
} = require("../services/firestoreService");

const {
  subirArchivoCSV
} = require("../services/storageService");

const logger = require("firebase-functions/logger");

// Orígenes publicados/documentados y servidores locales de Firebase Hosting.
const cors = require("cors")({
  origin: [
    "https://lunara-serverless.web.app",
    "https://lunara-iac-desarrollo.web.app",
    "http://localhost:5000",
    "http://127.0.0.1:5000",
  ],
});

/**
 * Importa el catálogo inicial desde el archivo productos.csv.
 * Se conserva la funcionalidad original.
 */
async function importarCSV(req, res) {

  cors(req, res, async () => {

    try {

      if (req.method !== "POST") {
        return res.status(405).json({
          mensaje: "Método no permitido. Utilice POST.",
        });
      }

      const productos = await leerProductosCSV();
      await guardarProductos(productos);

      logger.info("Catálogo local importado", {
        productosImportados: productos.length,
      });

      res.status(200).json({
        mensaje: "Importación finalizada correctamente.",
        productosImportados: productos.length
      });

    } catch (error) {

      logger.error("Error al importar el catálogo", { error });

      res.status(500).json({
        mensaje: "Error al importar el catálogo.",
      });

    }

  });

}

/**
 * Obtiene todos los productos almacenados en Firestore.
 * Se conserva la funcionalidad original.
 */
async function listarProductos(req, res) {

  cors(req, res, async () => {

    try {

      const productos = await obtenerProductos();

      res.status(200).json(productos);

    } catch (error) {

      logger.error("Error al consultar productos", { error });

      res.status(500).json({
        mensaje: "Error consultando productos.",
      });

    }

  });

}

/**
 * Recibe el contenido de un archivo CSV mediante HTTP
 * y lo almacena en Google Cloud Storage.
 */
async function subirCSV(req, res) {

  try {

    if (req.method !== "POST") {
      return res.status(405).json({
        mensaje: "Método no permitido. Utilice POST."
      });
    }

    const tipoContenido = req.get("content-type") || "";

    if (!tipoContenido.includes("text/csv")) {
      return res.status(415).json({
        mensaje: "El contenido debe ser text/csv."
      });
    }

    const contenido = req.rawBody;

    if (!contenido || contenido.length === 0) {
      return res.status(400).json({
        mensaje: "No se recibió contenido CSV."
      });
    }

    if (contenido.length > MAX_CSV_BYTES) {
      return res.status(413).json({
        mensaje: "El archivo CSV supera el límite de 5 MiB.",
      });
    }

    const resultado = await subirArchivoCSV(contenido);

    return res.status(201).json({
      mensaje: "Archivo CSV almacenado correctamente.",
      bucket: resultado.bucket,
      archivo: resultado.nombreArchivo
    });

  } catch (error) {

    logger.error("Error al almacenar CSV", { error });

    return res.status(500).json({
      mensaje: "Error al almacenar el archivo CSV."
    });

  }

}

module.exports = {
  importarCSV,
  listarProductos,
  subirCSV
};
