// API de votos para francosantillan.com/ridis (comidas y bebidas del viaje a las sierras).
// GET  /votos    -> todos los votos de comidas   (header X-Codigo obligatorio)
// POST /votos    -> guarda o actualiza el voto de una persona, por nombre
// GET  /bebidas  -> todos los votos de bebidas
// POST /bebidas  -> igual que /votos, para bebidas
// GET  /compras         -> la lista de compras y lo gastado
// POST /compras/tachar  -> marca o desmarca un ítem {id, hecho, nombre}
// POST /compras/gasto   -> suma un gasto {lugar, nombre, monto, nota}
// POST /compras/borrar  -> borra un gasto {id}
// El código se guarda como secret del Worker (CODIGO), no en el repo.

const ORIGENES = ['https://francosantillan.com', 'http://localhost:4321'];
const DIAS = ['mie30', 'jue31', 'vie1', 'sab2', 'dom3'];
const ID_RE = /^[a-z0-9-]{1,40}$/;
const MAX_PERSONAS = 40;
const LUGARES = ['carniceria', 'panaderia', 'verduleria', 'distribuidora', 'bebidas', 'super'];
const MAX_GASTOS = 300;
const MAX_MONTO = 50_000_000;

async function leerJson(req) {
  const texto = await req.text();
  if (texto.length > 5000) return 'demasiados datos';
  try {
    const body = JSON.parse(texto);
    return body && typeof body === 'object' ? body : 'datos inválidos';
  } catch {
    return 'JSON inválido';
  }
}

async function compras(req, env, ruta, origin) {
  if (ruta === '/compras' && req.method === 'GET') {
    const [items, gastos] = await env.DB.batch([
      env.DB.prepare('SELECT id, lugar, grupo, nombre, cantidad, sabado, hecho, quien FROM compras ORDER BY lugar, orden'),
      env.DB.prepare('SELECT id, lugar, nombre, monto, nota, creado FROM gastos ORDER BY id'),
    ]);
    return json({ items: items.results, gastos: gastos.results }, 200, origin);
  }
  if (req.method !== 'POST') return json({ error: 'método no permitido' }, 405, origin);
  const body = await leerJson(req);
  if (typeof body === 'string') return json({ error: body }, 400, origin);
  const ahora = new Date().toISOString();

  if (ruta === '/compras/tachar') {
    if (typeof body.id !== 'string' || !ID_RE.test(body.id) || typeof body.hecho !== 'boolean') return json({ error: 'datos inválidos' }, 400, origin);
    const quien = body.hecho ? limpiar(body.nombre, 40) : '';
    const r = await env.DB.prepare('UPDATE compras SET hecho = ?1, quien = ?2, actualizado = ?3 WHERE id = ?4')
      .bind(body.hecho ? 1 : 0, quien, ahora, body.id).run();
    if (!r.meta.changes) return json({ error: 'ítem inexistente' }, 404, origin);
    return json({ ok: true }, 200, origin);
  }

  if (ruta === '/compras/gasto') {
    const nombre = limpiar(body.nombre, 40);
    const monto = Number(body.monto);
    if (!LUGARES.includes(body.lugar)) return json({ error: 'lugar inválido' }, 400, origin);
    if (!nombre) return json({ error: 'falta el nombre' }, 400, origin);
    if (!Number.isInteger(monto) || monto <= 0 || monto > MAX_MONTO) return json({ error: 'monto inválido' }, 400, origin);
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM gastos').first();
    if (n >= MAX_GASTOS) return json({ error: 'ya hay demasiados gastos cargados' }, 409, origin);
    await env.DB.prepare('INSERT INTO gastos (lugar, nombre, monto, nota, creado) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(body.lugar, nombre, monto, limpiar(body.nota, 80), ahora).run();
    return json({ ok: true }, 200, origin);
  }

  if (ruta === '/compras/borrar') {
    if (!Number.isInteger(body.id)) return json({ error: 'datos inválidos' }, 400, origin);
    await env.DB.prepare('DELETE FROM gastos WHERE id = ?1').bind(body.id).run();
    return json({ ok: true }, 200, origin);
  }
  return json({ error: 'no encontrado' }, 404, origin);
}

function cors(origin) {
  const h = { Vary: 'Origin' };
  if (ORIGENES.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Content-Type, X-Codigo';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) },
  });
}

