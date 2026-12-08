const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const test = require("node:test");

const {
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  convertirFila,
  validarHeaders,
} = require("../services/csvValidation");
const { leerProductosCSV, parsearProductosCSV } = require("../services/csvService");

const headers = "id,nombre,categoria,talla,descripcion,precio,imagen,stock";
const sample = "7,Blusa,Blusas,M,Descripción,79900,blusa.jpg,4";

function parsear(texto) {
  return parsearProductosCSV(Readable.from([Buffer.from(texto, "utf8")]));
}

test("parsea el dataset conservando campos y ruta relativa de imagen", async () => {
  const [producto] = await parsear(`${headers}\n${sample}\n`);

  assert.deepEqual(producto, {
    id: 7,
    nombre: "Blusa",
    categoria: "Blusas",
    talla: "M",
    descripcion: "Descripción",
    precio: 79900,
    imagen: "img/productos/blusa.jpg",
    stock: 4,
  });
});

test("el dataset actual de 20 productos se conserva válido", async () => {
  const productos = await leerProductosCSV();

  assert.equal(productos.length, 20);
  assert.deepEqual(productos.map(({ id }) => id), Array.from({ length: 20 }, (_, index) => index + 1));
  assert.ok(productos.every((producto) => producto.imagen.startsWith("img/productos/")));
});

test("rechaza columnas faltantes, extra o duplicadas", () => {
  assert.throws(() => validarHeaders(headers.split(",").slice(1)), /exactamente/);
  assert.throws(() => validarHeaders([...headers.split(","), "id"]), /exactamente/);
  const duplicados = ["id", "id", "categoria", "talla", "descripcion", "precio", "imagen", "stock"];
  assert.throws(() => validarHeaders(duplicados), /exactamente/);
});

test("normaliza encabezados con espacios y mayúsculas", async () => {
  const csv = ` ID , NOMBRE , CATEGORIA , TALLA , DESCRIPCION , PRECIO , IMAGEN , STOCK \n${sample}\n`;
  const [producto] = await parsear(csv);
  assert.equal(producto.id, 7);
});

test("rechaza identificadores repetidos, filas mal formadas y archivos vacíos", async () => {
  await assert.rejects(parsear(`${headers}\n${sample}\n${sample}\n`), /duplicado/);
  await assert.rejects(parsear(`${headers}\n1,solo-dos-campos\n`), /formato/i);
  await assert.rejects(parsear(""), /vacío|encabezados/);
});

test("rechaza números, stock e imágenes inválidos", () => {
  assert.throws(() => convertirFila({
    id: "1", nombre: "X", categoria: "Y", talla: "M", descripcion: "",
    precio: "NaN", imagen: "x.jpg", stock: "1",
  }), /precio/);
  assert.throws(() => convertirFila({
    id: "1", nombre: "X", categoria: "Y", talla: "M", descripcion: "",
    precio: "2", imagen: "../secret.jpg", stock: "1",
  }), /imagen/);
  assert.throws(() => convertirFila({
    id: "1", nombre: "X", categoria: "Y", talla: "M", descripcion: "",
    precio: "2", imagen: "x.jpg", stock: "-1",
  }), /stock/);
});

test("limita el tamaño y número de filas procesadas", async () => {
  await assert.rejects(
    parsear(`${headers}\n${"x".repeat(MAX_CSV_BYTES + 1)}`),
    /límite/,
  );

  const body = Array.from({ length: MAX_CSV_ROWS + 1 }, (_, index) =>
    `${index + 1},P${index},Cat,M,Desc,1,p${index}.jpg,0`,
  ).join("\n");
  await assert.rejects(parsear(`${headers}\n${body}\n`), /límite/);
});
