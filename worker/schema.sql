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
