import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SupabaseService } from './supabase';
import { Rol, SECCIONES_ADMIN, SECCIONES_SOLO_ADMIN, SeccionAdmin, Usuario } from '../core/modelos';

// Datos extra que pide el formulario de registro (los pidió el cliente en el enunciado).
export interface DatosRegistro {
  nombre: string;
  apellido: string;
  fecha_nacimiento: string;
  tipo_sangre: string;
  color_ojos: string;
  dias_vacaciones: number;
}

/**
 * Estado global de sesión con Signals.
 * La sesión la maneja Supabase Auth; el perfil (rol, puntos, crédito) vive en la tabla `usuarios`.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private sb = inject(SupabaseService).client;
  private router = inject(Router);

  // Usuario logueado (o null). Todo lo demás se calcula a partir de este signal.
  readonly usuarioActual = signal<Usuario | null>(null);
  // Pasa a true cuando terminó de restaurar la sesión al abrir la app.
  readonly listo = signal(false);
  // computed: se recalculan solos cada vez que cambia usuarioActual.
  readonly estaAutenticado = computed(() => !!this.usuarioActual());
  readonly rol = computed<Rol | null>(() => this.usuarioActual()?.rol ?? null);
  readonly esAdmin = computed(() => this.rol() === 'admin');
  /** Los admins también pueden validar QRs */
  readonly esEmpleado = computed(() => this.rol() === 'empleado' || this.rol() === 'admin');

  // Roles configurables (pedido del 10/03): pestañas del panel que puede ver este usuario.
  // · admin → todas.
  // · con rol personalizado → las de su rol, menos Usuarios y Roles (esas son solo del admin).
  // · cualquier otro → ninguna.
  readonly seccionesPermitidas = computed<SeccionAdmin[]>(() => {
    const u = this.usuarioActual();
    if (!u) return [];
    if (u.rol === 'admin') return SECCIONES_ADMIN.map((s) => s.id);
    const delRol = u.rol_personalizado?.secciones ?? [];
    return SECCIONES_ADMIN.map((s) => s.id).filter((id) => delRol.includes(id) && !SECCIONES_SOLO_ADMIN.includes(id));
  });
  // Puede entrar a /admin si tiene al menos una pestaña permitida.
  readonly puedeEntrarAlPanel = computed(() => this.seccionesPermitidas().length > 0);

  // Promesa de la restauración de sesión; los guards la esperan con esperarInicio().
  private readonly inicio: Promise<void>;

  constructor() {
    // Al crear el servicio intenta recuperar la sesión guardada por Supabase (por ejemplo después de un F5).
    this.inicio = this.restaurarSesion();
    // Escucha los cambios de sesión de Supabase: si se cierra la sesión, limpia el usuario.
    this.sb.auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT') this.usuarioActual.set(null);
    });
  }

  /** Los guards esperan a que se restaure la sesión antes de decidir. */
  esperarInicio(): Promise<void> {
    return this.inicio;
  }

  // Pide a Supabase la sesión actual y, si hay usuario, carga su perfil de la tabla usuarios.
  private async restaurarSesion() {
    try {
      const { data } = await this.sb.auth.getSession();
      const user = data.session?.user;
      if (user) await this.cargarPerfil(user.id, user.email ?? '');
    } catch (e) {
      console.error('No se pudo restaurar la sesión', e);
    } finally {
      this.listo.set(true);
    }
  }

  // Lee la fila del usuario en la tabla "usuarios" (rol, puntos, crédito, etc.) y la guarda en usuarioActual.
  private async cargarPerfil(id: string, email: string): Promise<Usuario> {
    // Trae el perfil junto con su rol personalizado (join con roles_personalizados).
    let { data, error } = await this.sb
      .from('usuarios')
      .select('*, roles_personalizados(id, nombre, secciones)')
      .eq('id', id)
      .maybeSingle();
    // Si todavía no se corrió la migración de roles, el join falla: se lee el perfil solo.
    if (error) ({ data } = await this.sb.from('usuarios').select('*').eq('id', id).maybeSingle());
    const usuario = this.normalizar(data ?? { id, email });
    this.usuarioActual.set(usuario);
    return usuario;
  }

  // Convierte la fila de la base en un objeto Usuario con valores por defecto.
  // rolLegacy: compatibilidad con datos viejos que usaban "es_admin" en lugar de "rol".
  private normalizar(d: any): Usuario {
    const rolLegacy = d.es_admin === true || d.email === 'admin@cineapp.com' ? 'admin' : 'cliente';
    return {
      id: d.id,
      email: d.email ?? '',
      nombre: d.nombre ?? '',
      apellido: d.apellido ?? '',
      fecha_nacimiento: d.fecha_nacimiento ?? null,
      tipo_sangre: d.tipo_sangre ?? null,
      color_ojos: d.color_ojos ?? null,
      dias_vacaciones: d.dias_vacaciones ?? null,
      rol: (d.rol && d.rol !== 'cliente' ? d.rol : rolLegacy) as Rol,
      puntos: Number(d.puntos ?? 0),
      credito: Number(d.credito ?? 0),
      rol_personalizado_id: d.rol_personalizado_id ?? null,
      rol_personalizado: d.roles_personalizados ?? null,
    };
  }

  // Login con mail y contraseña en Supabase Auth; si sale bien, carga el perfil.
  async iniciarSesion(email: string, password: string): Promise<Usuario> {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(this.traducirError(error.message));
    return this.cargarPerfil(data.user.id, data.user.email ?? email);
  }

  /** Devuelve true si quedó con la sesión iniciada (cuando Supabase no exige confirmar el mail). */
  async registrar(email: string, password: string, datos: DatosRegistro): Promise<boolean> {
    // 1) Crea la cuenta en Supabase Auth (mail + contraseña).
    const { data, error } = await this.sb.auth.signUp({ email, password });
    if (error) throw new Error(this.traducirError(error.message));
    if (!data.user) throw new Error('No se pudo crear la cuenta.');

    // 2) Crea el perfil en la tabla usuarios con el mismo id, rol cliente y 0 puntos/crédito.
    const { error: errorPerfil } = await this.sb.from('usuarios').insert([
      { id: data.user.id, email, ...datos, rol: 'cliente', puntos: 0, credito: 0 },
    ]);
    if (errorPerfil) throw new Error(errorPerfil.message);

    // 3) Si Supabase no exige confirmar el mail, la sesión ya queda iniciada.
    if (data.session) {
      await this.cargarPerfil(data.user.id, email);
      return true;
    }
    return false;
  }

  // Cierra la sesión en Supabase, limpia el usuario y vuelve a la cartelera.
  async cerrarSesion() {
    await this.sb.auth.signOut();
    this.usuarioActual.set(null);
    this.router.navigate(['/catalogo']);
  }

  /** Vuelve a leer puntos y crédito desde la base. */
  async refrescar() {
    const u = this.usuarioActual();
    if (u) await this.cargarPerfil(u.id, u.email);
  }

  // Actualiza en memoria los puntos y el crédito (después de una compra, cancelación o canje).
  actualizarSaldos(puntos: number, credito: number) {
    const u = this.usuarioActual();
    if (u) this.usuarioActual.set({ ...u, puntos: Number(puntos), credito: Number(credito) });
  }

  // Guarda cambios del perfil en la base y en memoria.
  async actualizarPerfil(cambios: Partial<Usuario>) {
    const u = this.usuarioActual();
    if (!u) return;
    const { error } = await this.sb.from('usuarios').update(cambios).eq('id', u.id);
    if (error) throw error;
    this.usuarioActual.set({ ...u, ...cambios });
  }

  /** Destino por defecto según el rol después de iniciar sesión */
  rutaInicial(): string {
    const rol = this.rol();
    if (rol === 'admin' || this.puedeEntrarAlPanel()) return '/admin';
    if (rol === 'empleado') return '/validar';
    return '/catalogo';
  }

  // Traduce al español los mensajes de error de Supabase Auth.
  private traducirError(mensaje: string): string {
    if (/invalid login credentials/i.test(mensaje)) return 'El mail o la contraseña no coinciden.';
    if (/email not confirmed/i.test(mensaje)) return 'Confirmá tu mail desde el enlace que te enviamos antes de ingresar.';
    if (/already registered/i.test(mensaje)) return 'Ya existe una cuenta con ese mail.';
    if (/password should be/i.test(mensaje)) return 'La contraseña tiene que tener al menos 6 caracteres.';
    return mensaje;
  }
}
