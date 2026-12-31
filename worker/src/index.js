// API de votos para francosantillan.com/ridis (comidas y bebidas del viaje a las sierras).
// GET  /votos    -> todos los votos de comidas   (header X-Codigo obligatorio)
// POST /votos    -> guarda o actualiza el voto de una persona, por nombre
// GET  /bebidas  -> todos los votos de bebidas
// POST /bebidas  -> igual que /votos, para bebidas
// GET  /menu            -> el menú de cada día con las recetas (está en D1, tabla textos: tiene lo de Ariana)
// GET  /compras         -> la lista de compras y lo gastado
// POST /compras/tachar  -> marca o desmarca un ítem {id, hecho, nombre}
// POST /compras/comprar -> alguien se anota para comprarlo {id, nombre, compro} (tachar es cuando ya lo compró)
// POST /compras/gasto   -> suma un gasto {lugar, nombre, monto, nota}
// POST /compras/borrar  -> borra un gasto {id}
// POST /compras/llevar  -> alguien lleva de casa una parte o todo {id, nombre, llevo, cant | texto+alcanza, quien?}; varios por cosa;
//                          cada uno cambia lo suyo, EDITORES lo de cualquiera (quien)
// POST /compras/editar  -> cambia nombre o cantidad de un ítem (solo EDITORES)
// POST /compras/agregar -> agrega un ítem (solo EDITORES)
// POST /compras/quitar  -> oculta un ítem (solo EDITORES); queda en la base por si hay que volverlo
// GET  /compras/cambios -> registro de cambios a la lista y a la división (header X-Clave-Cambios = secret CLAVE_CAMBIOS)
// POST /compras/persona -> quién entra en cada parte de la división y qué días está {persona, comida, alcohol, dias} (solo EDITORES)
// El código se guarda como secret del Worker (CODIGO), no en el repo.
// Acceso: solo desde SOLO_REGION (lista, ej. "AR-X" = Córdoba, "AR" = Argentina; vacía = sin filtro) y con un
// reintento: al segundo código o clave mal puesto, esa conexión queda bloqueada BLOQUEO_MIN minutos.
// Si alguien llega con CODIGO_VIEJO se le avisa que cambió, sin contarlo como intento.

const ORIGENES = ['https://francosantillan.com', 'http://localhost:4321'];
const DIAS = ['mie30', 'jue31', 'vie1', 'sab2', 'dom3'];
// Comidas que se hacen juntos cada día: la división pesa por esto (igual que en compras.ts).
const COMIDAS = { mie30: 1, jue31: 3, vie1: 3, sab2: 3, dom3: 1 };
const ID_RE = /^[a-z0-9-]{1,40}$/;
const MAX_PERSONAS = 40;
const FALLOS_MAX = 2; // el primero y un reintento
const BLOQUEO_MIN = 60;
const LUGARES = ['carniceria', 'panaderia', 'verduleria', 'distribuidora', 'bebidas', 'super', 'casa']; // casa: lo que no se compra
const MAX_GASTOS = 300;
const MAX_MONTO = 50_000_000;
const MAX_ITEMS = 400;
const MAX_PERSONAS_DIVISION = 30;
const TIPOS = ['comida', 'alcohol'];
// Quiénes pueden cambiar la lista: secret EDITORES, nombres separados por coma (se comparan como en clave()).
// No es una contraseña: es para que el resto no la toque sin querer.
function esEditor(env, nombre) {
  const lista = (env.EDITORES || '').split(',').map(clave).filter(Boolean);
  return !!nombre && lista.includes(clave(nombre));
}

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

