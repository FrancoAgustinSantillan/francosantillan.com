// Lista de compras de /ridis/compras: tachar ítems y sumar lo gastado, compartido entre todos.
import { $, el, norm, crearApi, crearCamino, textoAcceso, CLAVE_CODIGO, CLAVE_NOMBRE } from './ridis';
import { prepararGuia, type Paso } from './guia';

type Item = {
  id: string; lugar: string; grupo: string; nombre: string; cantidad: string; detalle: string; sabado: number; hecho: number; quien: string;
  llevos: Llevo[]; // quiénes lo llevan de casa (pueden ser varios)
  compra: string; // quién se anotó para comprarlo; tachar (hecho) es cuando ya lo compró
};
// cant: cuánto lleva, si la cantidad de la lista es un número ("3", "1,5 kg"); si no, texto libre y alcanza.
type Llevo = { item: string; quien: string; cant: number | null; texto: string; alcanza: number };

// "3" → 3; "1,5 kg" → 1,5 kg; "x3" → 3. "4 × 1,5 L" o "2 maples y 6" no se pueden ir descontando.
function medir(cantidad: string) {
  const m = cantidad.trim().match(/^(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(.*)$/i);
  if (!m || /\d/.test(m[2])) return null;
  const n = Number(m[1].replace(',', '.'));
  return n > 0 ? { n, unidad: m[2].trim() } : null;
}
const numero = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
// 1 lata, 2 latas: con 1, la unidad va en singular ("latas" → "lata", "paquetes" → "paquete").
const conUnidad = (n: number, unidad: string) => {
  const u = n === 1 && unidad.length > 3 ? unidad.replace(/s$/, '') : unidad;
  return u ? `${numero(n)} ${u}` : numero(n);
};
// "1,5" y "1.5" valen 1,5; con coma, los puntos son de miles.
const leerNumero = (t: string) => Number(t.includes(',') ? t.trim().replace(/\./g, '').replace(',', '.') : t.trim());

// Cuánto cubren entre todos los que lo llevan: se va descontando hasta llegar a lo de la lista.
function cobertura(i: Item) {
  const m = medir(i.cantidad);
  const lleva = i.llevos.reduce((t, l) => t + (l.cant ?? 0), 0);
  if (m && i.llevos.every((l) => l.cant !== null)) {
    const falta = Math.max(0, Math.round((m.n - lleva) * 100) / 100);
    return { medible: true, unidad: m.unidad, falta, cubierto: i.llevos.length > 0 && falta === 0 };
  }
  return { medible: false, unidad: '', falta: null as number | null, cubierto: i.llevos.some((l) => l.alcanza) };
}
// Ya está: se compró, o lo cubren los que lo llevan de casa.
const listo = (i: Item) => !!i.hecho || cobertura(i).cubierto;
const deCasa = (i: Item) => !i.hecho && cobertura(i).cubierto;
const faltaTexto = (i: Item) => {
  const c = cobertura(i);
  return c.cubierto ? '' : c.falta !== null ? `falta comprar ${conUnidad(c.falta, c.unidad)}` : 'falta comprar el resto';
};
function textoCasa(i: Item) {
  if (!i.llevos.length) return '';
  const quienes = i.llevos.map((l) => `${l.quien} lleva ${l.texto || 'algo'}`).join(' · ');
  return `🏠 ${quienes}${i.hecho || cobertura(i).cubierto ? '' : ` · ${faltaTexto(i)}`}`;
}
type Tipo = 'comida' | 'alcohol';
type Gasto = { id: number; lugar: string; nombre: string; monto: number; nota: string; tipo: Tipo; creado: string };
// dias llega solo a quienes editan; al resto le llega peso (cuántas comidas está).
type Persona = { nombre: string; comida: number; alcohol: number; dias?: string[]; peso?: number };
// Cada día pesa por las comidas que se hacen juntos: el miércoles solo la cena, el domingo solo el desayuno.
const DIAS = [
  { id: 'mie30', corto: 'Mié', comidas: 1 },
  { id: 'jue31', corto: 'Jue', comidas: 3 },
  { id: 'vie1', corto: 'Vie', comidas: 3 },
  { id: 'sab2', corto: 'Sáb', comidas: 3 },
  { id: 'dom3', corto: 'Dom', comidas: 1 },
];
const peso = (p: Persona) => (p.dias ? DIAS.filter((d) => p.dias!.includes(d.id)).reduce((t, d) => t + d.comidas, 0) : p.peso ?? 0);
const TIPOS: Record<Tipo, string> = { comida: 'Comida y todo lo demás', alcohol: 'Alcohol' };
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
  let personas: Persona[] = [];
  let ocupado = false;
  let firma = '';
  let puedeEditar = false;
  let editando = false; // mientras se edita un ítem no se rearma la lista
  let vuelta = 0; // descarta respuestas viejas que llegan después de un cambio
  const yo = () => localStorage.getItem(CLAVE_NOMBRE) || '';
  const { avanzar } = crearCamino();
  const nombreLugar = (id: string) => cfg.lugares.find((l) => l.id === id)?.nombre ?? id;
  const sumar = (gs: Gasto[]) => gs.reduce((t, g) => t + g.monto, 0);
  const hayGastos = () => !!document.getElementById('gasto'); // "Para llevar de casa" no tiene gastos

  async function cargar() {
    const mia = ++vuelta;
    const data = await crearApi(cfg.api, `/compras?yo=${encodeURIComponent(yo())}`, () => codigo)('GET');
    if (mia !== vuelta) return;
    const llevos: Llevo[] = data.llevos ?? [];
    items = data.items.map((i: Item) => ({ ...i, llevos: llevos.filter((l) => l.item === i.id) }));
    gastos = data.gastos;
    personas = data.personas;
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
      caja.append(el('a', { class: 'ver-mio', href: '/ridis/compras/#mio' }, 'Ver lo tuyo'));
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
      const pago = document.getElementById('g-nombre') as HTMLInputElement | null;
      if (pago) pago.value = v;
      await refrescar(true);
      pintarYo();
    });
    caja.append(el('label', { for: 'yo-nombre' }, '¿Quién sos?'), form);
  }

  function progreso(lista: Item[]) {
    const hechos = lista.filter(listo).length;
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
      el('label', { class: 'item' }, caja, nombre, el('span', { class: 'cant' }, i.cantidad), el('span', { class: 'para' }, i.detalle),
        el('span', { class: 'casa' }), el('span', { class: 'compra' }), el('span', { class: 'quien' })),
    );
    const botones = el('div', { class: 'botones-item' });
    // "Lo compro yo": anotarse para comprarlo, sin tacharlo todavía.
    const compraMia = !!i.compra && norm(i.compra) === norm(yo());
    if (!i.hecho && !cobertura(i).cubierto && (!i.compra || compraMia || puedeEditar) && cfg.lugar !== 'casa') {
      const texto = !i.compra ? 'Lo compro yo' : compraMia ? 'No lo compro' : 'Sacar quién compra';
      const comprar = el('button', { type: 'button', class: 'link comprar', 'aria-label': `${texto}: ${i.nombre}` }, texto);
      comprar.addEventListener('click', () => anotarCompra(i));
      botones.append(comprar);
    }
    // Se puede anotar cualquiera mientras falte; cada uno cambia lo suyo, y quien edita la lista, lo de todos.
    const mio = i.llevos.find((l) => norm(l.quien) === norm(yo()));
    if (mio || !cobertura(i).cubierto || (puedeEditar && i.llevos.length)) {
      const texto = mio ? 'Cambiar lo mío' : cobertura(i).cubierto ? 'Cambiar' : 'Llevo de casa';
      const llevar = el('button', { type: 'button', class: 'link llevar', 'aria-label': `${texto}: ${i.nombre}` }, texto);
      llevar.addEventListener('click', () => formLlevar(li, i));
      botones.append(llevar);
    }
    if (puedeEditar) {
      const editar = el('button', { type: 'button', class: 'link editar', 'aria-label': `Editar ${i.nombre}` }, 'Editar');
      editar.addEventListener('click', () => formEditar(li, i));
      botones.append(editar);
    }
    if (botones.childElementCount) li.append(botones);
    return li;
  }

  async function anotarCompra(i: Item) {
    if (!yo()) return aviso('Primero poné tu nombre arriba.');
    if (i.compra && norm(i.compra) !== norm(yo()) && !confirm(`¿Sacar que ${i.compra} compra ${i.nombre}?`)) return;
    await cambio('/compras/comprar', { id: i.id, compro: !i.compra }, () => { firma = ''; pintarLista(); });
  }

  function formLlevar(li: HTMLElement, i: Item) {
    if (!yo()) return aviso('Primero poné tu nombre arriba.');
    editando = true;
    const salir = () => { editando = false; firma = ''; pintarLista(); };
    const mio = i.llevos.find((l) => norm(l.quien) === norm(yo()));
    const otros = i.llevos.filter((l) => l !== mio);
    const c = cobertura(i);
    // Lo que queda sin cubrir sin contar lo mío: es lo máximo que puedo anotar.
    const queda = c.medible ? Math.round((c.falta! + (mio?.cant ?? 0)) * 100) / 100 : null;

    const guardar = el('button', { type: 'submit' }, 'Guardar');
    const cancelar = el('button', { type: 'button', class: 'link' }, 'Cancelar');
    cancelar.addEventListener('click', salir);
    const fila = el('div', { class: 'fila' });
    const partes: (Node | string)[] = [el('p', { class: 'llevar-titulo' }, el('b', {}, i.nombre), i.cantidad ? ` · en la lista: ${i.cantidad}` : '')];
    if (otros.length) {
      const ul = el('ul', { class: 'llevan' });
      for (const l of otros) {
        const fila = el('li', {}, el('span', {}, `${l.quien} lleva ${l.texto || 'algo'}`));
        if (puedeEditar) {
          const sacar = el('button', { type: 'button', class: 'link' }, 'Sacar');
          sacar.addEventListener('click', () => {
            if (confirm(`¿Sacar que ${l.quien} lleva ${i.nombre}?`)) cambio('/compras/llevar', { id: i.id, llevo: false, quien: l.quien }, salir);
          });
          fila.append(sacar);
        }
        ul.append(fila);
      }
      partes.push(ul);
    }

    let leer: () => Record<string, unknown> | string;
    if (c.medible && queda! <= 0 && !mio) {
      partes.push(el('p', { class: 'ayuda' }, 'Ya está todo cubierto entre los que lo llevan.'));
      leer = () => 'Ya está todo cubierto.';
      guardar.hidden = true;
    } else if (c.medible) {
      const cant = el('input', { id: `llevo-${i.id}`, inputmode: 'decimal', class: 'cant-llevo', autocomplete: 'off' }) as HTMLInputElement;
      cant.value = numero(mio?.cant ?? queda!);
      partes.push(el('label', { for: `llevo-${i.id}` }, `¿Cuánto llevás? Faltan ${conUnidad(queda!, c.unidad)}`),
        el('div', { class: 'fila cant-fila' }, cant, c.unidad ? el('span', { class: 'unidad' }, c.unidad) : ''));
      leer = () => {
        const n = leerNumero(cant.value);
        if (!(n > 0)) return 'Poné cuánto llevás, por ejemplo 1.';
        if (n > queda! + 1e-9) return `Faltan solo ${conUnidad(queda!, c.unidad)}.`;
        return { cant: n, texto: conUnidad(n, c.unidad) };
      };
    } else {
      const cant = el('input', { id: `llevo-${i.id}`, maxlength: '30', placeholder: 'Ej.: 1 kg' }) as HTMLInputElement;
      cant.value = mio ? mio.texto : i.cantidad;
      const alcanza = el('input', { type: 'checkbox' }) as HTMLInputElement;
      alcanza.checked = mio ? !!mio.alcanza : !otros.length;
      partes.push(el('label', { for: `llevo-${i.id}` }, '¿Cuánto llevás de casa?'), cant,
        el('label', { class: 'check' }, alcanza, 'Con eso alcanza, no hay que comprar más'));
      leer = () => (cant.value.trim() ? { texto: cant.value, alcanza: alcanza.checked } : 'Poné cuánto llevás.');
    }
    fila.append(guardar);
    if (mio) {
      const sacar = el('button', { type: 'button', class: 'secundario' }, 'Ya no lo llevo');
      sacar.addEventListener('click', () => cambio('/compras/llevar', { id: i.id, llevo: false }, salir));
      fila.append(sacar);
    }
    fila.append(cancelar);
    partes.push(fila);
    const form = el('form', { class: 'llevar-item' }, ...partes);
    li.replaceChildren(form);
    form.querySelector<HTMLInputElement>('input')?.focus();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const datos = leer();
      if (typeof datos === 'string') return aviso(datos);
      await cambio('/compras/llevar', { id: i.id, llevo: true, ...datos }, salir);
    });
  }

  function campos(item = '', cantidad = '', para = '') {
    const nombre = el('input', { maxlength: '80', placeholder: 'Qué comprar', 'aria-label': 'Qué comprar' }) as HTMLInputElement;
    const cant = el('input', { maxlength: '30', placeholder: 'Cantidad', 'aria-label': 'Cantidad', class: 'cant-input' }) as HTMLInputElement;
    const detalle = el('input', { maxlength: '80', placeholder: 'Para qué comida (opcional)', 'aria-label': 'Para qué comida', class: 'para-input' }) as HTMLInputElement;
    nombre.value = item;
    cant.value = cantidad;
    detalle.value = para;
    return { nombre, cant, detalle, caja: el('div', { class: 'campos-item' }, nombre, cant, detalle) };
  }

  function formEditar(li: HTMLElement, i: Item) {
    editando = true;
    const { nombre, cant, detalle, caja } = campos(i.nombre, i.cantidad, i.detalle);
    const guardar = el('button', { type: 'submit' }, 'Guardar');
    const quitar = el('button', { type: 'button', class: 'secundario' }, 'Quitar');
    const cancelar = el('button', { type: 'button', class: 'link' }, 'Cancelar');
    const form = el('form', { class: 'editar-item' }, caja, el('div', { class: 'fila' }, guardar, quitar, cancelar));
    li.replaceChildren(form);
    nombre.focus();
    const salir = () => { editando = false; firma = ''; pintarLista(); };
    cancelar.addEventListener('click', salir);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!nombre.value.trim()) return aviso('Poné qué comprar, o tocá Quitar.');
      await cambio('/compras/editar', { id: i.id, item: nombre.value, cantidad: cant.value, detalle: detalle.value }, salir);
    });
    quitar.addEventListener('click', async () => {
      if (!confirm(`¿Quitar “${i.nombre}” de la lista?`)) return;
      await cambio('/compras/quitar', { id: i.id }, salir);
    });
  }

  function formAgregar(grupo: string) {
    const { nombre, cant, detalle, caja } = campos();
    const form = el('form', { class: 'agregar-item' }, caja, el('button', { type: 'submit', class: 'secundario' }, grupo ? `Agregar a ${grupo}` : 'Agregar'));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!nombre.value.trim()) return aviso('Poné qué comprar.');
      await cambio('/compras/agregar', { lugar: cfg.lugar, grupo, item: nombre.value, cantidad: cant.value, detalle: detalle.value }, () => {
        nombre.value = cant.value = detalle.value = '';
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
    const nueva = JSON.stringify([puedeEditar, yo(), items.filter((i) => i.lugar === cfg.lugar).map((i) => [i.id, i.nombre, i.cantidad, i.detalle, i.llevos, i.compra, i.hecho])]);
    const escribiendo = [...document.querySelectorAll<HTMLInputElement>('.agregar-item input')].some((i) => i.value || i === document.activeElement);
    if (nueva !== firma && !editando && !escribiendo) {
      armarLista();
      firma = nueva;
    }
    for (const i of items.filter((x) => x.lugar === cfg.lugar)) {
      const li = document.querySelector<HTMLElement>(`li[data-id="${i.id}"]`);
      if (!li) continue;
      const caja = li.querySelector<HTMLInputElement>('.item input');
      if (!caja) continue; // está abierto el formulario de ese ítem
      li.classList.toggle('hecho', !!i.hecho);
      li.classList.toggle('de-casa', deCasa(i));
      caja.checked = !!i.hecho;
      caja.disabled = deCasa(i); // lo lleva alguien: no hay que comprarlo
      li.querySelector('.casa')!.textContent = textoCasa(i);
      li.querySelector('.compra')!.textContent = !i.hecho && i.compra && !cobertura(i).cubierto ? `🛒 Lo compra ${i.compra}` : '';
      li.querySelector('.quien')!.textContent = i.hecho && i.quien ? `✓ ${i.quien}` : '';
    }
    const mios = items.filter((i) => i.lugar === cfg.lugar);
    const { hechos } = progreso(mios);
    const casa = mios.filter(deCasa).length;
    $('estado').textContent = `${hechos} de ${mios.length} listos${casa ? `: ${hechos - casa} comprados y ${casa} de casa` : ''}.`;
    if (hayGastos()) pintarGastos();
  }

  function pintarGastos() {
    const mios = gastos.filter((g) => g.lugar === cfg.lugar);
    const ul = $('gastos-lista');
    ul.replaceChildren();
    for (const g of mios) {
      const li = el('li', {},
        el('span', {}, el('b', {}, g.nombre), g.tipo === 'alcohol' ? ' · alcohol' : '', g.nota ? ` · ${g.nota}` : ''),
        el('span', { class: 'monto' }, plata(g.monto)),
      );
      // Borrar gastos queda para quien edita la lista.
      if (puedeEditar) {
        const borrar = el('button', { type: 'button', class: 'link borrar', 'aria-label': `Borrar el gasto de ${g.nombre}` }, 'Borrar');
        borrar.addEventListener('click', () => borrarGasto(g));
        li.append(borrar);
      }
      ul.append(li);
    }
    $('gastos-total').textContent = mios.length ? `Total en ${nombreLugar(cfg.lugar!)}: ${plata(sumar(mios))}` : 'Todavía no se cargó ningún gasto acá.';
    $('gastos-info').textContent = mios.length ? `${plata(sumar(mios))} · ${mios.length === 1 ? '1 ticket' : `${mios.length} tickets`}` : 'Sumar un gasto';
  }

  async function tachar(id: string, hecho: boolean) {
    const item = items.find((i) => i.id === id)!;
    const antes = { hecho: item.hecho, quien: item.quien };
    const nombre = yo() || (document.getElementById('g-nombre') as HTMLInputElement | null)?.value.trim() || '';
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
      await apiRuta('/compras/borrar', { id: g.id, nombre: yo() });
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
    if (yo()) $<HTMLInputElement>('g-nombre').value = yo();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('gasto-error');
      err.hidden = true;
      const nombre = $<HTMLInputElement>('g-nombre').value.trim();
      const monto = leerMonto($<HTMLInputElement>('g-monto').value);
      const nota = $<HTMLInputElement>('g-nota').value.trim();
      const tipo = form.querySelector<HTMLInputElement>('input[name=tipo]:checked')?.value || 'comida';
      if (!nombre) return mostrarError(err, 'Poné quién pagó.');
      if (!(monto > 0)) return mostrarError(err, 'Poné el monto en pesos, por ejemplo 45.000.');
      const boton = form.querySelector('button')!;
      boton.disabled = true;
      try {
        await apiRuta('/compras/gasto', { lugar: cfg.lugar, nombre, monto, nota, tipo });
        if (!yo()) {
          localStorage.setItem(CLAVE_NOMBRE, nombre); // solo si no tenía: cargar un gasto de otro no te cambia quién sos
          pintarYo();
        }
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
      const hechos = suyos.filter(listo).length;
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

    // "nico" y "Nico" son la misma persona; se muestra el nombre como está en la división, si está.
    const porPersona = new Map<string, number>();
    for (const g of gastos) porPersona.set(norm(g.nombre), (porPersona.get(norm(g.nombre)) || 0) + g.monto);
    const mostrar = (k: string) => personas.find((p) => norm(p.nombre) === k)?.nombre ?? gastos.find((g) => norm(g.nombre) === k)!.nombre;
    const pp = $('por-persona');
    pp.replaceChildren();
    for (const [k, monto] of [...porPersona].sort((a, b) => b[1] - a[1])) {
      const nombre = mostrar(k);
      const lugaresSuyos = [...new Set(gastos.filter((g) => norm(g.nombre) === k).map((g) => nombreLugar(g.lugar)))];
      pp.append(el('li', {}, el('span', {}, el('b', {}, nombre), ` · ${lugaresSuyos.join(', ')}`), el('span', { class: 'monto' }, plata(monto))));
    }
    $('sin-gastos').hidden = gastos.length > 0;
    pintarMio();
    pintarCasa();
    pintarDivision();
    $('quienes').hidden = !puedeEditar;
    if (puedeEditar) pintarPersonas();
  }

  // Lo de quien está usando la página: lo que tachó, lo que lleva de casa y lo que pagó.
  function pintarMio() {
    const caja = $('mio');
    const nombre = yo();
    caja.hidden = !nombre;
    if (!nombre) return;
    const k = norm(nombre);
    $('mio-titulo').textContent = `Lo tuyo, ${nombre}`;
    const contenido = $('mio-contenido');
    contenido.replaceChildren();
    const suyo = (i: Item) => i.llevos.find((l) => norm(l.quien) === k);
    const porComprar = items.filter((i) => !i.hecho && i.compra && norm(i.compra) === k);
    const lleva = items.filter(suyo);
    const compro = items.filter((i) => i.hecho && i.quien && norm(i.quien) === k);
    const pago = gastos.filter((g) => norm(g.nombre) === k);

    const bloque = (titulo: string, lista: Item[], vacio: string, linea: (i: Item) => (string | Node)[]) => {
      contenido.append(el('h3', { class: 'subtitulo' }, `${titulo} (${lista.length})`));
      if (!lista.length) return contenido.append(el('p', { class: 'ayuda' }, vacio));
      for (const l of cfg.lugares) {
        const deAca = lista.filter((i) => i.lugar === l.id);
        if (!deAca.length) continue;
        const ul = el('ul', { class: 'cosas' });
        for (const i of deAca) ul.append(el('li', {}, ...linea(i)));
        contenido.append(el('p', { class: 'mio-lugar' }, el('a', { href: `/ridis/compras/${l.id}/` }, l.nombre)), ul);
      }
    };
    bloque('Lo que vas a comprar', porComprar, 'No te anotaste para comprar nada. Se anota con “Lo compro yo” en la lista de cada lugar; cuando lo compres, tachalo.', (i) => [
      el('span', {}, i.nombre),
      el('span', { class: 'detalle' }, cobertura(i).cubierto ? 'no hace falta: lo traen de casa' : [i.cantidad, i.llevos.length ? faltaTexto(i) : ''].filter(Boolean).join(' · ')),
    ]);
    bloque('Lo que llevás de casa', lleva, 'No anotaste nada para llevar. Se anota con “Llevo de casa” en la lista de cada lugar.', (i) => [
      el('span', {}, i.nombre),
      el('span', { class: 'detalle' }, [suyo(i)!.texto, i.hecho ? '' : faltaTexto(i)].filter(Boolean).join(' · ')),
    ]);
    bloque('Lo que tachaste como comprado', compro, 'Todavía no tachaste nada.', (i) => [
      el('span', {}, i.nombre),
      el('span', { class: 'detalle' }, i.cantidad),
    ]);
    contenido.append(el('h3', { class: 'subtitulo' }, 'Lo que pagaste'));
    if (!pago.length) contenido.append(el('p', { class: 'ayuda' }, 'Todavía no cargaste gastos.'));
    else {
      const ul = el('ul', { class: 'cosas' });
      for (const g of pago) ul.append(el('li', {}, el('span', {}, nombreLugar(g.lugar), g.nota ? ` · ${g.nota}` : ''), el('span', { class: 'monto' }, plata(g.monto))));
      ul.append(el('li', { class: 'total' }, el('span', {}, 'Total'), el('span', { class: 'monto' }, plata(sumar(pago)))));
      contenido.append(ul);
    }
  }

  // Qué lleva cada uno de su casa.
  function pintarCasa() {
    const llevados = items.filter((i) => i.llevos.length);
    const ul = $('de-casa');
    ul.replaceChildren();
    const quienes = new Map<string, { l: Llevo; i: Item }[]>();
    for (const i of llevados) for (const l of i.llevos) quienes.set(norm(l.quien), [...(quienes.get(norm(l.quien)) || []), { l, i }]);
    for (const suyos of [...quienes.values()].sort((a, b) => b.length - a.length)) {
      const cosas = el('ul', { class: 'cosas' });
      for (const { l, i } of suyos) {
        const falta = i.hecho ? '' : faltaTexto(i);
        cosas.append(el('li', {}, el('span', {}, i.nombre, l.texto ? ` · ${l.texto}` : ''),
          el('span', { class: 'detalle' }, `${nombreLugar(i.lugar)}${falta ? ` · ${falta}` : ''}`)));
      }
      ul.append(el('li', {}, el('b', {}, suyos[0].l.quien), cosas));
    }
    $('sin-casa').hidden = llevados.length > 0;
    $('casa-info').textContent = llevados.length === 1 ? '1 cosa' : `${llevados.length} cosas`;
  }

  // ---------- División: cada gasto se reparte entre los que entran en su tipo ----------

  function dividir() {
    const filas = new Map<string, { nombre: string; puso: number; toca: number; enDivision: boolean; comidas: number }>();
    for (const p of personas) filas.set(norm(p.nombre), { nombre: p.nombre, puso: 0, toca: 0, enDivision: true, comidas: peso(p) });
    const sinNadie: Tipo[] = [];
    for (const g of gastos) {
      const k = norm(g.nombre);
      if (!filas.has(k)) filas.set(k, { nombre: g.nombre, puso: 0, toca: 0, enDivision: false, comidas: 0 });
      filas.get(k)!.puso += g.monto;
      // Cada uno paga según cuántas comidas está.
      const entran = personas.filter((p) => p[g.tipo] && peso(p) > 0);
      const total = entran.reduce((t, p) => t + peso(p), 0);
      if (!total) { if (!sinNadie.includes(g.tipo)) sinNadie.push(g.tipo); continue; }
      for (const p of entran) filas.get(norm(p.nombre))!.toca += (g.monto * peso(p)) / total;
    }
    // Quién le pasa a quién: los que deben le pagan a los que pusieron de más, de mayor a menor.
    const saldos = [...filas.values()].map((f) => ({ nombre: f.nombre, saldo: Math.round(f.puso - f.toca) }));
    const deben = saldos.filter((x) => x.saldo < 0).sort((a, b) => a.saldo - b.saldo);
    const cobran = saldos.filter((x) => x.saldo > 0).sort((a, b) => b.saldo - a.saldo);
    const pases: { de: string; a: string; monto: number }[] = [];
    let i = 0;
    let j = 0;
    while (i < deben.length && j < cobran.length) {
      const monto = Math.min(-deben[i].saldo, cobran[j].saldo);
      if (monto >= 1) pases.push({ de: deben[i].nombre, a: cobran[j].nombre, monto });
      deben[i].saldo += monto;
      cobran[j].saldo -= monto;
      if (deben[i].saldo > -1) i++;
      if (cobran[j].saldo < 1) j++;
    }
    return { filas: [...filas.values()], pases, sinNadie };
  }

  function pintarDivision() {
    const { filas, pases, sinNadie } = dividir();
    const tabla = $('division');
    tabla.replaceChildren();
    for (const f of filas) {
      const saldo = Math.round(f.puso - f.toca);
      tabla.append(el('li', {},
        el('span', {}, el('b', {}, f.nombre), f.enDivision ? '' : ' · no está en la división'),
        el('span', { class: 'detalle' }, `puso ${plata(f.puso)} · le toca ${plata(Math.round(f.toca))}${f.enDivision ? ` · ${f.comidas} comidas` : ''}`),
        el('span', { class: `monto ${saldo > 0 ? 'a-favor' : saldo < 0 ? 'en-contra' : ''}` }, saldo > 0 ? `+${plata(saldo)}` : plata(saldo)),
      ));
    }
    const ul = $('pases');
    ul.replaceChildren();
    for (const p of pases) ul.append(el('li', {}, el('span', {}, el('b', {}, p.de), ' le pasa a ', el('b', {}, p.a)), el('span', { class: 'monto' }, plata(p.monto))));
    $('sin-pases').hidden = pases.length > 0;
    const avisos = $('division-avisos');
    avisos.replaceChildren(...sinNadie.map((t) => el('p', { class: 'error' }, `Hay gastos de “${TIPOS[t]}” pero nadie entra en esa parte.`)));
  }

  function pintarPersonas() {
    const ul = $('personas');
    if (ul.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text') return;
    ul.replaceChildren();
    for (const p of personas) {
      const fila = el('li', {}, el('b', {}, p.nombre));
      for (const t of Object.keys(TIPOS) as Tipo[]) {
        const caja = el('input', { type: 'checkbox' }) as HTMLInputElement;
        caja.checked = !!p[t];
        caja.disabled = !puedeEditar;
        caja.addEventListener('change', () => guardarPersona({ ...p, [t]: caja.checked ? 1 : 0 }));
        fila.append(el('label', { class: 'check' }, caja, t === 'comida' ? 'Comida y demás' : 'Alcohol'));
      }
      const dias = el('div', { class: 'dias' });
      const suyos = p.dias ?? [];
      for (const d of DIAS) {
        const caja = el('input', { type: 'checkbox' }) as HTMLInputElement;
        caja.checked = suyos.includes(d.id);
        caja.disabled = !puedeEditar;
        caja.addEventListener('change', () => guardarPersona({ ...p, dias: caja.checked ? [...suyos, d.id] : suyos.filter((x) => x !== d.id) }));
        dias.append(el('label', { class: 'check dia' }, caja, d.corto));
      }
      fila.append(dias);
      ul.append(fila);
    }
  }

  async function guardarPersona(p: Persona) {
    try {
      await apiRuta('/compras/persona', { nombre: yo(), persona: p.nombre, comida: !!p.comida, alcohol: !!p.alcohol, dias: p.dias });
      await cargar();
      pintarResumen();
    } catch (e: any) {
      aviso(e.message || 'No se pudo guardar.');
      pintarResumen();
    }
  }

  function prepararPersonas() {
    $<HTMLFormElement>('agregar-persona').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = $<HTMLInputElement>('nueva-persona');
      const v = input.value.trim();
      if (!v) return;
      input.value = '';
      input.blur();
      await guardarPersona({ nombre: v, comida: 1, alcohol: 1, dias: DIAS.map((d) => d.id) });
    });
  }

  // ---------- Menú de la izquierda (Lateral.astro): acá se llenan las cuentas y lo que es solo para editores ----------

  function pintarLateral() {
    const cuenta = (clave: string, texto: string) => {
      const c = document.querySelector(`#lateral [data-cuenta="${clave}"]`);
      if (c) c.textContent = texto;
    };
    const avance = (lista: Item[]) => `${lista.filter(listo).length}/${lista.length}`;
    cuenta('todo', avance(items));
    for (const l of cfg.lugares) cuenta(l.id, avance(items.filter((i) => i.lugar === l.id)));
    cuenta('quien-lleva', String(items.filter((i) => i.llevos.length).length));
    cuenta('gastos', plata(sumar(gastos)));
    const k = norm(yo());
    cuenta('tuyo', k ? String(items.filter((i) => i.llevos.some((l) => norm(l.quien) === k) || (i.hecho && norm(i.quien) === k) || (!i.hecho && norm(i.compra || '') === k)).length) : '');
    const editor = document.querySelector<HTMLElement>('#lateral [data-solo-editor]');
    if (editor) editor.hidden = !puedeEditar;
    const yoLat = document.querySelector<HTMLElement>('#lateral .lat-yo');
    if (yoLat) {
      yoLat.hidden = !yo();
      yoLat.querySelector('b')!.textContent = yo();
    }
  }

  // ---------- Buscador: en todas las listas a la vez ----------

  function estadoItem(i: Item) {
    if (i.hecho) return i.quien ? `✓ comprado por ${i.quien}` : '✓ comprado';
    if (cobertura(i).cubierto) return textoCasa(i);
    const partes = [i.llevos.length ? textoCasa(i) : '', i.compra ? `🛒 lo compra ${i.compra}` : ''].filter(Boolean);
    return partes.length ? partes.join(' · ') : 'falta: nadie se anotó';
  }

  function pintarBusqueda() {
    const input = document.getElementById('buscar-texto') as HTMLInputElement | null;
    if (!input) return;
    const palabras = norm(input.value).split(' ').filter(Boolean);
    const info = $('buscar-info');
    const ul = $('buscar-resultados');
    if (!palabras.length) {
      info.hidden = ul.hidden = true;
      ul.replaceChildren();
      return;
    }
    // Cada palabra tiene que estar en el nombre, para qué es, el grupo o el lugar (sin acentos ni mayúsculas).
    const halladas = items.filter((i) => {
      const texto = norm([i.nombre, i.detalle, i.grupo, nombreLugar(i.lugar)].join(' '));
      return palabras.every((p) => texto.includes(p));
    });
    // Primero las que tienen la palabra en el nombre.
    halladas.sort((a, b) => +!norm(a.nombre).includes(palabras[0]) - +!norm(b.nombre).includes(palabras[0]));
    info.hidden = false;
    info.textContent = halladas.length
      ? `${halladas.length === 1 ? 'Está' : `${halladas.length} cosas`} en ${[...new Set(halladas.map((i) => nombreLugar(i.lugar)))].join(', ')}.`
      : 'No está en ninguna lista. Si hace falta, pedile a Franco, Ariana o Juan que la agreguen.';
    ul.hidden = !halladas.length;
    ul.replaceChildren(...halladas.slice(0, 20).map((i) => {
      const a = el('a', { href: `/ridis/compras/${i.lugar}/#item-${i.id}` },
        el('span', { class: 'r-nombre' }, i.nombre),
        el('span', { class: 'r-cant' }, i.cantidad),
        el('span', { class: 'r-lugar' }, [nombreLugar(i.lugar), i.detalle].filter(Boolean).join(' · ')),
        el('span', { class: `r-estado${listo(i) ? ' listo' : ''}` }, estadoItem(i)));
      return el('li', {}, a);
    }));
  }

  // Ir a una cosa de la lista de esta página: la marca un rato.
  function irAItem(id: string) {
    const li = document.querySelector<HTMLElement>(`.compras li[data-id="${CSS.escape(id)}"]`);
    if (!li) return;
    li.scrollIntoView({ block: 'center' });
    li.classList.remove('resaltado');
    void li.offsetWidth; // para que la animación arranque de nuevo
    li.classList.add('resaltado');
  }

  // Ir a una sección de esta misma página: la abre si es un desplegable.
  function irA(hash: string) {
    if (hash.startsWith('#item-')) return irAItem(hash.slice(6));
    if (!/^#[a-z-]+$/.test(hash)) return;
    const destino = document.querySelector<HTMLElement>(hash);
    if (!destino || destino.hidden) return;
    if (destino instanceof HTMLDetailsElement) destino.open = true;
    destino.scrollIntoView({ block: 'start' });
    if (hash === '#buscar') $('buscar-texto').focus({ preventScroll: true });
  }

  document.addEventListener('click', (ev) => {
    const a = (ev.target as HTMLElement).closest?.('a');
    if (!a) return;
    const url = new URL(a.href);
    if (url.pathname === location.pathname && url.hash) {
      ev.preventDefault();
      history.replaceState(null, '', url.hash);
      irA(url.hash);
    }
  });

  // ---------- Guía paso a paso ----------

  // Abre un desplegable para señalar lo que tiene adentro.
  const abrirDesplegable = (id: string) => () => {
    const d = document.getElementById(id);
    if (d instanceof HTMLDetailsElement) d.open = true;
  };

  function pasosGuia(): Paso[] {
    if (!cfg.lugar) return [
      { titulo: 'Así se usan las compras del viaje', texto: 'Te muestro en un minuto cómo anotar lo que comprás, lo que llevás de casa y lo que pagaste. Lo podés saltar cuando quieras.' },
      { donde: '#yo', titulo: 'Primero, tu nombre', texto: 'Ponelo acá una sola vez. Con él queda anotado quién compró cada cosa, quién pagó y qué llevás vos.' },
      { donde: '#buscar', titulo: '¿No encontrás algo?', texto: 'Escribilo acá y lo busca en todas las listas a la vez. Tocás el resultado y te lleva a esa cosa.' },
      { donde: '#lugares', titulo: 'Una lista por lugar', texto: 'Carnicería, súper, verdulería… Tocá un lugar para ver qué hay que comprar ahí, tachar lo que ya tenés y cargar lo que pagaste.' },
      { donde: '#lateral .lat-tuyo', titulo: 'Lo tuyo', texto: 'Tu lista personal: lo que te anotaste para comprar, lo que llevás de casa y lo que pagaste. Sirve para no olvidarte nada.' },
      { donde: '#gastos', titulo: 'Gastos y división', texto: 'Cuánto se gastó en total y quién le pasa plata a quién. Se arma solo con cada gasto que se carga en los lugares.' },
      { donde: '#lateral', titulo: 'El menú', texto: 'Desde acá vas a todo. Si te olvidás cómo se usa algo, tocá “Cómo se usa” y te muestro de nuevo la guía de esa pantalla.' },
    ];
    if (cfg.lugar === 'casa') return [
      { titulo: 'Para llevar de casa', texto: 'Esto no se compra: cada uno lo trae de su casa. Te muestro cómo anotar lo que llevás.' },
      { donde: '.compras li .llevar', titulo: 'Anotá lo que llevás', texto: 'Tocá “Llevo de casa” y poné cuánto. Si son varios (por ejemplo, 3 pan dulces), cada uno anota los suyos y se va descontando lo que falta.' },
      { donde: '.compras li .casa', titulo: 'Quién lo lleva', texto: 'Acá ves quién lleva cada cosa y si falta algo. Lo que ya está cubierto queda en gris.' },
      { donde: '#lateral .lat-tuyo', titulo: 'No te olvides nada', texto: 'En “Lo tuyo” queda la lista de todo lo que tenés que llevar.' },
    ];
    const lugar = nombreLugar(cfg.lugar);
    return [
      { titulo: `La lista de ${lugar}`, texto: 'Te muestro cómo anotar una compra y cómo cargar lo que pagaste. Lo podés saltar cuando quieras.' },
      { donde: '#yo', titulo: 'Tu nombre', texto: 'Si no lo pusiste, ponelo acá: así queda anotado quién compró y quién pagó.' },
      { donde: '.compras li .comprar', titulo: '¿Lo vas a comprar vos?', texto: 'Tocá “Lo compro yo” antes de ir. Queda a tu nombre, así nadie más lo compra, pero sigue sin tachar hasta que lo compres.' },
      { donde: '.compras li .item', titulo: 'Tachá cuando lo tengas', texto: 'Cuando ya está en el changuito, tocá la cosa para tacharla. Todos ven al instante que ya se compró. Si te equivocaste, tocala de nuevo.' },
      { donde: '.compras li .llevar', titulo: '¿Lo tenés en casa?', texto: 'Tocá “Llevo de casa” y poné cuánto llevás. Se descuenta de lo que falta comprar.' },
      { donde: '#gastos-aca', antes: abrirDesplegable('gastos-aca'), titulo: 'Cargar lo que pagaste', texto: 'Cuando pagues, cargá el gasto acá. Si fueron varios tickets o pagaron distintas personas, cargá cada uno por separado.' },
      { donde: '#g-nombre', antes: abrirDesplegable('gastos-aca'), titulo: 'Quién pagó', texto: 'Si pusiste tu nombre arriba, ya viene puesto. Si pagó otro, cambialo.' },
      { donde: '#g-monto', antes: abrirDesplegable('gastos-aca'), titulo: 'Cuánto', texto: 'El total del ticket en pesos, por ejemplo 45.000.' },
      { donde: '#gasto .tipo', antes: abrirDesplegable('gastos-aca'), titulo: '¿Es alcohol?', texto: 'El alcohol se divide solo entre los que toman. Si en un ticket hay alcohol y otras cosas, cargalo en dos partes.' },
      { donde: '#gasto button[type=submit]', antes: abrirDesplegable('gastos-aca'), titulo: 'Sumar gasto', texto: 'Tocá “Sumar gasto” y listo: la división de quién le pasa a quién se arma sola en el resumen.' },
    ];
  }

  const guia = prepararGuia(!cfg.lugar ? 'resumen' : cfg.lugar === 'casa' ? 'casa' : 'lugar', pasosGuia);

  // ---------- Arranque ----------

  const pintar = () => {
    if (cfg.lugar) pintarLista();
    else pintarResumen();
    pintarLateral();
    pintarBusqueda();
  };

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
      if (location.hash) irA(location.hash); // venía de un link del menú
      else guia.alEntrar();
      setInterval(refrescar, 10000);
      document.addEventListener('visibilitychange', () => refrescar());
    } catch (e: any) {
      localStorage.removeItem(CLAVE_CODIGO);
      $('acceso').hidden = false;
      mostrarError($('acceso-error'), textoAcceso(e));
    }
  }

  if (!cfg.lugar) prepararPersonas();
  else if (hayGastos()) prepararGasto();
  $('buscar-texto').addEventListener('input', pintarBusqueda);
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
