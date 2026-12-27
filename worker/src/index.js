// API de votos para francosantillan.com/ridis (comidas del viaje a las sierras).
// GET  /votos  -> todos los votos          (header X-Codigo obligatorio)
// POST /votos  -> guarda o actualiza el voto de una persona, por nombre
// El código se guarda como secret del Worker (CODIGO), no en el repo.

const ORIGENES = ['https://francosantillan.com', 'http://localhost:4321'];
const DIAS = ['mie30', 'jue31', 'vie1', 'sab2', 'dom3'];
const ID_RE = /^[a-z0-9-]{1,40}$/;
const MAX_PERSONAS = 40;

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

function validar(body) {
  if (!body || typeof body !== 'object') return 'datos inválidos';
  const nombre = limpiar(body.nombre, 40);
  if (!nombre) return 'falta el nombre';
  if (!Array.isArray(body.dias) || !body.dias.every((d) => DIAS.includes(d))) return 'días inválidos';
  if (!Array.isArray(body.comidas) || body.comidas.length > 40 || !body.comidas.every((c) => typeof c === 'string' && ID_RE.test(c)))
    return 'comidas inválidas';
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
    if (url.pathname !== '/votos') return json({ error: 'no encontrado' }, 404, origin);

    const codigo = (req.headers.get('X-Codigo') || '').trim().toLowerCase();
    if (!env.CODIGO || codigo !== env.CODIGO) return json({ error: 'código incorrecto' }, 401, origin);

    if (req.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT nombre, dias, ninos, comidas, comentario, actualizado FROM votos ORDER BY actualizado',
      ).all();
      const votos = results.map((r) => ({ ...r, dias: JSON.parse(r.dias), comidas: JSON.parse(r.comidas) }));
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
      const v = validar(body);
      if (typeof v === 'string') return json({ error: v }, 400, origin);

      const existe = await env.DB.prepare('SELECT 1 FROM votos WHERE clave = ?').bind(v.clave).first();
      if (!existe) {
        const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM votos').first();
        if (n >= MAX_PERSONAS) return json({ error: 'ya hay demasiadas personas cargadas' }, 409, origin);
      }

      await env.DB.prepare(
        `INSERT INTO votos (clave, nombre, dias, ninos, comidas, comentario, actualizado)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(clave) DO UPDATE SET nombre = ?2, dias = ?3, ninos = ?4, comidas = ?5, comentario = ?6, actualizado = ?7`,
      )
        .bind(v.clave, v.nombre, v.dias, v.ninos, v.comidas, v.comentario, new Date().toISOString())
        .run();
      return json({ ok: true }, 200, origin);
    }

    return json({ error: 'método no permitido' }, 405, origin);
  },
};
