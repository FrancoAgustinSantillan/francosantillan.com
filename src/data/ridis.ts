// Viaje a las sierras, 30 dic 2026 al 3 ene 2027: días, comidas propuestas y restricciones.
// La página /ridis usa esto; los votos viven en el Worker (worker/).

// PUBLIC_RIDIS_API permite probar contra el Worker local (wrangler dev).
export const API = import.meta.env.PUBLIC_RIDIS_API || 'https://ridis-votos.francosantillan.workers.dev';

export const dias = [
  { id: 'mie30', nombre: 'Miércoles 30', comidas: 'cena' },
  { id: 'jue31', nombre: 'Jueves 31', comidas: 'desayuno, almuerzo y cena de fin de año' },
  { id: 'vie1', nombre: 'Viernes 1', comidas: 'desayuno, almuerzo y cena' },
  { id: 'sab2', nombre: 'Sábado 2', comidas: 'desayuno, almuerzo y cena' },
  { id: 'dom3', nombre: 'Domingo 3', comidas: 'desayuno' },
] as const;

// apta: sirve tal cual para todas · adaptable: con un cambio chico · confirmar: falta saber si puede pimiento/cebolla
export type Aptitud = 'apta' | 'adaptable' | 'confirmar';
export interface Comida {
  id: string;
  nombre: string;
  detalle: string;
  aptitud: Aptitud;
  nota?: string;
}

export const fija = {
  nombre: 'Asado',
  cuando: 'Cena del 31',
  detalle: 'Ya está definido. Con ensaladas verdes y guacamole al costado.',
};

export const principales: Comida[] = [
  { id: 'hamburguesas', nombre: 'Hamburguesas caseras', detalle: 'A la parrilla, con queso, lechuga, palta y panceta.', aptitud: 'adaptable', nota: 'Papas fritas aparte, y ensalada verde para quien no come papa.' },
  { id: 'fajitas', nombre: 'Fajitas de carne y pollo', detalle: 'Con tortillas, guacamole, crema y queso.', aptitud: 'confirmar', nota: 'Llevan pimiento y cebolla salteados.' },
  { id: 'discada', nombre: 'Discada al disco', detalle: 'Carne, cerdo y chorizo al disco, para comer en pan o con tortillas.', aptitud: 'confirmar', nota: 'Lleva cebolla y morrón; se hace sin papa.' },
  { id: 'pollo-disco', nombre: 'Pollo al disco con crema y verdeo', detalle: 'Con arroz blanco al costado.', aptitud: 'confirmar', nota: 'El verdeo es de la familia de la cebolla.' },
  { id: 'bondiola', nombre: 'Sándwiches de bondiola braseada', detalle: 'Bondiola desmechada con rúcula y salsa criolla aparte.', aptitud: 'apta' },
  { id: 'wok', nombre: 'Wok de carne o pollo con verdes', detalle: 'Brócoli, chauchas y zucchini, con arroz.', aptitud: 'apta' },
  { id: 'milanesas', nombre: 'Milanesas al horno con ensalada', detalle: 'De carne o pollo, con ensalada verde y palta.', aptitud: 'adaptable', nota: 'Puré o papas solo para quien quiera.' },
  { id: 'pasta-pesto', nombre: 'Fideos con pesto o con salsa', detalle: 'Rinde mucho y les gusta a los chicos.', aptitud: 'adaptable', nota: 'El pesto es apto; la salsa de tomate, a confirmar.' },
  { id: 'pizzas', nombre: 'Pizzas a la parrilla', detalle: 'Muzza, jamón, rúcula y lo que haya.', aptitud: 'adaptable', nota: 'Alguna con salsa blanca por si el tomate no va.' },
  { id: 'choripan', nombre: 'Choripanes y provoleta', detalle: 'Un almuerzo rápido a la parrilla.', aptitud: 'apta' },
  { id: 'cesar', nombre: 'Ensalada César con pollo grillado', detalle: 'Liviano, ideal para el almuerzo del 1.', aptitud: 'apta' },
  { id: 'empanadas', nombre: 'Empanadas de carne al horno', detalle: 'Se pueden dejar hechas y freezadas antes.', aptitud: 'confirmar', nota: 'El relleno lleva cebolla.' },
];

export const desayunos: Comida[] = [
  { id: 'tostadas-palta', nombre: 'Tostadas con palta y huevo', detalle: 'Con pan de campo.', aptitud: 'apta' },
  { id: 'revueltos', nombre: 'Huevos revueltos con panceta', detalle: 'Desayuno salado a la plancha.', aptitud: 'apta' },
  { id: 'panqueques', nombre: 'Panqueques con dulce de leche', detalle: 'Los chicos seguro los votan.', aptitud: 'apta' },
  { id: 'facturas', nombre: 'Facturas y medialunas', detalle: 'De la panadería del pueblo, cero trabajo.', aptitud: 'apta' },
  { id: 'yogur', nombre: 'Yogur con granola y fruta', detalle: 'Liviano, para los días de calor.', aptitud: 'apta' },
  { id: 'tostados', nombre: 'Tostados de jamón y queso', detalle: 'En la sandwichera o a la plancha.', aptitud: 'apta' },
];

