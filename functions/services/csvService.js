const fs = require("fs");
const path = require("path");
const csv = require("csv-parser");
const {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  CsvValidationError,
  convertirFila,
  validarHeaders,
} = require("./csvValidation");

/**
 * Convierte un flujo de datos CSV en un arreglo de productos.
 * Puede recibir archivos locales o flujos descargados de Cloud Storage.
 */
function parsearProductosCSV(fuente) {
  return new Promise((resolve, reject) => {
    const productos = [];
    const ids = new Set();
    const parser = csv({
      strict: true,
      mapHeaders: ({ header }) => header.trim().replace(/^\uFEFF/, "").toLowerCase(),
    });
    let bytesLeidos = 0;
    let headersValidos = false;
    let errorFuente;

    fuente.on("data", (fragmento) => {
      bytesLeidos += fragmento.length;
      if (bytesLeidos > MAX_CSV_BYTES) {
        const error = new CsvValidationError(`El CSV supera el límite de ${MAX_CSV_BYTES} bytes.`);
        parser.destroy(error);
        fuente.destroy();
      }
    });

    fuente.on("error", (error) => {
      errorFuente = error;
      parser.destroy(error);
    });

    parser.on("headers", (headers) => {
      try {
        validarHeaders(headers);
        headersValidos = true;
      } catch (error) {
        parser.destroy(error);
        fuente.destroy();
      }
    });

    parser.on("data", (fila) => {
      try {
        if (productos.length >= MAX_CSV_ROWS) {
          throw new CsvValidationError(`El CSV supera el límite de ${MAX_CSV_ROWS} productos.`);
        }

        const producto = convertirFila(fila);
        if (ids.has(producto.id)) {
          throw new CsvValidationError(`El ID ${producto.id} está duplicado en el CSV.`);
        }

        ids.add(producto.id);
        productos.push(producto);
      } catch (error) {
        parser.destroy(error);
        fuente.destroy();
      }
    });

    parser.on("error", (error) => {
      // Errores de formato son permanentes; errores en el stream de origen
      // pueden ser transitorios y deben conservar su tipo para el reintento.
      if (errorFuente) {
        reject(errorFuente);
      } else if (error instanceof CsvValidationError) {
        reject(error);
      } else {
        reject(new CsvValidationError("El formato del CSV no es válido.", { cause: error }));
      }
    });
    parser.on("end", () => {
      if (!headersValidos) {
        reject(new CsvValidationError("El archivo CSV está vacío o no contiene encabezados."));
        return;
      }
      resolve(productos);
    });

    fuente.pipe(parser);
  });
}

/**
 * Conserva la lectura del archivo CSV local.
 */
function leerProductosCSV() {

  const rutaCSV = path.join(
    __dirname,
    "..",
    "dataset",
    "productos.csv"
  );

  return parsearProductosCSV(
    fs.createReadStream(rutaCSV)
  );

}

module.exports = {
  leerProductosCSV,
  parsearProductosCSV
};
