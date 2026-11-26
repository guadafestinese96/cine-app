import { Injectable, inject } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase';
import { ConfiguracionService } from './configuracion';
import { AuthService } from './auth';
import { Asiento } from './sala';
import { obtenerSessionId } from '../guards/session.guard';

export interface EstadoButacas {
  /** Reservadas por esta pestaña */
  mias: Set<string>;
  /** Vendidas o reservadas por otra persona */
  ocupadas: Set<string>;
  /** Momento en que vencen mis reservas */
  vencimiento: Date | null;
}

/**
 * Reservas temporales de butacas en tiempo real.
 * Al tocar una butaca se guarda como 'reservada' por N minutos; al pagar pasa a 'vendida'.
 * Si alguien abandona la compra, la reserva vence sola y la butaca vuelve a estar libre.
 *
 * Lista de espera (pedido del 10/03): las butacas retenidas para la lista de espera son reservas
 * con session_id 'espera-<id del usuario>' (o 'espera-pozo' mientras se reparten). Las reparte la
 * función SQL avanzar_lista_espera; acá solo se tienen en cuenta al mostrar, liberar y confirmar.
 */
@Injectable({ providedIn: 'root' })
export class ButacasService {
  private sb = inject(SupabaseService).client;
  private config = inject(ConfiguracionService);
  private auth = inject(AuthService);

  // Id de esta pestaña (lo crea el sessionGuard). Identifica "mis" reservas.
  get sessionId(): string {
    return obtenerSessionId();
  }

  // Id con el que se le retienen butacas a este usuario cuando le toca el turno en la lista de espera.
  private get sesionEspera(): string | null {
    const u = this.auth.usuarioActual();
    return u ? `espera-${u.id}` : null;
  }

  // Ids de reserva que son "míos": el de esta pestaña y, si hay sesión, el de la lista de espera.
  private idsPropios(): string[] {
    return this.sesionEspera ? [this.sessionId, this.sesionEspera] : [this.sessionId];
  }

  // Lee todas las butacas ocupadas de la función y las separa en "mías" y "ocupadas por otros".
  async estado(funcionId: number): Promise<EstadoButacas> {
    const { data, error } = await this.sb
      .from('butacas_ocupadas')
      .select('fila, numero, session_id, estado, expira_en')
      .eq('funcion_id', funcionId);
    if (error) throw error;

    const ahora = Date.now();
    const mias = new Set<string>();
    const ocupadas = new Set<string>();
    let vencimiento: Date | null = null;

    for (const b of data ?? []) {
      const id = `${b.fila}${b.numero}`;
      // Una reserva vencida se ignora (la butaca cuenta como libre).
      const vendida = !b.estado || b.estado === 'vendida';
      const vigente = vendida || !b.expira_en || new Date(b.expira_en).getTime() > ahora;

      // Retenida para la lista de espera: si es mía y no venció, es mía; si es de otro (o del "pozo"),
      // cuenta como ocupada aunque haya vencido, hasta que avanzar_lista_espera se la pase al siguiente.
      if (!vendida && String(b.session_id ?? '').startsWith('espera-')) {
        if (b.session_id === this.sesionEspera && vigente) {
          mias.add(id);
          const vence = b.expira_en ? new Date(b.expira_en) : null;
          if (vence && (!vencimiento || vence < vencimiento)) vencimiento = vence;
        } else {
          ocupadas.add(id);
        }
        continue;
      }

      if (!vigente) continue;
      // Reservada por esta pestaña → es mía. Guardo el vencimiento más próximo para el contador.
      if (!vendida && b.session_id === this.sessionId) {
        mias.add(id);
        const vence = b.expira_en ? new Date(b.expira_en) : null;
        if (vence && (!vencimiento || vence < vencimiento)) vencimiento = vence;
      } else {
        ocupadas.add(id);
      }
    }
    return { mias, ocupadas, vencimiento };
  }

  // Calcula ahora + minutos_reserva (10 por defecto) en formato ISO.
  private vencimientoNuevo(): string {
    const minutos = this.config.valores().minutos_reserva || 10;
    return new Date(Date.now() + minutos * 60_000).toISOString();
  }

  // Reserva una butaca: inserta una fila "reservada" con mi session_id y vencimiento.
  async reservar(funcionId: number, asiento: Asiento, email?: string | null) {
    // Si había una reserva vencida en esa butaca, se libera primero
    await this.sb
      .from('butacas_ocupadas')
      .delete()
      .eq('funcion_id', funcionId)
      .eq('fila', asiento.fila)
      .eq('numero', asiento.numero)
      .eq('estado', 'reservada')
      .lt('expira_en', new Date().toISOString())
      // ...salvo que esté retenida para la lista de espera (esas las reparte la función SQL).
      .not('session_id', 'like', 'espera-%');

    // Si otra persona ya la tiene, el índice único (funcion_id, fila, numero) hace fallar el insert.
    const { error } = await this.sb.from('butacas_ocupadas').insert([
      {
        funcion_id: funcionId,
        fila: asiento.fila,
        numero: asiento.numero,
        session_id: this.sessionId,
        usuario_email: email ?? null,
        estado: 'reservada',
        expira_en: this.vencimientoNuevo(),
      },
    ]);
    if (error) {
      // 23505 = violación de unicidad en Postgres → alguien la eligió primero.
      if (error.code === '23505') throw new Error(`La butaca ${asiento.id} la acaba de elegir otra persona.`);
      throw error;
    }
  }

