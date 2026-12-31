// /ridis/menu: el menú de cada día con las recetas. Se lee del Worker con el código del grupo.
import { $, el, crearApi, crearCamino, textoAcceso, CLAVE_CODIGO } from './ridis';

type Comida = { momento: string; plato: string; que: string[]; pasos: string[]; notas: string[]; ariana?: { texto: string; pasos: string[] } };
type Dia = { id: string; nombre: string; fecha: string; comidas: Comida[] };
type Menu = { dias: Dia[]; extras?: { titulo: string; pasos: string[] }[] };

// La fecha de hoy en Argentina, como AAAA-MM-DD.
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());

function lista(tag: 'ul' | 'ol', items: string[], clase = '') {
  return el(tag, clase ? { class: clase } : {}, ...items.map((t) => el('li', {}, t)));
}

function comida(c: Comida) {
  const partes: Node[] = [];
  if (c.que.length) partes.push(el('h3', { class: 'subtitulo' }, 'Qué lleva'), lista('ul', c.que, 'receta-que'));
  if (c.pasos.length) partes.push(el('h3', { class: 'subtitulo' }, 'Paso a paso'), lista('ol', c.pasos, 'receta-pasos'));
  for (const n of c.notas) partes.push(el('p', { class: 'ayuda' }, n));
  if (c.ariana) {
    const caja = el('div', { class: 'receta-ariana' }, el('b', {}, 'Ariana: '), c.ariana.texto);
    if (c.ariana.pasos.length) caja.append(lista('ol', c.ariana.pasos, 'receta-pasos'));
    partes.push(caja);
  }
  const vacia = !partes.length;
  const d = el('details', { class: 'desplegable receta' },
    el('summary', {}, el('span', {}, el('span', { class: 'receta-momento' }, c.momento), ' ', c.plato), el('span', { class: 'info' }, c.pasos.length ? 'con receta' : '')),
    el('div', { class: 'contenido' }, ...(vacia ? [el('p', { class: 'ayuda' }, 'Nada para preparar.')] : partes)));
  return d;
}

export function iniciarMenu(cfg: { api: string }) {
  let codigo = localStorage.getItem(CLAVE_CODIGO) || '';
  const { avanzar } = crearCamino();
  $('faltan').textContent = 'Menú del viaje';

  function pintar(m: Menu) {
    const h = hoy();
    const cont = $('menu');
    const nav = $('dias-nav');
    cont.replaceChildren();
    nav.replaceChildren();
    const actual = m.dias.find((d) => d.fecha === h) ?? m.dias.find((d) => d.fecha > h) ?? m.dias[m.dias.length - 1];
    m.dias.forEach((d, i) => {
      const esHoy = d.fecha === h;
      const pasado = d.fecha < h;
      nav.append(el('a', { href: `#${d.id}` }, esHoy ? `${d.nombre} (hoy)` : d.nombre));
      const sec = el('section', { id: d.id, class: `dia-menu${esHoy ? ' hoy' : ''}${pasado ? ' pasado' : ''}` },
        el('h2', { class: 'subtitulo' }, d.nombre, esHoy ? el('span', { class: 'badge' }, 'hoy') : ''));
      for (const c of d.comidas) {
        const det = comida(c);
        if (d === actual && d.comidas.length <= 3 && c.pasos.length) det.setAttribute('open', '');
        sec.append(det);
      }
      cont.append(sec);
      if (d === actual) avanzar(Math.round(((i + 1) / m.dias.length) * 100));
    });
    if (m.extras?.length) {
      const sec = el('section', { class: 'dia-menu' }, el('h2', { class: 'subtitulo' }, 'Extras'));
      for (const x of m.extras) sec.append(comida({ momento: '', plato: x.titulo, que: [], pasos: x.pasos, notas: [] }));
      cont.append(sec);
    }
    // Arranca en el día de hoy (salvo que venga a un día puntual).
    const destino = document.getElementById(location.hash.slice(1)) ?? (actual && actual !== m.dias[0] ? document.getElementById(actual.id) : null);
    destino?.scrollIntoView({ block: 'start' });
  }

  async function entrar() {
    try {
      const m: Menu = await crearApi(cfg.api, '/menu', () => codigo)('GET');
      localStorage.setItem(CLAVE_CODIGO, codigo);
      $('acceso').hidden = true;
      $('app').hidden = false;
      pintar(m);
    } catch (e: any) {
      localStorage.removeItem(CLAVE_CODIGO);
      $('acceso').hidden = false;
      const err = $('acceso-error');
      err.textContent = textoAcceso(e);
      err.hidden = false;
    }
  }

  $('acceso').addEventListener('submit', (ev) => {
    ev.preventDefault();
    codigo = $<HTMLInputElement>('codigo').value.trim().toLowerCase();
    entrar();
  });
  avanzar(0);
  if (codigo) {
    $('acceso').hidden = true;
    entrar();
  }
}
