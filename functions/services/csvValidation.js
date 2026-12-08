const REQUIRED_HEADERS = [
  "id",
  "nombre",
  "categoria",
  "talla",
  "descripcion",
  "precio",
  "imagen",
  "stock",
];

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_CSV_ROWS = 5000;

class CsvValidationError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "CsvValidationError";
  }
}

function validarHeaders(headers) {
  const normalized = headers.map((header) => header.trim().toLowerCase());
  const unique = new Set(normalized);

  if (
    headers.length !== REQUIRED_HEADERS.length ||
    unique.size !== REQUIRED_HEADERS.length ||
    REQUIRED_HEADERS.some((header) => !unique.has(header))
  ) {
    throw new CsvValidationError(`El CSV debe incluir exactamente estas columnas: ${REQUIRED_HEADERS.join(", ")}.`);
  }
}

function convertirFila(fila) {
  const id = Number(fila.id);
  const precio = Number(fila.precio);
  const stock = Number(fila.stock);
  const nombre = (fila.nombre || "").trim();
  const categoria = (fila.categoria || "").trim();
  const talla = (fila.talla || "").trim();
  const descripcion = (fila.descripcion || "").trim();
  const nombreImagen = (fila.imagen || "").trim();

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CsvValidationError("Cada producto debe tener un ID entero positivo.");
  }
  if (!nombre || nombre.length > 160) {
    throw new CsvValidationError(`El producto ${id} debe tener un nombre de hasta 160 caracteres.`);
  }
  if (!categoria || categoria.length > 80 || !talla || talla.length > 40) {
    throw new CsvValidationError(`El producto ${id} tiene categoría o talla inválida.`);
  }
  if (descripcion.length > 2000) {
    throw new CsvValidationError(`La descripción del producto ${id} excede 2000 caracteres.`);
  }
  if (!fila.precio.trim() || !Number.isFinite(precio) || precio < 0) {
    throw new CsvValidationError(`El precio del producto ${id} debe ser un número no negativo.`);
  }
  if (!fila.stock.trim() || !Number.isSafeInteger(stock) || stock < 0) {
    throw new CsvValidationError(`El stock del producto ${id} debe ser un entero no negativo.`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp)$/i.test(nombreImagen)) {
    throw new CsvValidationError(`La imagen del producto ${id} debe ser un nombre de archivo de imagen válido.`);
  }

  return {
    id,
    nombre,
    categoria,
    talla,
    descripcion,
    precio,
    imagen: `img/productos/${nombreImagen}`,
    stock,
  };
}

module.exports = {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  CsvValidationError,
  convertirFila,
  validarHeaders,
};
