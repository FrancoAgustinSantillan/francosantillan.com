// Lista de compras de /ridis/compras: tachar ítems y sumar lo gastado, compartido entre todos.
import { $, el, crearApi, crearCamino, CLAVE_CODIGO, CLAVE_NOMBRE } from './ridis';

type Item = { id: string; lugar: string; grupo: string; nombre: string; cantidad: string; sabado: number; hecho: number; quien: string };
type Gasto = { id: number; lugar: string; nombre: string; monto: number; nota: string; creado: string };
type Lugar = { id: string; nombre: string; detalle: string };
type Config = { api: string; lugar: string | null; lugares: Lugar[] };

const pesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const plata = (n: number) => pesos.format(n);

// "$ 12.500", "12500" y "12.500,50" valen; los puntos son de miles.
function leerMonto(texto: string) {
  const limpio = texto.replace(/[$\s.]/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(limpio)) return NaN;
  return Math.round(Number(limpio));
}

export function iniciar(cfg: Config) {
  let codigo = localStorage.getItem(CLAVE_CODIGO) || '';
  let items: Item[] = [];
  let gastos: Gasto[] = [];
  let ocupado = false;
  let firma = '';
  let puedeEditar = false;
  let editando = false; // mientras se edita un ítem no se rearma la lista
  let vuelta = 0; // descarta respuestas viejas que llegan después de un cambio
  const yo = () => localStorage.getItem(CLAVE_NOMBRE) || '';
  const { avanzar } = crearCamino();
  const nombreLugar = (id: string) => cfg.lugares.find((l) => l.id === id)?.nombre ?? id;
  const sumar = (gs: Gasto[]) => gs.reduce((t, g) => t + g.monto, 0);

  async function cargar() {
    const mia = ++vuelta;
    const data = await crearApi(cfg.api, `/compras?yo=${encodeURIComponent(yo())}`, () => codigo)('GET');
    if (mia !== vuelta) return;
    items = data.items;
    gastos = data.gastos;
    puedeEditar = !!data.editor;
  }

  // Quién sos: para anotar quién tachó y quién pagó.
  function pintarYo() {
    const caja = $('yo');
    caja.replaceChildren();
    const nombre = yo();
    if (nombre && !caja.dataset.cambiando) {
      const cambiar = el('button', { type: 'button', class: 'link' }, 'Cambiar');
      cambiar.addEventListener('click', () => { caja.dataset.cambiando = '1'; pintarYo(); });
      caja.append(el('span', {}, 'Estás como ', el('b', {}, nombre), puedeEditar ? ' · podés editar la lista' : ''), ' ', cambiar);
      return;
    }
    const input = el('input', { id: 'yo-nombre', maxlength: '40', autocomplete: 'given-name', placeholder: 'Tu nombre' }) as HTMLInputElement;
    input.value = nombre;
    const ok = el('button', { type: 'submit' }, 'Listo');
    const form = el('form', { class: 'fila' }, input, ok);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      localStorage.setItem(CLAVE_NOMBRE, v);
      delete caja.dataset.cambiando;
      if (cfg.lugar) $<HTMLInputElement>('g-nombre').value = v;
      await refrescar(true);
      pintarYo();
    });
    caja.append(el('label', { for: 'yo-nombre' }, '¿Quién sos?'), form);
  }

  function progreso(lista: Item[]) {
    const hechos = lista.filter((i) => i.hecho).length;
    const faltan = lista.length - hechos;
    avanzar(lista.length ? (hechos / lista.length) * 100 : 0);
    $('faltan').textContent = !lista.length ? 'Cargando…' : faltan === 0 ? '¡Está todo!' : faltan === 1 ? 'Falta 1 cosa' : `Faltan ${faltan} cosas`;
    return { hechos, faltan };
  }

  // ---------- Página de un lugar ----------

  function filaItem(i: Item) {
    const caja = el('input', { type: 'checkbox', 'data-id': i.id }) as HTMLInputElement;
    caja.addEventListener('change', () => tachar(i.id, caja.checked));
    const nombre = el('span', { class: 'nombre' }, i.nombre);
    if (i.sabado) nombre.append(' ', el('span', { class: 'badge confirmar', title: 'Se puede comprar el sábado 2 en el pueblo' }, 'sábado'));
    const li = el('li', { 'data-id': i.id },
      el('label', { class: 'item' }, caja, nombre, el('span', { class: 'cant' }, i.cantidad), el('span', { class: 'quien' })),
    );
    if (puedeEditar) {
      const editar = el('button', { type: 'button', class: 'link editar', 'aria-label': `Editar ${i.nombre}` }, 'Editar');
      editar.addEventListener('click', () => formEditar(li, i));
      li.classList.add('editable');
      li.append(editar);
    }
    return li;
  }

  function campos(item = '', cantidad = '') {
    const nombre = el('input', { maxlength: '80', placeholder: 'Qué comprar', 'aria-label': 'Qué comprar' }) as HTMLInputElement;
    const cant = el('input', { maxlength: '30', placeholder: 'Cantidad', 'aria-label': 'Cantidad', class: 'cant-input' }) as HTMLInputElement;
    nombre.value = item;
    cant.value = cantidad;
    return { nombre, cant };
  }

  function formEditar(li: HTMLElement, i: Item) {
    editando = true;
    const { nombre, cant } = campos(i.nombre, i.cantidad);
    const guardar = el('button', { type: 'submit' }, 'Guardar');
    const quitar = el('button', { type: 'button', class: 'secundario' }, 'Quitar');
    const cancelar = el('button', { type: 'button', class: 'link' }, 'Cancelar');
    const form = el('form', { class: 'editar-item' }, el('div', { class: 'campos-item' }, nombre, cant), el('div', { class: 'fila' }, guardar, quitar, cancelar));
    li.replaceChildren(form);
    nombre.focus();
    const salir = () => { editando = false; firma = ''; pintarLista(); };
    cancelar.addEventListener('click', salir);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!nombre.value.trim()) return aviso('Poné qué comprar, o tocá Quitar.');
      await cambio('/compras/editar', { id: i.id, item: nombre.value, cantidad: cant.value }, salir);
    });
    quitar.addEventListener('click', async () => {
      if (!confirm(`¿Quitar “${i.nombre}” de la lista?`)) return;
      await cambio('/compras/quitar', { id: i.id }, salir);
    });
  }

  function formAgregar(grupo: string) {
    const { nombre, cant } = campos();
    const form = el('form', { class: 'agregar-item' }, el('div', { class: 'campos-item' }, nombre, cant), el('button', { type: 'submit', class: 'secundario' }, grupo ? `Agregar a ${grupo}` : 'Agregar'));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!nombre.value.trim()) return aviso('Poné qué comprar.');
      await cambio('/compras/agregar', { lugar: cfg.lugar, grupo, item: nombre.value, cantidad: cant.value }, () => {
        nombre.value = cant.value = '';
        nombre.blur();
        cant.blur();
        firma = '';
        pintarLista();
      });
    });
    return form;
  }

  async function cambio(ruta: string, body: Record<string, unknown>, despues: () => void) {
    try {
      await apiRuta(ruta, { ...body, nombre: yo() });
      await cargar();
      despues();
    } catch (e: any) {
      aviso(e.message || 'No se pudo guardar.');
    }
  }

  function armarLista() {
    const contenedor = $('lista');
    contenedor.replaceChildren();
    const mios = items.filter((i) => i.lugar === cfg.lugar);
    const grupos = [...new Set(mios.map((i) => i.grupo))];
    if (!grupos.length) grupos.push('');
    for (const g of grupos) {
      if (g) contenedor.append(el('h2', { class: 'grupo-compra' }, g));
      const ul = el('ul', { class: 'compras' });
      for (const i of mios.filter((x) => x.grupo === g)) ul.append(filaItem(i));
      contenedor.append(ul);
      if (puedeEditar) contenedor.append(formAgregar(g));
    }
    if (mios.some((i) => i.sabado)) contenedor.append(el('p', { class: 'ayuda' }, 'Lo marcado “sábado” se puede comprar el sábado 2 en el pueblo, si no se consigue antes. El 1 de enero está todo cerrado.'));
  }

  function pintarLista() {
    // Se rearma solo si cambió la lista (o quién puede editar); si no, se actualiza lo tachado.
    const nueva = JSON.stringify([puedeEditar, items.filter((i) => i.lugar === cfg.lugar).map((i) => [i.id, i.nombre, i.cantidad])]);
    const escribiendo = [...document.querySelectorAll<HTMLInputElement>('.agregar-item input')].some((i) => i.value || i === document.activeElement);
    if (nueva !== firma && !editando && !escribiendo) {
      armarLista();
      firma = nueva;
    }
    for (const i of items.filter((x) => x.lugar === cfg.lugar)) {
      const li = document.querySelector<HTMLElement>(`li[data-id="${i.id}"]`);
      if (!li) continue;
      li.classList.toggle('hecho', !!i.hecho);
      li.querySelector<HTMLInputElement>('input')!.checked = !!i.hecho;
      li.querySelector('.quien')!.textContent = i.hecho && i.quien ? `✓ ${i.quien}` : '';
    }
    const mios = items.filter((i) => i.lugar === cfg.lugar);
    const { hechos } = progreso(mios);
    $('estado').textContent = `${hechos} de ${mios.length} comprados.`;
    pintarGastos();
  }

  function pintarGastos() {
    const mios = gastos.filter((g) => g.lugar === cfg.lugar);
    const ul = $('gastos-lista');
    ul.replaceChildren();
    for (const g of mios) {
      const borrar = el('button', { type: 'button', class: 'link borrar', 'aria-label': `Borrar el gasto de ${g.nombre}` }, 'Borrar');
      borrar.addEventListener('click', () => borrarGasto(g));
      ul.append(el('li', {},
        el('span', {}, el('b', {}, g.nombre), g.nota ? ` · ${g.nota}` : ''),
        el('span', { class: 'monto' }, plata(g.monto)),
        borrar,
      ));
    }
    $('gastos-total').textContent = mios.length ? `Total en ${nombreLugar(cfg.lugar!)}: ${plata(sumar(mios))}` : 'Todavía no se cargó ningún gasto acá.';
  }

  async function tachar(id: string, hecho: boolean) {
    const item = items.find((i) => i.id === id)!;
    const antes = { hecho: item.hecho, quien: item.quien };
    const nombre = yo() || $<HTMLInputElement>('g-nombre').value.trim();
    item.hecho = hecho ? 1 : 0;
    item.quien = hecho ? nombre : '';
    pintarLista();
    try {
      await apiRuta('/compras/tachar', { id, hecho, nombre });
    } catch {
      Object.assign(item, antes);
      pintarLista();
      aviso('No se pudo guardar. Revisá la señal y probá de nuevo.');
    }
  }

  async function borrarGasto(g: Gasto) {
    if (!confirm(`¿Borrar el gasto de ${g.nombre} por ${plata(g.monto)}?`)) return;
    try {
      await apiRuta('/compras/borrar', { id: g.id });
      gastos = gastos.filter((x) => x.id !== g.id);
      pintarGastos();
    } catch {
      aviso('No se pudo borrar. Probá de nuevo.');
    }
  }

  const apiRuta = (ruta: string, body: unknown) => crearApi(cfg.api, ruta, () => codigo)('POST', body);

  function aviso(texto: string) {
    const a = $('aviso');
    a.textContent = texto;
    a.hidden = false;
    setTimeout(() => (a.hidden = true), 5000);
  }

  function prepararGasto() {
    const form = $<HTMLFormElement>('gasto');
    const yo = localStorage.getItem(CLAVE_NOMBRE);
    if (yo) $<HTMLInputElement>('g-nombre').value = yo;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('gasto-error');
      err.hidden = true;
      const nombre = $<HTMLInputElement>('g-nombre').value.trim();
      const monto = leerMonto($<HTMLInputElement>('g-monto').value);
      const nota = $<HTMLInputElement>('g-nota').value.trim();
      if (!nombre) return mostrarError(err, 'Poné quién pagó.');
      if (!(monto > 0)) return mostrarError(err, 'Poné el monto en pesos, por ejemplo 45.000.');
      const boton = form.querySelector('button')!;
      boton.disabled = true;
      try {
        await apiRuta('/compras/gasto', { lugar: cfg.lugar, nombre, monto, nota });
        localStorage.setItem(CLAVE_NOMBRE, nombre);
        $<HTMLInputElement>('g-monto').value = '';
        $<HTMLInputElement>('g-nota').value = '';
        await cargar();
        pintarLista();
      } catch (e: any) {
        mostrarError(err, e.message || 'No se pudo guardar.');
      } finally {
        boton.disabled = false;
      }
    });
  }

  function mostrarError(err: HTMLElement, texto: string) {
    err.textContent = texto;
    err.hidden = false;
  }

  // ---------- Resumen de todos los lugares ----------

  function pintarResumen() {
    progreso(items);
    const ul = $('lugares');
    ul.replaceChildren();
    for (const l of cfg.lugares) {
      const suyos = items.filter((i) => i.lugar === l.id);
      const hechos = suyos.filter((i) => i.hecho).length;
      const gastado = sumar(gastos.filter((g) => g.lugar === l.id));
      const pct = suyos.length ? Math.round((hechos / suyos.length) * 100) : 0;
      const li = el('li', {},
        el('a', { class: 'lugar', href: `/ridis/compras/${l.id}/` },
          el('div', { class: 'barra-fila' }, el('b', {}, l.nombre), el('span', {}, `${hechos}/${suyos.length}`)),
          el('div', { class: 'barra' }, el('span', { style: `width:${pct}%` })),
          el('div', { class: 'detalle' }, gastado ? `Gastado: ${plata(gastado)}` : l.detalle),
        ),
      );
      if (suyos.length && hechos === suyos.length) li.classList.add('top');
      ul.append(li);
    }
    $('total').textContent = plata(sumar(gastos));

    const porPersona = new Map<string, number>();
    for (const g of gastos) porPersona.set(g.nombre, (porPersona.get(g.nombre) || 0) + g.monto);
    const pp = $('por-persona');
    pp.replaceChildren();
    for (const [nombre, monto] of [...porPersona].sort((a, b) => b[1] - a[1])) {
      const lugaresSuyos = [...new Set(gastos.filter((g) => g.nombre === nombre).map((g) => nombreLugar(g.lugar)))];
      pp.append(el('li', {}, el('span', {}, el('b', {}, nombre), ` · ${lugaresSuyos.join(', ')}`), el('span', { class: 'monto' }, plata(monto))));
    }
    $('sin-gastos').hidden = gastos.length > 0;
  }

  // ---------- Arranque ----------

  const pintar = () => (cfg.lugar ? pintarLista() : pintarResumen());

  async function refrescar(forzar = false) {
    if ((ocupado && !forzar) || document.hidden || !codigo) return;
    ocupado = true;
    try {
      await cargar();
      pintar();
    } catch {
      // sin señal: se reintenta en la próxima vuelta
    } finally {
      ocupado = false;
    }
  }

  async function entrar() {
    try {
      await cargar();
      localStorage.setItem(CLAVE_CODIGO, codigo);
      $('acceso').hidden = true;
      $('app').hidden = false;
      pintar();
      pintarYo();
      setInterval(refrescar, 10000);
      document.addEventListener('visibilitychange', () => refrescar());
    } catch (e: any) {
      localStorage.removeItem(CLAVE_CODIGO);
      $('acceso').hidden = false;
      mostrarError($('acceso-error'), e.status === 401 ? 'Código incorrecto.' : 'No se pudo conectar. Probá de nuevo en un rato.');
    }
  }

  if (cfg.lugar) prepararGasto();
  $('acceso').addEventListener('submit', (ev) => {
    ev.preventDefault();
    codigo = $<HTMLInputElement>('codigo').value.trim().toLowerCase();
    entrar();
  });
  avanzar(0);
  $('faltan').textContent = 'Lista de compras';
  if (codigo) {
    $('acceso').hidden = true;
    entrar();
  }
}
