import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from './supabase';
import { PeliculasService } from './peliculas';
import { AvisosService } from './avisos';
import { AuthService } from './auth';
import { Notificacion, Usuario } from '../core/modelos';

/**
 * Avisos al usuario.
 * · Alertas de "Próximamente": cuando una película con alerta activada ya tiene entradas a la venta.
 * · Notificaciones guardadas en la tabla `notificaciones` (lista de espera, función cancelada,
 *   propuestas): llegan en tiempo real con Supabase Realtime.
 * Se muestran con un mensaje en la app y, si el usuario lo permitió, con una notificación del sistema.
 */
@Injectable({ providedIn: 'root' })
export class NotificacionesService {
  private sb = inject(SupabaseService).client;
  private router = inject(Router);
  private peliculas = inject(PeliculasService);
  private avisos = inject(AvisosService);
  private auth = inject(AuthService);

  // Canal de Realtime abierto y de qué usuario es (para no abrir dos canales para la misma persona).
  private canal: RealtimeChannel | null = null;
  private usuarioEscuchado: string | null = null;

  // Pide permiso al navegador para mostrar notificaciones del sistema (solo si todavía no respondió).
  async pedirPermiso() {
    try {
      if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    } catch {
      /* el navegador no soporta notificaciones */
    }
  }

  // Se llama al iniciar sesión (desde app.ts): busca las alertas cuyas películas ya están a la venta
  // y avisa con un toast y, si hay permiso, con una notificación del sistema.
  async revisar(usuario: Usuario | null) {
    if (!usuario?.email) return;
    const listas = await this.peliculas.alertasListas(usuario.email);
    for (const p of listas) {
      const texto = `Ya están a la venta las entradas de "${p.nombre}".`;
      this.avisos.mostrar(texto, 'info', 9000);
      this.delSistema('CineWidi', texto);
    }
  }

  /**
   * Escucha las notificaciones del usuario logueado (se llama desde app.ts cada vez que cambia el usuario).
   * 1. Muestra las que llegaron mientras no estaba conectado (las no leídas).
   * 2. Abre un canal de Realtime filtrado por su id: cada INSERT nuevo en la tabla se muestra al instante.
   */
  async escuchar(usuario: Usuario | null) {
    const id = usuario?.id ?? null;
    if (id === this.usuarioEscuchado) return;
    // Cambió el usuario (o cerró sesión): se cierra el canal anterior.
    if (this.canal) {
      this.sb.removeChannel(this.canal);
      this.canal = null;
    }
    this.usuarioEscuchado = id;
    if (!id) return;

    try {
      const { data } = await this.sb
        .from('notificaciones')
        .select('*')
        .eq('usuario_id', id)
        .eq('leida', false)
        .order('created_at');
      const pendientes = (data ?? []) as Notificacion[];
      pendientes.forEach((n) => this.mostrar(n));
      await this.marcarLeidas(pendientes.map((n) => n.id!));
    } catch {
      /* si la tabla todavía no existe, la app sigue funcionando sin notificaciones */
    }

    // filter: 'usuario_id=eq.<id>' hace que Supabase solo mande las notificaciones de esta persona.
    this.canal = this.sb
      .channel(`notificaciones-${id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notificaciones', filter: `usuario_id=eq.${id}` },
        (payload: any) => {
          const n = payload.new as Notificacion;
          this.mostrar(n);
          if (n.id) this.marcarLeidas([n.id]);
        },
      )
      .subscribe();
  }

  // Muestra una notificación: mensaje en la app y, si hay permiso, notificación del sistema.
  // Al tocar la del sistema, lleva a la pantalla del enlace (por ejemplo, la sala para comprar).
  private mostrar(n: Notificacion) {
    this.avisos.mostrar(`${n.titulo} ${n.mensaje}`, 'info', 12000);
    this.delSistema(n.titulo, n.mensaje, n.enlace);
  }

  private delSistema(titulo: string, texto: string, enlace?: string | null) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const aviso = new Notification(titulo, { body: texto, icon: 'assets/icons/icon-192x192.png' });
        if (enlace) {
          aviso.onclick = () => {
            window.focus();
            this.router.navigateByUrl(enlace);
          };
        }
      }
    } catch {
      /* algunos navegadores móviles solo permiten notificaciones desde el service worker */
    }
  }

  private async marcarLeidas(ids: number[]) {
    if (!ids.length) return;
    await this.sb.from('notificaciones').update({ leida: true }).in('id', ids);
  }

  // Últimas notificaciones del usuario (para la pestaña "Avisos" del perfil).
  async mias(limite = 30): Promise<Notificacion[]> {
    const id = this.auth.usuarioActual()?.id;
    if (!id) return [];
    const { data, error } = await this.sb
      .from('notificaciones')
      .select('*')
      .eq('usuario_id', id)
      .order('created_at', { ascending: false })
      .limit(limite);
    if (error) throw error;
    return (data ?? []) as Notificacion[];
  }

  // Crea una notificación para otro usuario (por ejemplo, al aceptar o rechazar su propuesta).
  async crear(usuarioId: string, titulo: string, mensaje: string, enlace: string | null = null) {
    const { error } = await this.sb.from('notificaciones').insert([{ usuario_id: usuarioId, titulo, mensaje, enlace }]);
    if (error) throw error;
  }
}