function registro(env, quien, accion, objeto, lugar, antes, despues) {
  return env.DB.prepare('INSERT INTO cambios (quien, accion, objeto, lugar, antes, despues, creado) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(quien, accion, objeto, lugar, antes ? JSON.stringify(antes) : '', despues ? JSON.stringify(despues) : '', new Date().toISOString());
}

async function compras(req, env, ruta, origin, url) {
  if (ruta === '/compras/cambios' && req.method === 'GET') {
    const claveCambios = req.headers.get('X-Clave-Cambios') || '';
    if (!env.CLAVE_CAMBIOS || claveCambios !== env.CLAVE_CAMBIOS) {
      const quedan = await fallo(env, await huella(req, env));
      return json({ error: quedan ? 'Clave incorrecta. Te queda 1 intento.' : textoBloqueo(BLOQUEO_MIN), motivo: quedan ? 'clave' : 'bloqueado' }, quedan ? 403 : 429, origin);
    }
    await env.DB.prepare('DELETE FROM intentos WHERE id = ?1').bind(await huella(req, env)).run();
    const { results } = await env.DB.prepare('SELECT id, quien, accion, objeto, lugar, antes, despues, creado FROM cambios ORDER BY creado DESC, id DESC LIMIT 500').all();
    const cambios = results.map((c) => ({ ...c, antes: c.antes ? JSON.parse(c.antes) : null, despues: c.despues ? JSON.parse(c.despues) : null }));
    return json({ cambios }, 200, origin);
  }
  if (ruta === '/compras' && req.method === 'GET') {
    const [items, gastos, personas, llevos] = await env.DB.batch([
      env.DB.prepare('SELECT id, lugar, grupo, nombre, cantidad, detalle, sabado, hecho, quien, compra FROM compras WHERE borrado = 0 ORDER BY lugar, orden'),
      env.DB.prepare('SELECT id, lugar, nombre, monto, nota, tipo, creado FROM gastos ORDER BY id'),
      env.DB.prepare('SELECT nombre, comida, alcohol, dias FROM personas ORDER BY orden, nombre'),
      env.DB.prepare('SELECT item, quien, cant, texto, alcanza FROM llevos ORDER BY creado'),
    ]);
    const editor = esEditor(env, limpiar(url.searchParams.get('yo'), 40));
    // Qué días va cada uno lo ven solo quienes editan; al resto le llega cuántas comidas está, que es lo que usa la división.
    const lista = personas.results.map((p) => {
      const dias = JSON.parse(p.dias);
      return editor ? { ...p, dias } : { nombre: p.nombre, comida: p.comida, alcohol: p.alcohol, peso: dias.reduce((t, d) => t + (COMIDAS[d] || 0), 0) };
    });
    return json({ items: items.results, gastos: gastos.results, personas: lista, llevos: llevos.results, editor }, 200, origin);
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

  if (ruta === '/compras/llevar') {
    // Varias personas pueden llevar la misma cosa, cada una con su cantidad (tabla llevos).
    // cant: número que se descuenta de la cantidad de la lista; si la lista no tiene un número, texto libre y alcanza.
    if (typeof body.id !== 'string' || !ID_RE.test(body.id) || typeof body.llevo !== 'boolean') return json({ error: 'datos inválidos' }, 400, origin);
    const nombre = limpiar(body.nombre, 40);
    if (!nombre) return json({ error: 'Primero poné tu nombre arriba.' }, 400, origin);
    const de = body.quien === undefined ? nombre : limpiar(body.quien, 40);
    if (!de) return json({ error: 'datos inválidos' }, 400, origin);
    if (clave(de) !== clave(nombre) && !esEditor(env, nombre)) return json({ error: `Lo anotó ${de}: que lo cambie esa persona.` }, 403, origin);
    const item = await env.DB.prepare('SELECT lugar, nombre FROM compras WHERE id = ?1 AND borrado = 0').bind(body.id).first();
    if (!item) return json({ error: 'ítem inexistente' }, 404, origin);
    const previo = await env.DB.prepare('SELECT quien, cant, texto, alcanza FROM llevos WHERE item = ?1 AND clave = ?2').bind(body.id, clave(de)).first();
    const antes = previo ? { item: item.nombre, llevo: previo.quien, cantidad: previo.texto, cant: previo.cant, alcanza: previo.cant === null ? !!previo.alcanza : null } : null;
    if (!body.llevo) {
      if (!previo) return json({ ok: true }, 200, origin);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM llevos WHERE item = ?1 AND clave = ?2').bind(body.id, clave(de)),
        registro(env, nombre, 'no-llevar', body.id, item.lugar, antes, null),
      ]);
      return json({ ok: true }, 200, origin);
    }
    let cant = null;
    if (body.cant !== undefined && body.cant !== null) {
      cant = Number(body.cant);
      if (!Number.isFinite(cant) || cant <= 0 || cant > 100000) return json({ error: 'cantidad inválida' }, 400, origin);
    }
    // Una página vieja manda "cantidad" en vez de "texto".
    const texto = limpiar(body.texto ?? body.cantidad, 30);
    const alcanza = cant === null ? body.alcanza !== false : null;
    if (!previo) {
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM llevos WHERE item = ?1').bind(body.id).first();
      if (n >= 20) return json({ error: 'ya hay demasiados anotados en esto' }, 409, origin);
    }
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO llevos (item, clave, quien, cant, texto, alcanza, creado) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(item, clave) DO UPDATE SET quien = ?3, cant = ?4, texto = ?5, alcanza = ?6`,
      ).bind(body.id, clave(de), de, cant, texto, alcanza ? 1 : 0, ahora),
      registro(env, nombre, 'llevar', body.id, item.lugar, antes, { item: item.nombre, llevo: de, cantidad: texto, cant, alcanza }),
    ]);
    return json({ ok: true }, 200, origin);
  }

  if (ruta === '/compras/comprar') {
    // Quién se anota para comprarlo (todavía no lo compró: eso es tachar). Lo saca esa persona o EDITORES.
    if (typeof body.id !== 'string' || !ID_RE.test(body.id) || typeof body.compro !== 'boolean') return json({ error: 'datos inválidos' }, 400, origin);
    const nombre = limpiar(body.nombre, 40);
    if (!nombre) return json({ error: 'Primero poné tu nombre arriba.' }, 400, origin);
    const item = await env.DB.prepare('SELECT lugar, nombre, compra FROM compras WHERE id = ?1 AND borrado = 0').bind(body.id).first();
    if (!item) return json({ error: 'ítem inexistente' }, 404, origin);
    const ajeno = item.compra && clave(item.compra) !== clave(nombre);
    if (ajeno && !esEditor(env, nombre)) return json({ error: `Ya lo compra ${item.compra}.` }, 409, origin);
    const nuevo = body.compro ? nombre : '';
    if (nuevo === item.compra) return json({ ok: true }, 200, origin);
    await env.DB.batch([
      env.DB.prepare('UPDATE compras SET compra = ?1, actualizado = ?2 WHERE id = ?3').bind(nuevo, ahora, body.id),
      registro(env, nombre, body.compro ? 'comprar' : 'no-comprar', body.id, item.lugar, item.compra ? { item: item.nombre, compra: item.compra } : null, body.compro ? { item: item.nombre, compra: nuevo } : null),
    ]);
    return json({ ok: true }, 200, origin);
  }

  if (ruta === '/compras/gasto') {
    const nombre = limpiar(body.nombre, 40);
    const monto = Number(body.monto);
    if (!LUGARES.includes(body.lugar)) return json({ error: 'lugar inválido' }, 400, origin);
    if (!nombre) return json({ error: 'falta el nombre' }, 400, origin);
    if (!Number.isInteger(monto) || monto <= 0 || monto > MAX_MONTO) return json({ error: 'monto inválido' }, 400, origin);
    const tipo = body.tipo ?? 'comida';
    if (!TIPOS.includes(tipo)) return json({ error: 'tipo inválido' }, 400, origin);
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM gastos').first();
    if (n >= MAX_GASTOS) return json({ error: 'ya hay demasiados gastos cargados' }, 409, origin);
    await env.DB.prepare('INSERT INTO gastos (lugar, nombre, monto, nota, tipo, creado) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(body.lugar, nombre, monto, limpiar(body.nota, 80), tipo, ahora).run();
    return json({ ok: true }, 200, origin);
  }

  if (['/compras/editar', '/compras/agregar', '/compras/quitar', '/compras/persona'].includes(ruta)) {
    const editor = limpiar(body.nombre, 40);
    if (!esEditor(env, editor)) return json({ error: 'no podés cambiar la lista' }, 403, origin);
    const item = limpiar(body.item, 80);
    const cantidad = limpiar(body.cantidad, 30);
    const detalle = limpiar(body.detalle, 80);

    if (ruta === '/compras/persona') {
      const persona = limpiar(body.persona, 40);
      if (!persona || typeof body.comida !== 'boolean' || typeof body.alcohol !== 'boolean') return json({ error: 'datos inválidos' }, 400, origin);
      const dias = body.dias ?? DIAS;
      if (!Array.isArray(dias) || !dias.every((d) => DIAS.includes(d))) return json({ error: 'días inválidos' }, 400, origin);
      const diasJson = JSON.stringify(DIAS.filter((d) => dias.includes(d)));
      const existe = await env.DB.prepare('SELECT 1 FROM personas WHERE clave = ?1').bind(clave(persona)).first();
      if (!existe) {
        const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM personas').first();
        if (n >= MAX_PERSONAS_DIVISION) return json({ error: 'ya hay demasiadas personas' }, 409, origin);
      }
      const previa = await env.DB.prepare('SELECT nombre, comida, alcohol, dias FROM personas WHERE clave = ?1').bind(clave(persona)).first();
      const nueva = { nombre: previa?.nombre ?? persona, comida: body.comida ? 1 : 0, alcohol: body.alcohol ? 1 : 0, dias: JSON.parse(diasJson) };
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO personas (clave, nombre, comida, alcohol, dias, orden) VALUES (?1, ?2, ?3, ?4, ?5, 99)
           ON CONFLICT(clave) DO UPDATE SET comida = ?3, alcohol = ?4, dias = ?5`,
        ).bind(clave(persona), persona, nueva.comida, nueva.alcohol, diasJson),
        registro(env, editor, 'persona', nueva.nombre, '', previa ? { ...previa, dias: JSON.parse(previa.dias) } : null, nueva),
      ]);
      return json({ ok: true }, 200, origin);
    }

    if (ruta === '/compras/agregar') {
      if (!LUGARES.includes(body.lugar)) return json({ error: 'lugar inválido' }, 400, origin);
      if (!item) return json({ error: 'falta qué comprar' }, 400, origin);
      const grupo = limpiar(body.grupo, 40);
      const { n, max } = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(orden), 0) AS max FROM compras WHERE lugar = ?1').bind(body.lugar).first();
      if (n >= MAX_ITEMS) return json({ error: 'la lista ya es demasiado larga' }, 409, origin);
      const id = `${body.lugar}-${max + 1}`;
      await env.DB.batch([
        env.DB.prepare('INSERT INTO compras (id, lugar, grupo, nombre, cantidad, detalle, orden, editor, actualizado) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
          .bind(id, body.lugar, grupo, item, cantidad, detalle, max + 1, editor, ahora),
        registro(env, editor, 'agregar', id, body.lugar, null, { nombre: item, cantidad, detalle }),
      ]);
      return json({ ok: true, id }, 200, origin);
    }

    if (typeof body.id !== 'string' || !ID_RE.test(body.id)) return json({ error: 'datos inválidos' }, 400, origin);
    const previo = await env.DB.prepare('SELECT lugar, nombre, cantidad, detalle FROM compras WHERE id = ?1 AND borrado = 0').bind(body.id).first();
    if (!previo) return json({ error: 'ítem inexistente' }, 404, origin);
    const antes = { nombre: previo.nombre, cantidad: previo.cantidad, detalle: previo.detalle };
    if (ruta === '/compras/quitar') {
      await env.DB.batch([
        env.DB.prepare('UPDATE compras SET borrado = 1, editor = ?1, actualizado = ?2 WHERE id = ?3').bind(editor, ahora, body.id),
        registro(env, editor, 'quitar', body.id, previo.lugar, antes, null),
      ]);
      return json({ ok: true }, 200, origin);
    }
    if (!item) return json({ error: 'falta qué comprar' }, 400, origin);
    // Una página vieja no manda detalle: entonces se deja el que estaba.
    const despues = { nombre: item, cantidad, detalle: body.detalle === undefined ? previo.detalle : detalle };
    if (despues.nombre === antes.nombre && despues.cantidad === antes.cantidad && despues.detalle === antes.detalle) return json({ ok: true }, 200, origin);
    await env.DB.batch([
      env.DB.prepare('UPDATE compras SET nombre = ?1, cantidad = ?2, detalle = ?3, editor = ?4, actualizado = ?5 WHERE id = ?6')
        .bind(despues.nombre, despues.cantidad, despues.detalle, editor, ahora, body.id),
      registro(env, editor, 'editar', body.id, previo.lugar, antes, despues),
    ]);
    return json({ ok: true }, 200, origin);
  }

  if (ruta === '/compras/borrar') {
    const editor = limpiar(body.nombre, 40);
    if (!esEditor(env, editor)) return json({ error: 'solo quien edita la lista puede borrar gastos' }, 403, origin);
    if (!Number.isInteger(body.id)) return json({ error: 'datos inválidos' }, 400, origin);
    const g = await env.DB.prepare('SELECT lugar, nombre, monto, nota, tipo FROM gastos WHERE id = ?1').bind(body.id).first();
    if (!g) return json({ ok: true }, 200, origin);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM gastos WHERE id = ?1').bind(body.id),
      registro(env, editor, 'borrar-gasto', String(body.id), g.lugar, g, null),
    ]);
    return json({ ok: true }, 200, origin);
  }
  return json({ error: 'no encontrado' }, 404, origin);
}

