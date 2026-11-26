import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth';
import { ActividadService } from './actividad';
import { LugarEspera } from '../core/modelos';

/** Minutos que tiene la persona para comprar cuando le toca el turno (pedido del 10/03). */
export const MINUTOS_TURNO_ESPERA = 15;

/**
 * Lista de espera para funciones agotadas (pedido del 10/03).
 *
 * Cómo funciona:
 * 1. Si una función se queda sin butacas, un usuario registrado se anota (tabla `lista_espera`).
 * 2. Cuando alguien cancela, sus butacas no se liberan para todos: la función SQL
 *    `avanzar_lista_espera` se las reserva al primero de la fila por 15 minutos y le manda
 *    una notificación (tabla `notificaciones`, que llega en tiempo real).
 * 3. Si no compra en 15 minutos, pierde el turno y las butacas pasan al siguiente.
 * Toda esa lógica está en SQL para que sea atómica; este servicio la llama y lee los datos.
 */
@Injectable({ providedIn: 'root' })
export class ListaEsperaService {
  private sb = inject(SupabaseService).client;
  private auth = inject(AuthService);
  private actividad = inject(ActividadService);

  /** Anota al usuario logueado en la lista de espera de una función. */
  async anotarme(funcionId: number, cantidad: number) {
    const u = this.auth.usuarioActual();
    if (!u) throw new Error('Para anotarte en la lista de espera tenés que iniciar sesión.');
    const { error } = await this.sb
      .from('lista_espera')
      .insert([{ funcion_id: funcionId, usuario_id: u.id, usuario_email: u.email, cantidad }]);
    if (error) {
      // 23505 = el índice único: ya estaba anotado en esta función.
      if (error.code === '23505') throw new Error('Ya estás anotado/a en la lista de espera de esta función.');
      throw error;
    }
    await this.actividad.registrar('Se anotó en lista de espera', `${u.email} · función ${funcionId} · ${cantidad} butaca(s)`);
  }

  /** Sale de la lista. Si tenía el turno, sus butacas pasan al siguiente. */
  async salir(lugar: LugarEspera) {
    const u = this.auth.usuarioActual();
    if (!u || !lugar.id) return;
    const { error } = await this.sb
      .from('lista_espera')
      .update({ estado: 'salio' })
      .eq('id', lugar.id)
      .in('estado', ['esperando', 'turno']);
    if (error) throw error;
    if (lugar.estado === 'turno') {
      // Devuelve sus butacas retenidas al "pozo" y las reparte de nuevo.
      await this.sb
        .from('butacas_ocupadas')
        .update({ session_id: 'espera-pozo' })
        .eq('funcion_id', lugar.funcion_id)
        .eq('session_id', `espera-${u.id}`)
        .eq('estado', 'reservada');
      await this.avanzar(lugar.funcion_id);
    }
  }

  /**
   * Llama a la función SQL que vence los turnos de más de 15 minutos y reparte las butacas
   * liberadas. No hay un proceso que corra solo: se llama al abrir la sala, el perfil y el admin.
   */
  async avanzar(funcionId: number) {
    const { error } = await this.sb.rpc('avanzar_lista_espera', { p_funcion: funcionId });
    if (error) console.warn('Lista de espera:', error.message);
  }

  /** Lugar del usuario logueado en una función (o null), con su posición en la fila. */
  async miLugar(funcionId: number): Promise<LugarEspera | null> {
    const u = this.auth.usuarioActual();
    if (!u) return null;
    const { data, error } = await this.sb
      .from('lista_espera')
      .select('*')
      .eq('funcion_id', funcionId)
      .eq('usuario_id', u.id)
      .in('estado', ['esperando', 'turno'])
      .maybeSingle();
    if (error || !data) return null;
    const [conPosicion] = await this.conPosiciones([data as LugarEspera]);
    return conPosicion;
  }

  /** Todas las listas en las que está anotado el usuario (para su perfil). */
  async misLugares(): Promise<LugarEspera[]> {
    const u = this.auth.usuarioActual();
    if (!u) return [];
    const { data, error } = await this.sb
      .from('lista_espera')
      .select('*, funciones(*, peliculas(*), salas(*))')
      .eq('usuario_id', u.id)
      .in('estado', ['esperando', 'turno'])
      .order('created_at');
    if (error) throw error;
    return this.conPosiciones((data ?? []) as LugarEspera[]);
  }

  /**
   * Calcula la posición de cada lugar: 1 + cuántas personas de la misma función
   * se anotaron antes y siguen esperando. Si ya tiene el turno, la posición es 0.
   */
  private async conPosiciones(lugares: LugarEspera[]): Promise<LugarEspera[]> {
    const funciones = [...new Set(lugares.map((l) => l.funcion_id))];
    if (!funciones.length) return lugares;
    const { data } = await this.sb
      .from('lista_espera')
      .select('funcion_id, created_at')
      .in('funcion_id', funciones)
      .eq('estado', 'esperando');
    const fila = data ?? [];
    return lugares.map((l) => ({
      ...l,
      posicion:
        l.estado === 'turno'
          ? 0
          : 1 + fila.filter((o) => o.funcion_id === l.funcion_id && o.created_at < (l.created_at ?? '')).length,
    }));
  }

  /** Para el admin: cuánta gente está esperando en cada función (Map funcionId → cantidad de personas). */
  async personasPorFuncion(): Promise<Map<number, number>> {
    const { data, error } = await this.sb.from('lista_espera').select('funcion_id').eq('estado', 'esperando');
    const conteo = new Map<number, number>();
    if (error) return conteo;
    for (const l of data ?? []) conteo.set(Number(l.funcion_id), (conteo.get(Number(l.funcion_id)) ?? 0) + 1);
    return conteo;
  }

  /** Después de pagar: si el usuario tenía el turno en esa función, queda como "compró". */
  async marcarCompra(funcionId: number) {
    const u = this.auth.usuarioActual();
    if (!u) return;
    await this.sb
      .from('lista_espera')
      .update({ estado: 'compro' })
      .eq('funcion_id', funcionId)
      .eq('usuario_id', u.id)
      .eq('estado', 'turno');
  }
}