  // Suelta una butaca mía (solo si sigue reservada, nunca una vendida).
  async liberar(funcionId: number, asiento: Pick<Asiento, 'fila' | 'numero'>) {
    const { error } = await this.sb
      .from('butacas_ocupadas')
      .delete()
      .eq('funcion_id', funcionId)
      .eq('fila', asiento.fila)
      .eq('numero', asiento.numero)
      .eq('session_id', this.sessionId)
      .eq('estado', 'reservada');
    if (error) throw error;
    // Si era una butaca retenida para mí por la lista de espera, vuelve al pozo y pasa al siguiente.
    await this.devolverAlPozo(funcionId, asiento);
  }

  // Suelta todas mis reservas de esa función.
  async liberarTodas(funcionId: number) {
    await this.sb
      .from('butacas_ocupadas')
      .delete()
      .eq('funcion_id', funcionId)
      .eq('session_id', this.sessionId)
      .eq('estado', 'reservada');
    await this.devolverAlPozo(funcionId);
  }

  // Devuelve al "pozo" las butacas que la lista de espera me había retenido (una o todas)
  // y llama a la función SQL para que se las dé al siguiente de la fila.
  private async devolverAlPozo(funcionId: number, asiento?: Pick<Asiento, 'fila' | 'numero'>) {
    if (!this.sesionEspera) return;
    let consulta = this.sb
      .from('butacas_ocupadas')
      .update({ session_id: 'espera-pozo' })
      .eq('funcion_id', funcionId)
      .eq('session_id', this.sesionEspera)
      .eq('estado', 'reservada');
    if (asiento) consulta = consulta.eq('fila', asiento.fila).eq('numero', asiento.numero);
    const { data } = await consulta.select('fila');
    if (data?.length) await this.sb.rpc('avanzar_lista_espera', { p_funcion: funcionId });
  }

  /** Extiende el tiempo de reserva (al pasar al pago). */
  async renovar(funcionId: number) {
    await this.sb
      .from('butacas_ocupadas')
      .update({ expira_en: this.vencimientoNuevo() })
      .eq('funcion_id', funcionId)
      .eq('session_id', this.sessionId)
      .eq('estado', 'reservada');
  }

  /** Convierte mis reservas en butacas vendidas. Falla si alguna reserva ya venció y se perdió. */
  async confirmar(funcionId: number, cantidadEsperada: number, codigoCompra: string) {
    const { data, error } = await this.sb
      .from('butacas_ocupadas')
      .update({ estado: 'vendida', compra_id: codigoCompra, expira_en: null })
      .eq('funcion_id', funcionId)
      // Mis reservas de esta pestaña y las que me retuvo la lista de espera...
      .in('session_id', this.idsPropios())
      .eq('estado', 'reservada')
      // ...siempre que no hayan vencido.
      .gt('expira_en', new Date().toISOString())
      .select('fila');
    if (error) throw error;
    if ((data?.length ?? 0) < cantidadEsperada) {
      throw new Error('Tu reserva de butacas venció. Volvé a elegirlas para completar la compra.');
    }
  }

  // Borra las butacas de una compra (si falló el pago).
  async liberarDeCompra(codigoCompra: string) {
    const { error } = await this.sb.from('butacas_ocupadas').delete().eq('compra_id', codigoCompra);
    if (error) throw error;
  }

  /**
   * Libera las butacas de una compra cancelada por el cliente. La función SQL decide:
   * si hay gente en la lista de espera, se las reserva al primero; si no, quedan libres para todos.
   */
  async liberarCancelada(codigoCompra: string) {
    const { error } = await this.sb.rpc('liberar_butacas_compra', { p_codigo: codigoCompra });
    // Si todavía no se corrió la migración, se liberan como antes.
    if (error) await this.liberarDeCompra(codigoCompra);
  }

  /** Avisa ante cualquier cambio en las butacas de esa función. Devuelve la función para desuscribirse. */
  escuchar(funcionId: number, alCambiar: () => void): () => void {
    // Supabase Realtime: se suscribe a INSERT/UPDATE/DELETE de la tabla butacas_ocupadas.
    // Solo avisa (alCambiar) si el cambio es de esta función.
    const canal: RealtimeChannel = this.sb
      .channel(`butacas-${funcionId}-${this.sessionId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'butacas_ocupadas' }, (payload: any) => {
        const id = payload.new?.funcion_id ?? payload.old?.funcion_id;
        if (id === undefined || Number(id) === Number(funcionId)) alCambiar();
      })
      .subscribe();
    // Devuelve una función para desuscribirse cuando se sale de la pantalla.
    return () => {
      this.sb.removeChannel(canal);
    };
  }
}