export const aptitudes: Record<Aptitud, { etiqueta: string; clase: string }> = {
  apta: { etiqueta: 'Apto para todos', clase: 'apta' },
  adaptable: { etiqueta: 'Se adapta', clase: 'adaptable' },
  confirmar: { etiqueta: 'A confirmar', clase: 'confirmar' },
};

// --- Bebidas (/ridis/bebidas) ---
export interface Bebida {
  id: string;
  nombre: string;
  detalle: string;
}

export const niveles = ['No tomo', 'Poquito', 'Normal', 'Bastante'] as const;

export const conAlcohol: Bebida[] = [
  { id: 'fernet', nombre: 'Fernet con coca', detalle: 'El clásico de las sierras.' },
  { id: 'cerveza', nombre: 'Cerveza', detalle: 'Bien fría, en lata o en botella.' },
  { id: 'vino-tinto', nombre: 'Vino tinto', detalle: 'Malbec para el asado y las cenas.' },
  { id: 'vino-blanco', nombre: 'Vino blanco o rosado', detalle: 'Frío, para el calor de la tarde.' },
  { id: 'espumante', nombre: 'Espumante o sidra', detalle: 'Para el brindis de las 12 del 31.' },
  { id: 'gin', nombre: 'Gin tonic', detalle: 'Con pepino o pomelo.' },
  { id: 'aperol', nombre: 'Aperol spritz', detalle: 'Con espumante y soda.' },
  { id: 'campari', nombre: 'Campari con naranja', detalle: 'O con pomelo.' },
  { id: 'vermut', nombre: 'Vermut con soda', detalle: 'Para la previa del almuerzo.' },
  { id: 'clerico', nombre: 'Clericó o sangría', detalle: 'Una jarra grande con fruta picada.' },
  { id: 'vodka', nombre: 'Vodka', detalle: 'Con jugo, con Sprite o con Red Bull.' },
];

export const sinAlcohol: Bebida[] = [
  { id: 'gaseosas', nombre: 'Gaseosas', detalle: 'Coca, Sprite y alguna light o zero.' },
  { id: 'agua', nombre: 'Agua con y sin gas', detalle: 'Mucha, que hace calor.' },
  { id: 'limonada', nombre: 'Limonada casera', detalle: 'Con menta y jengibre.' },
  { id: 'jugos', nombre: 'Jugos', detalle: 'De naranja exprimido o en caja.' },
  { id: 'saborizada', nombre: 'Agua saborizada', detalle: 'Pomelo, limón o manzana.' },
  { id: 'redbull', nombre: 'Red Bull', detalle: 'Solo o para mezclar con vodka.' },
  { id: 'cerveza-sin', nombre: 'Cerveza sin alcohol', detalle: 'Para quien maneja o no toma.' },
  { id: 'terere', nombre: 'Tereré', detalle: 'Con jugo o con hielo y yuyos.' },
];

export const infusiones: Bebida[] = [
  { id: 'mate', nombre: 'Mate', detalle: 'A la mañana y a la tarde.' },
  { id: 'cafe', nombre: 'Café', detalle: 'De filtro o de cápsula.' },
  { id: 'te', nombre: 'Té', detalle: 'Común o de hierbas.' },
  { id: 'chocolatada', nombre: 'Leche y chocolatada', detalle: 'Para los chicos (y los grandes).' },
];

// Lugares de compra. Los ítems de cada uno viven en la base (D1), no acá.
export interface Lugar {
  id: string;
  nombre: string;
  detalle: string;
  sinGastos?: boolean; // lo que no se compra: cada uno lo trae de su casa
}

export const lugares: Lugar[] = [
  { id: 'carniceria', nombre: 'Carnicería', detalle: 'Carne para asado, hamburguesas, bondiola, milanesas y fajitas.' },
  { id: 'verduleria', nombre: 'Verdulería', detalle: 'Verduras y frutas.' },
  { id: 'panaderia', nombre: 'Panadería', detalle: 'Panes, facturas, pan dulce y budín.' },
  { id: 'distribuidora', nombre: 'Distribuidora', detalle: 'Fiambres, quesos, lácteos y huevos.' },
  { id: 'bebidas', nombre: 'Tienda de bebidas', detalle: 'Con y sin alcohol, y el hielo.' },
  { id: 'super', nombre: 'Súper', detalle: 'Congelados, despensa, snacks y limpieza.' },
  { id: 'casa', nombre: 'Para llevar de casa', detalle: 'Lo que no se compra: cada uno trae lo suyo.', sinGastos: true },
];
