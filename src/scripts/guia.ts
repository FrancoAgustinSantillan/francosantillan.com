// Guía paso a paso de /ridis/compras: ventanitas que señalan cada parte de la pantalla.
// Se muestra sola la primera vez en cada pantalla; se puede saltar, apagar del todo, o volver a ver desde el menú.
import { el } from './ridis';

export type Paso = {
  titulo: string;
  texto: string;
  donde?: string; // selector de lo que se señala; sin él (o si no está a la vista), la ventanita va al medio
  antes?: () => void; // p. ej. abrir un desplegable
};

const CLAVE = 'ridis-guia';
type Estado = { vistas: string[]; apagada: boolean };

function leer(): Estado {
  try {
    const e = JSON.parse(localStorage.getItem(CLAVE) || '{}');
    return { vistas: Array.isArray(e.vistas) ? e.vistas : [], apagada: !!e.apagada };
  } catch {
    return { vistas: [], apagada: false };
  }
}
const guardar = (e: Estado) => localStorage.setItem(CLAVE, JSON.stringify(e));

function visible(sel?: string) {
  if (!sel) return null;
  const n = document.querySelector<HTMLElement>(sel);
  if (!n || n.closest('[hidden]')) return null;
  const r = n.getBoundingClientRect();
  return r.width || r.height ? n : null;
}

// pantalla: 'resumen', 'lugar' o 'casa'. Devuelve abrir(), para el botón "Cómo se usa" del menú.
export function prepararGuia(pantalla: string, pasos: () => Paso[]) {
  let abierta: (() => void) | null = null;

  function abrir() {
    abierta?.();
    const lista = pasos().filter((p) => !p.donde || document.querySelector(p.donde));
    if (!lista.length) return;
    let n = 0;
    const antesFoco = document.activeElement as HTMLElement | null;

    const capa = el('div', { class: 'guia-capa' });
    const foco = el('div', { class: 'guia-foco', 'aria-hidden': 'true' });
    const titulo = el('h2', { id: 'guia-titulo', class: 'guia-titulo' });
    const texto = el('p', { class: 'guia-texto' });
    const cuenta = el('span', { class: 'guia-cuenta' });
    const atras = el('button', { type: 'button', class: 'secundario' }, 'Atrás');
    const sig = el('button', { type: 'button' }, 'Siguiente');
    const saltar = el('button', { type: 'button', class: 'link' }, 'Saltar');
    const apagar = el('button', { type: 'button', class: 'link guia-apagar' }, 'No mostrar más guías');
    const tarjeta = el('div', { class: 'guia', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'guia-titulo' },
      el('div', { class: 'guia-arriba' }, cuenta, saltar),
      titulo, texto,
      el('div', { class: 'guia-botones' }, atras, sig),
      apagar);
    document.body.append(capa, foco, tarjeta);

    const ubicar = () => {
      const blanco = visible(lista[n].donde);
      if (!blanco) {
        foco.hidden = true;
        tarjeta.dataset.lugar = 'medio';
        return;
      }
      const r = blanco.getBoundingClientRect();
      const m = 6;
      foco.hidden = false;
      Object.assign(foco.style, { top: `${r.top - m}px`, left: `${r.left - m}px`, width: `${r.width + m * 2}px`, height: `${r.height + m * 2}px` });
      // La ventanita va del lado de la pantalla donde no está lo que se señala.
      tarjeta.dataset.lugar = r.top + r.height / 2 < innerHeight / 2 ? 'abajo' : 'arriba';
    };

    const mostrar = () => {
      const p = lista[n];
      p.antes?.();
      cuenta.textContent = `${n + 1} de ${lista.length}`;
      titulo.textContent = p.titulo;
      texto.textContent = p.texto;
      atras.hidden = n === 0;
      sig.textContent = n === lista.length - 1 ? 'Listo' : 'Siguiente';
      const blanco = visible(p.donde);
      if (blanco) {
        const r = blanco.getBoundingClientRect();
        // Lo alto (un desplegable abierto) se muestra desde arriba; lo chico, en el medio.
        blanco.scrollIntoView({ block: r.height > innerHeight * 0.5 ? 'start' : 'center' });
      }
      ubicar();
      sig.focus({ preventScroll: true });
    };

    const cerrar = () => {
      capa.remove();
      foco.remove();
      tarjeta.remove();
      removeEventListener('scroll', ubicar, true);
      removeEventListener('resize', ubicar);
      document.removeEventListener('keydown', teclas, true);
      abierta = null;
      antesFoco?.focus?.({ preventScroll: true });
    };
    const teclas = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { ev.preventDefault(); cerrar(); }
      if (ev.key === 'Tab') {
        // El foco queda dentro de la ventanita mientras está abierta.
        const botones = [...tarjeta.querySelectorAll<HTMLElement>('button:not([hidden])')];
        const i = botones.indexOf(document.activeElement as HTMLElement);
        const j = ev.shiftKey ? (i <= 0 ? botones.length - 1 : i - 1) : (i + 1) % botones.length;
        ev.preventDefault();
        botones[j].focus();
      }
    };

    sig.addEventListener('click', () => (n === lista.length - 1 ? cerrar() : (n++, mostrar())));
    atras.addEventListener('click', () => { if (n > 0) { n--; mostrar(); } });
    saltar.addEventListener('click', cerrar);
    apagar.addEventListener('click', () => {
      guardar({ ...leer(), apagada: true });
      cerrar();
    });
    addEventListener('scroll', ubicar, true);
    addEventListener('resize', ubicar);
    document.addEventListener('keydown', teclas, true);
    abierta = cerrar;
    // Ya la vio: sola no vuelve a salir aunque la deje por la mitad (queda en "Cómo se usa").
    const e = leer();
    if (!e.vistas.includes(pantalla)) guardar({ ...e, vistas: [...e.vistas, pantalla] });
    mostrar();
  }

  // El botón "Cómo se usa" del menú: abre la guía de esta pantalla aunque se hayan apagado.
  for (const b of document.querySelectorAll<HTMLElement>('[data-abrir-guia]')) {
    b.hidden = false;
    b.addEventListener('click', () => {
      guardar({ ...leer(), apagada: false });
      abrir();
    });
  }

  return {
    abrir,
    // La primera vez que se entra a esta pantalla (si no se apagaron las guías).
    alEntrar() {
      const e = leer();
      if (!e.apagada && !e.vistas.includes(pantalla)) setTimeout(abrir, 400);
    },
  };
}
