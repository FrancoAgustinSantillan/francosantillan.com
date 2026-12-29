// Piezas que comparten /ridis (comidas) y /ridis/bebidas.

export const CLAVE_CODIGO = 'ridis-codigo';
export const CLAVE_NOMBRE = 'ridis-nombre';

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// "  María  José " y "maria jose" son la misma persona.
export const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function el(tag: string, props: Record<string, string> = {}, ...hijos: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...hijos); // los textos entran como texto, nunca como HTML
  return e;
}

export function crearApi(base: string, ruta: string, codigo: () => string) {
  return async function api(metodo: 'GET' | 'POST', body?: unknown) {
    const r = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { 'X-Codigo': codigo(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Error ${r.status}`), { status: r.status, motivo: data.motivo });
    return data;
  };
}

// Texto para el error al entrar: el del servidor si es de acceso (código, bloqueo, ubicación), si no, de conexión.
export function textoAcceso(e: any) {
  return [401, 403, 429].includes(e?.status) && e.message ? e.message : 'No se pudo conectar. Probá de nuevo en un rato.';
}

// El camino de arriba: avanzar(0..100) mueve al viajero hasta la casa.
export function crearCamino() {
  const camino = document.getElementById('camino') as unknown as SVGPathElement;
  const recorrido = document.getElementById('recorrido') as unknown as SVGPathElement;
  const viajero = document.getElementById('viajero') as unknown as SVGGElement;
  let actual = 0;
  function avanzar(meta: number) {
    const largo = camino.getTotalLength();
    const desde = actual;
    const t0 = performance.now();
    const anim = (t: number) => {
      const k = Math.min(1, (t - t0) / 700);
      const v = desde + (meta - desde) * (1 - Math.pow(1 - k, 3));
      const p = camino.getPointAtLength((v / 100) * largo);
      viajero.setAttribute('transform', `translate(${p.x} ${p.y})`);
      recorrido.setAttribute('stroke-dashoffset', String(100 - v));
      if (k < 1) requestAnimationFrame(anim);
      else actual = meta;
    };
    requestAnimationFrame(anim);
    document.querySelector('.escena')!.classList.toggle('llegaste', meta >= 100);
  }
  function textoFaltan(n: number) {
    $('faltan').textContent = n <= 0 ? '¡Llegaste a la casa!' : n === 1 ? 'Te falta 1 paso para llegar a la casa' : `Te faltan ${n} pasos para llegar a la casa`;
  }
  return { avanzar, textoFaltan };
}

export function barra(etiqueta: string, n: number, max: number, detalle: string) {
  const pct = max ? Math.round((n / max) * 100) : 0;
  return el('li', {},
    el('div', { class: 'barra-fila' }, el('span', {}, etiqueta), el('b', {}, String(n))),
    el('div', { class: 'barra' }, el('span', { style: `width:${pct}%` })),
    el('div', { class: 'detalle' }, detalle),
  );
}

// Lista ordenada por votos; los 3 primeros con votos van en verde.
export function ranking(opciones: { id: string; nombre: string }[], quienes: (id: string) => string[]) {
  const filas = opciones.map((o) => ({ ...o, quienes: quienes(o.id) })).sort((a, b) => b.quienes.length - a.quienes.length);
  const max = Math.max(1, ...filas.map((f) => f.quienes.length));
  const ul = el('ul', { class: 'barras' });
  filas.forEach((f, i) => {
    const li = barra(f.nombre, f.quienes.length, max, f.quienes.join(', ') || 'Sin votos');
    if (i < 3 && f.quienes.length) li.classList.add('top');
    ul.append(li);
  });
  return ul;
}
