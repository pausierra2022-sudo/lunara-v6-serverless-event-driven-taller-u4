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
