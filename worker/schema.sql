CREATE TABLE IF NOT EXISTS votos (
  clave TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  dias TEXT NOT NULL,
  ninos INTEGER NOT NULL DEFAULT 0,
  comidas TEXT NOT NULL,
  comentario TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bebidas (
  clave TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  bebidas TEXT NOT NULL,
  alcohol INTEGER NOT NULL DEFAULT 0,
  comentario TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL
);

-- Lista de compras: los ítems se cargan aparte (no están en el repo).
CREATE TABLE IF NOT EXISTS compras (
  id TEXT PRIMARY KEY,
  lugar TEXT NOT NULL,
  grupo TEXT NOT NULL DEFAULT '',
  nombre TEXT NOT NULL,
  cantidad TEXT NOT NULL DEFAULT '',
  detalle TEXT NOT NULL DEFAULT '',
  sabado INTEGER NOT NULL DEFAULT 0,
  orden INTEGER NOT NULL,
  hecho INTEGER NOT NULL DEFAULT 0,
  quien TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL DEFAULT '',
  borrado INTEGER NOT NULL DEFAULT 0,
  editor TEXT NOT NULL DEFAULT '',
  llevo TEXT NOT NULL DEFAULT '',        -- (viejo, una sola persona; ahora va en llevos)
  llevo_cant TEXT NOT NULL DEFAULT '',
  llevo_todo INTEGER NOT NULL DEFAULT 1,
  compra TEXT NOT NULL DEFAULT ''        -- quién se anotó para comprarlo (todavía no lo compró)
);
-- ALTER TABLE compras ADD COLUMN compra TEXT NOT NULL DEFAULT '';
-- Si la tabla ya existía sin esas dos columnas:
-- ALTER TABLE compras ADD COLUMN borrado INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE compras ADD COLUMN editor TEXT NOT NULL DEFAULT '';
-- ALTER TABLE compras ADD COLUMN detalle TEXT NOT NULL DEFAULT '';
-- ALTER TABLE compras ADD COLUMN llevo TEXT NOT NULL DEFAULT '';
-- ALTER TABLE compras ADD COLUMN llevo_cant TEXT NOT NULL DEFAULT '';
-- ALTER TABLE compras ADD COLUMN llevo_todo INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS gastos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lugar TEXT NOT NULL,
  nombre TEXT NOT NULL,
  monto INTEGER NOT NULL,
  nota TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'comida', -- comida (todo lo que no es alcohol) o alcohol
  creado TEXT NOT NULL
);
-- ALTER TABLE gastos ADD COLUMN tipo TEXT NOT NULL DEFAULT 'comida';

-- Quiénes entran en cada parte de la división de gastos. Se carga aparte (no está en el repo).
CREATE TABLE IF NOT EXISTS personas (
  clave TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  comida INTEGER NOT NULL DEFAULT 1,
  alcohol INTEGER NOT NULL DEFAULT 1,
  dias TEXT NOT NULL DEFAULT '["mie30","jue31","vie1","sab2","dom3"]', -- días que está, en JSON
  orden INTEGER NOT NULL DEFAULT 99
);
-- ALTER TABLE personas ADD COLUMN dias TEXT NOT NULL DEFAULT '["mie30","jue31","vie1","sab2","dom3"]';

-- Registro de cambios a la lista y a la división (quién, qué, antes y después en JSON).
CREATE TABLE IF NOT EXISTS cambios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quien TEXT NOT NULL,
  accion TEXT NOT NULL, -- editar, agregar, quitar, persona
  objeto TEXT NOT NULL, -- id del ítem o nombre de la persona
  lugar TEXT NOT NULL DEFAULT '',
  antes TEXT NOT NULL DEFAULT '',
  despues TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL
);

-- Intentos fallidos por conexión (hash de la IP, nunca la IP). hasta = bloqueado hasta esa hora.
CREATE TABLE IF NOT EXISTS intentos (
  id TEXT PRIMARY KEY,
  fallos INTEGER NOT NULL DEFAULT 0,
  hasta TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL
);

-- Quiénes llevan cada cosa de su casa: varios por cosa, cada uno con su cantidad.
-- cant se descuenta de la cantidad de la lista cuando es un número ("3", "1,5 kg"); si no, texto + alcanza.
CREATE TABLE IF NOT EXISTS llevos (
  item TEXT NOT NULL,
  clave TEXT NOT NULL,          -- clave(quien), para que "Nico" y "nico" sean la misma persona
  quien TEXT NOT NULL,
  cant REAL,
  texto TEXT NOT NULL DEFAULT '',
  alcanza INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL,
  PRIMARY KEY (item, clave)
);

-- Textos que no van en el repo público (el menú con las recetas tiene lo de Ariana). Se cargan con wrangler.
CREATE TABLE IF NOT EXISTS textos (
  id TEXT PRIMARY KEY,
  contenido TEXT NOT NULL,
  actualizado TEXT NOT NULL
);
