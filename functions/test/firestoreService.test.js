const assert = require("node:assert/strict");
const test = require("node:test");

const { crearServicioFirestore } = require("../services/firestoreService");

function crearDbFalso() {
  const lotes = [];
  return {
    lotes,
    collection(nombre) {
      return {
        doc(id) {
          return { collection: nombre, id };
        },
      };
    },
    batch() {
      const operaciones = [];
      const lote = {
        set(referencia, documento) {
          operaciones.push({ referencia, documento });
        },
        async commit() {
          lotes.push(operaciones);
        },
      };
      return lote;
    },
  };
}

test("escribe lotes menores al máximo y conserva IDs deterministas", async () => {
  const db = crearDbFalso();
  const servicio = crearServicioFirestore(db);
  const productos = Array.from({ length: 451 }, (_, index) => ({
    id: index + 1,
    nombre: `Producto ${index + 1}`,
  }));

  await servicio.guardarProductos(productos);

  assert.deepEqual(db.lotes.map((lote) => lote.length), [450, 1]);
  assert.equal(db.lotes[0][0].referencia.collection, "productos");
  assert.equal(db.lotes[0][0].referencia.id, "1");
  assert.equal(db.lotes[1][0].referencia.id, "451");
});

test("no crea un lote cuando no hay productos", async () => {
  const db = crearDbFalso();
  const servicio = crearServicioFirestore(db);

  await servicio.guardarProductos([]);

  assert.equal(db.lotes.length, 0);
});

test("reprocesar el mismo conjunto conserva IDs y payloads deterministas", async () => {
  const db = crearDbFalso();
  const servicio = crearServicioFirestore(db);
  const productos = [
    { id: 17, nombre: "Producto estable" },
    { id: 18, nombre: "Otro producto" },
  ];

  await servicio.guardarProductos(productos);
  await servicio.guardarProductos(productos);

  const escrituras = db.lotes.flat();
  assert.equal(escrituras.length, 4);
  assert.deepEqual(
    escrituras.map(({ referencia }) => referencia.id),
    ["17", "18", "17", "18"],
  );
  assert.deepEqual(escrituras[0].documento, escrituras[2].documento);
  assert.deepEqual(escrituras[1].documento, escrituras[3].documento);
});

test("propaga el fallo al confirmar un lote para que el trigger pueda reintentar", async () => {
  const error = new Error("Firestore temporalmente no disponible");
  const db = crearDbFalso();
  const servicio = crearServicioFirestore({
    ...db,
    batch() {
      return {
        set() {},
        async commit() {
          throw error;
        },
      };
    },
  });

  await assert.rejects(
    servicio.guardarProductos([{ id: 19, nombre: "Reintento" }]),
    (actual) => actual === error,
  );
});
