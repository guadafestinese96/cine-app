import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth';
import { LogActividad } from '../core/modelos';

/** Log de actividad del panel de administración: quién hizo qué y cuándo. */
@Injectable({ providedIn: 'root' })
export class ActividadService {
  private sb = inject(SupabaseService).client;
  private auth = inject(AuthService);

  // Inserta una fila en logs_actividad con el mail de quien está logueado, la acción y el detalle.
  // La llaman los demás servicios cada vez que se crea o modifica algo.
  async registrar(accion: string, detalle = '') {
    const { error } = await this.sb.from('logs_actividad').insert([
      //Si hay usuario me devuelve el email y sino undefind
      { usuario_email: this.auth.usuarioActual()?.email ?? 'anónimo', accion, detalle },
    ]);
    // Si falla el log no se corta la operación principal: solo se avisa en consola.
    if (error) console.warn('No se pudo registrar la actividad', error);
  }

  // Trae los últimos registros (por defecto 200), del más nuevo al más viejo.
  async listar(limite = 200): Promise<LogActividad[]> {
    const { data, error } = await this.sb
      .from('logs_actividad')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limite);
    if (error) throw error;
    return data ?? [];
  }
}
