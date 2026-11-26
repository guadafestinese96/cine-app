// Modelos de dominio de CineWidi (coinciden con las tablas de Supabase)

// Tipos "union": la variable solo puede tener uno de estos valores.
export type Rol = 'cliente' | 'empleado' | 'admin';
export type Formato = '2D' | '3D' | '4D' | '5D';
export type Idioma = 'Castellano' | 'Subtitulada';
export type TipoButaca = 'estandar' | 'adaptada' | 'vip';

// Perfil del usuario (tabla usuarios). puntos = programa de fidelidad, credito = saldo por cancelaciones.
export interface Usuario {
  id: string;
  email: string;
  nombre: string;
  apellido: string;
  fecha_nacimiento?: string | null;
  tipo_sangre?: string | null;
  color_ojos?: string | null;
  dias_vacaciones?: number | null;
  rol: Rol;
  puntos: number;
  credito: number;
  // Rol configurable del panel (pedido del 10/03): da acceso a algunas pestañas del admin.
  rol_personalizado_id?: number | null;
  rol_personalizado?: RolPersonalizado | null;
}

// Película (tabla peliculas). genero puede venir en varios formatos; se normaliza en el servicio.
export interface Pelicula {
  id: number;
  nombre: string;
  sinopsis: string;
  duracion_minutos: number;
  genero: string[] | string | null;
  clasificacion: string; // ATP | +13 | +18
  imagen_url: string;
  fecha_estreno?: string | null;
  activa?: boolean | null;
  preventa_activa?: boolean;
  precio_preventa?: number | null;
}

// Sala (tabla salas). butacas_bloqueadas = ids de butacas fuera de servicio, ej. ["A1","T28"].
export interface Sala {
  id: number;
  nombre: string;
  activa?: boolean;
  butacas_bloqueadas?: string[];
}

// Función = una película en una sala, en una fecha y hora. peliculas y salas vienen del join de Supabase.
export interface Funcion {
  id: number;
  pelicula_id: number;
  sala_id: number;
  fecha_hora: string;
  formato: Formato | string;
  idioma: Idioma | string;
  precio_base?: number | null;
  activa?: boolean;
  // El cine puede cancelar una función completa (pedido del 10/03).
  cancelada?: boolean;
  motivo_cancelacion?: string | null;
  peliculas?: Pelicula;
  salas?: Sala;
}

// Producto del candy bar (tabla candy_bar).
export interface ProductoCandy {
  id?: number;
  nombre: string;
  descripcion?: string;
  precio: number;
  categoria: string;
  imagen_url?: string;
  es_combo?: boolean;
  activo?: boolean;
}

// Combo entrada + productos a precio fijo (tabla combos).
export interface Combo {
  id?: number;
  nombre: string;
  descripcion?: string;
  incluye?: string;
  precio: number;
  imagen_url?: string;
  activo?: boolean;
}

// Butaca que entra al carrito, con el precio calculado según su tipo.
export interface ButacaElegida {
  fila: string;
  numero: number;
  tipo: TipoButaca;
  precio: number;
}

// Producto o combo dentro del carrito, con la cantidad elegida.
export interface ItemCarrito {
  id: number;
  nombre: string;
  cantidad: number;
  precio: number;
  incluye?: string;
}

// Compra registrada (tabla compras). "codigo" es lo que va dentro del QR.
// entrada_validada_at y candy_entregado_at son los dos sellos del QR.
export interface Compra {
  id?: number;
  codigo: string;
  usuario_id?: string | null;
  email?: string | null;
  nombre?: string | null;
  funcion_id: number;
  pelicula_id?: number;
  butacas: ButacaElegida[];
  productos: ItemCarrito[];
  combos: ItemCarrito[];
  cantidad_entradas: number;
  subtotal: number;
  descuento: number;
  cupon_codigo?: string | null;
  canje_codigo?: string | null;
  credito_usado: number;
  total_pagado: number;
  metodo_pago?: string | null;
  puntos_ganados: number;
  estado: 'pagada' | 'cancelada';
  entrada_validada_at?: string | null;
  candy_entregado_at?: string | null;
  cancelada_at?: string | null;
  // true si la canceló el cine (y no el cliente).
  cancelada_por_cine?: boolean;
  created_at?: string;
  funciones?: Funcion;
}

// Reseña: una por usuario y película, de 1 a 5 estrellas.
export interface Resena {
  id?: number;
  pelicula_id: number;
  usuario_id: string;
  autor: string;
  estrellas: number;
  comentario?: string;
  created_at?: string;
}

