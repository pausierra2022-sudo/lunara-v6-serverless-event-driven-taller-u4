
const { Storage } = require("@google-cloud/storage");
const { Readable } = require("stream");
const logger = require("firebase-functions/logger");

const {
  parsearProductosCSV
} = require("../services/csvService");
const { MAX_CSV_BYTES, CsvValidationError } = require("../services/csvValidation");

const {
  guardarProductos
} = require("../services/firestoreService");

const storage = new Storage();

/**
 * Procesa un archivo CSV cuando Cloud Storage
 * genera el evento de finalización de carga.
 *
 * El evento es recibido mediante Eventarc y activa
 * automáticamente esta función.
 */
async function procesarCSV(event) {
  const inicioMs = Date.now();

  try {

    const bucketName = event.data.bucket;
    const nombreArchivo = event.data.name;

    logger.info("Evento de archivo CSV recibido", {
      bucket: bucketName,
      archivo: nombreArchivo,
      eventId: event.id,
      generacion: event.data.generation,
    });

    // Verifica que exista el nombre del archivo.
    if (!nombreArchivo) {
      logger.warn("Evento ignorado: no contiene nombre de archivo", {
        eventId: event.id,
        duracionMs: Date.now() - inicioMs,
      });
      return;
    }

    // Evita procesar archivos que no sean CSV.
    if (!nombreArchivo.toLowerCase().endsWith(".csv")) {
      logger.info("Archivo ignorado: no es un CSV", {
        bucket: bucketName,
        archivo: nombreArchivo,
        eventId: event.id,
        duracionMs: Date.now() - inicioMs,
      });
      return;
    }

    // Descarga el archivo desde Cloud Storage.
    const archivo = storage
      .bucket(bucketName)
      .file(nombreArchivo, event.data.generation
        ? { generation: event.data.generation }
        : undefined);

    const [metadata] = await archivo.getMetadata();
    if (Number(metadata.size) > MAX_CSV_BYTES) {
      logger.error("Archivo CSV rechazado por exceder el límite", {
        bucket: bucketName,
        archivo: nombreArchivo,
        bytes: Number(metadata.size),
        eventId: event.id,
        duracionMs: Date.now() - inicioMs,
      });
      return;
    }

    const [contenido] = await archivo.download();

    // Convierte el contenido descargado en un flujo legible.
    const fuente = Readable.from([contenido]);

    // Interpreta el contenido CSV.
    const productos = await parsearProductosCSV(fuente);

    // Verifica que el archivo contenga productos.
    if (productos.length === 0) {
      logger.warn("El archivo CSV no contiene productos", {
        bucket: bucketName,
        archivo: nombreArchivo,
        eventId: event.id,
        duracionMs: Date.now() - inicioMs,
      });
      return;
    }

    // Los IDs de producto son deterministas; los reintentos vuelven a aplicar
    // upserts equivalentes. Firestore confirma bloques acotados de operaciones.
    await guardarProductos(productos);

    logger.info("Procesamiento CSV finalizado", {
      bucket: bucketName,
      archivo: nombreArchivo,
      productosImportados: productos.length,
      eventId: event.id,
      generacion: event.data.generation,
      duracionMs: Date.now() - inicioMs,
    });

  } catch (error) {

    if (error instanceof CsvValidationError) {
      // El contenido inválido no se corrige con reintentos automáticos.
      logger.error("Archivo CSV inválido; se omite el reintento", {
        mensaje: error.message,
        eventId: event.id,
        bucket: event.data && event.data.bucket,
        archivo: event.data && event.data.name,
        duracionMs: Date.now() - inicioMs,
      });
      return;
    }

    logger.error("Error durante el procesamiento CSV", {
      mensaje: error.message,
      eventId: event.id,
      bucket: event.data && event.data.bucket,
      archivo: event.data && event.data.name,
      duracionMs: Date.now() - inicioMs,
    });

    // Propaga el error para que la plataforma pueda
    // aplicar su mecanismo de reintentos cuando esté habilitado.
    throw error;

  }

}

module.exports = {
  procesarCSV
};
