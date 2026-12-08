
const { Storage } = require("@google-cloud/storage");
const { randomUUID } = require("crypto");

const storage = new Storage();

const BUCKET_NAME = "lunara-iac-desarrollo-csv-548871935790";

/**
 * Almacena un archivo CSV en Cloud Storage.
 */
async function subirArchivoCSV(contenido) {
  const nombreArchivo = `catalogos/productos-${randomUUID()}.csv`;

  const archivo = storage
    .bucket(BUCKET_NAME)
    .file(nombreArchivo);

  await archivo.save(contenido, {
    resumable: false,
    metadata: {
      contentType: "text/csv"
    }
  });

  return {
    bucket: BUCKET_NAME,
    nombreArchivo
  };
}

module.exports = {
  subirArchivoCSV
};