// Cupón de descuento: bienvenida (1ra compra), mayores_50 o general.
export interface Cupon {
  id?: number;
  codigo: string;
  descripcion?: string;
  porcentaje: number;
  tipo: 'bienvenida' | 'mayores_50' | 'general';
  activo: boolean;
}

// Premio que se canjea con puntos (lo configura el admin).
export interface Recompensa {
  id?: number;
  nombre: string;
  tipo: 'entrada' | 'producto';
  puntos: number;
  activa: boolean;
}

// Canje ya hecho por un usuario: genera un código CANJE-XXXX que se usa una vez.
export interface Canje {
  id?: number;
  codigo: string;
  usuario_id: string;
  recompensa_id?: number;
  nombre: string;
  tipo: 'entrada' | 'producto';
  puntos: number;
  usado: boolean;
  usado_at?: string | null;
  created_at?: string;
}

// Registro del log de actividad del admin: quién hizo qué y cuándo.
export interface LogActividad {
  id?: number;
  usuario_email?: string | null;
  accion: string;
  detalle?: string;
  created_at?: string;
}

// Listas fijas que se usan en formularios y filtros.
// ------------------------------------------------------------ Pedidos del mail del 10/03

// Propuesta de un cliente para sumar una película a la cartelera.
export interface Propuesta {
  id?: number;
  usuario_id: string;
  usuario_email?: string | null;
  titulo: string;
  descripcion: string;
  motivo: string;
  estado: 'pendiente' | 'aceptada' | 'rechazada';
  resuelta_at?: string | null;
  created_at?: string;
}

// Rol configurable: un nombre y las pestañas del panel que puede ver.
export interface RolPersonalizado {
  id?: number;
  nombre: string;
  secciones: string[];
}

// Lugar en la lista de espera de una función agotada.
// esperando → turno (15 minutos para comprar) → compro o vencido.
export type EstadoEspera = 'esperando' | 'turno' | 'compro' | 'vencido' | 'salio' | 'cancelada';
export interface LugarEspera {
  id?: number;
  funcion_id: number;
  usuario_id: string;
  usuario_email?: string | null;
  cantidad: number;
  estado: EstadoEspera;
  turno_hasta?: string | null;
  created_at?: string;
  funciones?: Funcion;
  // Calculada en el front: 1 = primero de la fila (0 si ya tiene el turno).
  posicion?: number;
}

// Aviso para un usuario (se guarda en la base y llega en tiempo real).
export interface Notificacion {
  id?: number;
  usuario_id: string;
  titulo: string;
  mensaje: string;
  enlace?: string | null;
  leida?: boolean;
  created_at?: string;
}

// Pestañas del panel de administración. "as const" hace que los ids sean tipos literales.
export const SECCIONES_ADMIN = [
  { id: 'reportes', nombre: 'Reportes' },
  { id: 'peliculas', nombre: 'Películas' },
  { id: 'propuestas', nombre: 'Propuestas' },
  { id: 'funciones', nombre: 'Funciones' },
  { id: 'salas', nombre: 'Salas' },
  { id: 'candy', nombre: 'Candy y combos' },
  { id: 'beneficios', nombre: 'Precios y beneficios' },
  { id: 'usuarios', nombre: 'Usuarios' },
  { id: 'roles', nombre: 'Roles' },
  { id: 'actividad', nombre: 'Actividad' },
] as const;
export type SeccionAdmin = (typeof SECCIONES_ADMIN)[number]['id'];
// Usuarios y Roles quedan siempre para el admin total: si un rol personalizado pudiera
// entrar ahí, podría darse a sí mismo más permisos.
export const SECCIONES_SOLO_ADMIN: SeccionAdmin[] = ['usuarios', 'roles'];

export const FORMATOS: Formato[] = ['2D', '3D', '4D', '5D'];
export const IDIOMAS: Idioma[] = ['Castellano', 'Subtitulada'];
export const CLASIFICACIONES = ['ATP', '+13', '+18'];
export const GENEROS = [
  'Acción', 'Aventura', 'Animación', 'Ciencia Ficción', 'Comedia',
  'Drama', 'Fantasía', 'Musical', 'Romance', 'Suspenso', 'Terror', 'Documental',
];
export const CATEGORIAS_CANDY = ['Pochoclos', 'Bebidas', 'Golosinas', 'Snacks'];
