const { db } = require("../config/firebase");

const COLECCION = "productos";
const TAMANO_LOTE = 450;

function crearServicioFirestore(db) {
/**
 * Guarda o actualiza un producto utilizando el ID del CSV.
 */
async function guardarProducto(producto) {

  const idDocumento = producto.id.toString();

  await db
    .collection(COLECCION)
    .doc(idDocumento)
    .set(producto);

}

/**
 * Guarda productos en lotes por debajo del máximo de operaciones de Firestore.
 * Los IDs deterministas mantienen la importación repetible ante reintentos.
 */
async function guardarProductos(productos) {
  for (let inicio = 0; inicio < productos.length; inicio += TAMANO_LOTE) {
    const lote = db.batch();
    const grupo = productos.slice(inicio, inicio + TAMANO_LOTE);

    for (const producto of grupo) {
      const idDocumento = producto.id.toString();
      lote.set(db.collection(COLECCION).doc(idDocumento), producto);
    }

    await lote.commit();
  }
}

/**
 * Obtiene todos los productos ordenados por ID.
 */
async function obtenerProductos() {

  const snapshot = await db
    .collection(COLECCION)
    .orderBy("id")
    .get();

  const productos = [];

  snapshot.forEach((doc) => {
    productos.push(doc.data());
  });

  return productos;

}

return { guardarProducto, guardarProductos, obtenerProductos };
}

const servicio = crearServicioFirestore(db);

module.exports = {
  ...servicio,
  crearServicioFirestore,
};
