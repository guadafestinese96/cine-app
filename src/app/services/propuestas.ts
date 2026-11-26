import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth';
import { ActividadService } from './actividad';
import { NotificacionesService } from './notificaciones';
import { Propuesta } from '../core/modelos';

/**
 * Propuestas de películas (pedido del 10/03).
 * Cada cliente puede tener UNA propuesta pendiente a la vez (lo asegura un índice único en la base).
 * El admin las acepta o rechaza; al aceptar, se abre "Nueva película" con los datos de la propuesta.
 */
@Injectable({ providedIn: 'root' })
export class PropuestasService {
  private sb = inject(SupabaseService).client;
  private auth = inject(AuthService);
  private actividad = inject(ActividadService);
  private notificaciones = inject(NotificacionesService);

  /**
   * Propuesta recién aceptada que todavía no se cargó como película.
   * La pestaña Propuestas la deja acá y la pestaña Películas la lee para llenar el formulario
   * (como el servicio es único para toda la app, los dos componentes ven el mismo signal).
   */
  readonly paraCrear = signal<Propuesta | null>(null);

  /** Propuestas del usuario logueado, de la más nueva a la más vieja. */
  async mias(): Promise<Propuesta[]> {
    const u = this.auth.usuarioActual();
    if (!u) return [];
    const { data, error } = await this.sb
      .from('propuestas')
      .select('*')
      .eq('usuario_id', u.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as Propuesta[];
  }

  /** Envía una propuesta nueva. Falla si ya tiene una pendiente. */
  async enviar(datos: Pick<Propuesta, 'titulo' | 'descripcion' | 'motivo'>) {
    const u = this.auth.usuarioActual();
    if (!u) throw new Error('Para proponer una película tenés que iniciar sesión.');
    const { error } = await this.sb.from('propuestas').insert([
      {
        usuario_id: u.id,
        usuario_email: u.email,
        titulo: datos.titulo.trim(),
        descripcion: datos.descripcion.trim(),
        motivo: datos.motivo.trim(),
      },
    ]);
    if (error) {
      // 23505 = el índice único parcial: ya hay una propuesta pendiente de este usuario.
      if (error.code === '23505') throw new Error('Ya tenés una propuesta pendiente. Esperá la respuesta para enviar otra.');
      throw error;
    }
    await this.actividad.registrar('Propuso una película', `${u.email}: "${datos.titulo.trim()}"`);
  }

  /** Para el admin: todas las propuestas (primero las pendientes). */
  async listar(): Promise<Propuesta[]> {
    const { data, error } = await this.sb.from('propuestas').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    const lista = (data ?? []) as Propuesta[];
    return [...lista.filter((p) => p.estado === 'pendiente'), ...lista.filter((p) => p.estado !== 'pendiente')];
  }

  /** Acepta: la marca como aceptada, le avisa al cliente y deja los datos listos para crear la película. */
  async aceptar(p: Propuesta) {
    await this.resolver(p, 'aceptada');
    this.paraCrear.set(p);
    await this.notificaciones
      .crear(p.usuario_id, '¡Aceptamos tu propuesta!', `Vamos a sumar "${p.titulo}" a la cartelera. Gracias por proponerla.`, '/catalogo')
      .catch(() => undefined);
  }

  /** Rechaza: la marca como rechazada y le avisa al cliente (así puede proponer otra). */
  async rechazar(p: Propuesta) {
    await this.resolver(p, 'rechazada');
    await this.notificaciones
      .crear(p.usuario_id, 'Respuesta a tu propuesta', `Por ahora no vamos a sumar "${p.titulo}". Podés proponer otra película.`, '/proponer')
      .catch(() => undefined);
  }

  // El .eq('estado', 'pendiente') evita resolver dos veces la misma propuesta.
  private async resolver(p: Propuesta, estado: 'aceptada' | 'rechazada') {
    const { data, error } = await this.sb
      .from('propuestas')
      .update({ estado, resuelta_at: new Date().toISOString() })
      .eq('id', p.id)
      .eq('estado', 'pendiente')
      .select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Esa propuesta ya fue respondida.');
    await this.actividad.registrar(estado === 'aceptada' ? 'Aceptó propuesta' : 'Rechazó propuesta', `"${p.titulo}" de ${p.usuario_email}`);
  }
}