// "  María  José " y "maria jose" son la misma persona.
function clave(nombre) {
  return nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function limpiar(texto, max) {
  return typeof texto === 'string' ? texto.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function ids(lista) {
  return Array.isArray(lista) && lista.length <= 40 && lista.every((c) => typeof c === 'string' && ID_RE.test(c));
}

function validarBebidas(body) {
  if (!body || typeof body !== 'object') return 'datos inválidos';
  const nombre = limpiar(body.nombre, 40);
  if (!nombre) return 'falta el nombre';
  if (!ids(body.bebidas)) return 'bebidas inválidas';
  const alcohol = Number(body.alcohol ?? 0);
  if (!Number.isInteger(alcohol) || alcohol < 0 || alcohol > 3) return 'nivel inválido';
  return {
    clave: clave(nombre),
    nombre,
    bebidas: JSON.stringify([...new Set(body.bebidas)]),
    alcohol,
    comentario: limpiar(body.comentario, 300),
  };
}

// Cada tabla: cómo validar, qué columnas guardar y cuáles son listas en JSON.
const TABLAS = {
  '/votos': { tabla: 'votos', validar, columnas: ['dias', 'ninos', 'comidas', 'comentario'], listas: ['dias', 'comidas'] },
  '/bebidas': { tabla: 'bebidas', validar: validarBebidas, columnas: ['bebidas', 'alcohol', 'comentario'], listas: ['bebidas'] },
};

function validar(body) {
  if (!body || typeof body !== 'object') return 'datos inválidos';
  const nombre = limpiar(body.nombre, 40);
  if (!nombre) return 'falta el nombre';
  if (!Array.isArray(body.dias) || !body.dias.every((d) => DIAS.includes(d))) return 'días inválidos';
  if (!ids(body.comidas)) return 'comidas inválidas';
  const ninos = Number(body.ninos ?? 0);
  if (!Number.isInteger(ninos) || ninos < 0 || ninos > 5) return 'cantidad de niños inválida';
  return {
    clave: clave(nombre),
    nombre,
    dias: JSON.stringify([...new Set(body.dias)]),
    comidas: JSON.stringify([...new Set(body.comidas)]),
    ninos,
    comentario: limpiar(body.comentario, 300),
  };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    const t = TABLAS[url.pathname];
    const esCompras = url.pathname === '/compras' || url.pathname.startsWith('/compras/');
    if (!t && !esCompras) return json({ error: 'no encontrado' }, 404, origin);

    const codigo = (req.headers.get('X-Codigo') || '').trim().toLowerCase();
    if (!env.CODIGO || codigo !== env.CODIGO) return json({ error: 'código incorrecto' }, 401, origin);

    if (esCompras) return compras(req, env, url.pathname, origin);

    // Los nombres de tabla y columnas salen de TABLAS, nunca del pedido.
    if (req.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT nombre, ${t.columnas.join(', ')}, actualizado FROM ${t.tabla} ORDER BY actualizado`,
      ).all();
      const votos = results.map((r) => {
        const v = { ...r };
        for (const l of t.listas) v[l] = JSON.parse(r[l]);
        return v;
      });
      return json({ votos }, 200, origin);
    }

    if (req.method === 'POST') {
      const texto = await req.text();
      if (texto.length > 5000) return json({ error: 'demasiados datos' }, 413, origin);
      let body;
      try {
        body = JSON.parse(texto);
      } catch {
        return json({ error: 'JSON inválido' }, 400, origin);
      }
      const v = t.validar(body);
      if (typeof v === 'string') return json({ error: v }, 400, origin);

      const existe = await env.DB.prepare(`SELECT 1 FROM ${t.tabla} WHERE clave = ?`).bind(v.clave).first();
      if (!existe) {
        const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t.tabla}`).first();
        if (n >= MAX_PERSONAS) return json({ error: 'ya hay demasiadas personas cargadas' }, 409, origin);
      }

      const cols = ['clave', 'nombre', ...t.columnas, 'actualizado'];
      const marcas = cols.map((_, i) => `?${i + 1}`);
      const sets = cols.slice(1).map((c, i) => `${c} = ?${i + 2}`);
      await env.DB.prepare(
        `INSERT INTO ${t.tabla} (${cols.join(', ')}) VALUES (${marcas.join(', ')})
         ON CONFLICT(clave) DO UPDATE SET ${sets.join(', ')}`,
      )
        .bind(v.clave, v.nombre, ...t.columnas.map((c) => v[c]), new Date().toISOString())
        .run();
      return json({ ok: true }, 200, origin);
    }

    return json({ error: 'método no permitido' }, 405, origin);
  },
};