function cors(origin) {
  const h = { Vary: 'Origin' };
  if (ORIGENES.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Content-Type, X-Codigo, X-Clave-Cambios';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(data, status, origin, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin), ...extra },
  });
}

// Dónde ubica Cloudflare a quien pide, ej. "AR-X" y "Cordoba".
function ubicacion(req) {
  const cf = req.cf || {};
  return { codigo: `${cf.country || '?'}-${cf.regionCode || '?'}`, nombre: cf.region || cf.country || 'un lugar desconocido' };
}

// SOLO_REGION es una lista separada por comas: "AR-X" es una región (Córdoba) y "AR" todo el país.
function permitido(lista, codigo) {
  return lista.split(',').map(x => x.trim().toUpperCase()).filter(Boolean)
    .some(x => x === codigo || (x.length === 2 && codigo.startsWith(`${x}-`)));
}

// La IP no se guarda tal cual: solo un hash.
async function huella(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || 'sin-ip';
  const datos = new TextEncoder().encode(`${env.CODIGO}|${ip}`);
  const h = await crypto.subtle.digest('SHA-256', datos);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// Devuelve los minutos de bloqueo que faltan (0 = no está bloqueado) y si hay fallos anotados.
async function bloqueado(env, id) {
  const r = await env.DB.prepare('SELECT fallos, hasta FROM intentos WHERE id = ?1').bind(id).first();
  if (!r) return { min: 0, anotado: false };
  const faltan = r.hasta ? Math.ceil((Date.parse(r.hasta) - Date.now()) / 60000) : 0;
  return { min: faltan > 0 ? faltan : 0, anotado: true };
}

// Suma un fallo; devuelve cuántos intentos le quedan (0 = quedó bloqueado).
async function fallo(env, id) {
  const r = await env.DB.prepare('SELECT fallos, hasta FROM intentos WHERE id = ?1').bind(id).first();
  const vencido = r && r.hasta && Date.parse(r.hasta) <= Date.now();
  const fallos = (r && !vencido ? r.fallos : 0) + 1;
  const hasta = fallos >= FALLOS_MAX ? new Date(Date.now() + BLOQUEO_MIN * 60000).toISOString() : '';
  await env.DB.prepare(
    `INSERT INTO intentos (id, fallos, hasta, actualizado) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(id) DO UPDATE SET fallos = ?2, hasta = ?3, actualizado = ?4`,
  ).bind(id, fallos >= FALLOS_MAX ? 0 : fallos, hasta, new Date().toISOString()).run();
  return Math.max(0, FALLOS_MAX - fallos);
}

function textoBloqueo(min) {
  return `Demasiados intentos con un código equivocado. Probá de nuevo en ${min} minuto${min === 1 ? '' : 's'}.`;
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
    const esMenu = url.pathname === '/menu';
    if (!t && !esCompras && !esMenu) return json({ error: 'no encontrado' }, 404, origin);

    const donde = ubicacion(req);
    const lugar = { 'X-Ubicacion': donde.codigo };
    if (env.SOLO_REGION && !permitido(env.SOLO_REGION, donde.codigo)) {
      return json({ error: `Esta página no funciona desde donde estás: tu conexión aparece en ${donde.nombre}.`, motivo: 'ubicacion' }, 403, origin, lugar);
    }

    const id = await huella(req, env);
    const { min, anotado } = await bloqueado(env, id);
    if (min) return json({ error: textoBloqueo(min), motivo: 'bloqueado' }, 429, origin, lugar);

    const codigo = (req.headers.get('X-Codigo') || '').trim().toLowerCase();
    if (env.CODIGO_VIEJO && codigo === env.CODIGO_VIEJO) {
      return json({ error: 'El código cambió. Pedile el nuevo a Franco.', motivo: 'codigo-viejo' }, 401, origin, lugar);
    }
    if (!env.CODIGO || codigo !== env.CODIGO) {
      const quedan = await fallo(env, id);
      return quedan
        ? json({ error: 'Código incorrecto. Te queda 1 intento.', motivo: 'codigo' }, 401, origin, lugar)
        : json({ error: textoBloqueo(BLOQUEO_MIN), motivo: 'bloqueado' }, 429, origin, lugar);
    }
    // Acertó: se olvida el fallo anterior (la clave del registro se cuenta aparte, más abajo).
    if (anotado && url.pathname !== '/compras/cambios') await env.DB.prepare('DELETE FROM intentos WHERE id = ?1').bind(id).run();

    if (esCompras) return compras(req, env, url.pathname, origin, url);
    if (esMenu) {
      if (req.method !== 'GET') return json({ error: 'método no permitido' }, 405, origin);
      const fila = await env.DB.prepare("SELECT contenido FROM textos WHERE id = 'menu'").first();
      return json(fila ? JSON.parse(fila.contenido) : { dias: [] }, 200, origin);
    }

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
