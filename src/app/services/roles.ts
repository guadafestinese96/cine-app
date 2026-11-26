import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase';
import { ActividadService } from './actividad';
import { RolPersonalizado, SECCIONES_SOLO_ADMIN, Usuario } from '../core/modelos';

/**
 * Roles configurables del panel (pedido del 10/03).
 * Un rol personalizado = un nombre + las pestañas del admin que puede ver (ej. "Analista" → Reportes).
 * Después se le asigna a un usuario desde la pestaña Usuarios.
 */
@Injectable({ providedIn: 'root' })
export class RolesService {
  private sb = inject(SupabaseService).client;
  private actividad = inject(ActividadService);

  async listar(): Promise<RolPersonalizado[]> {
    const { data, error } = await this.sb.from('roles_personalizados').select('*').order('nombre');
    if (error) throw error;
    return (data ?? []) as RolPersonalizado[];
  }

  /** Crea o edita un rol. Las pestañas Usuarios y Roles nunca se guardan: son solo del admin. */
  async guardar(rol: RolPersonalizado) {
    const fila = {
      nombre: rol.nombre.trim(),
      secciones: rol.secciones.filter((s) => !(SECCIONES_SOLO_ADMIN as string[]).includes(s)),
    };
    const { error } = rol.id
      ? await this.sb.from('roles_personalizados').update(fila).eq('id', rol.id)
      : await this.sb.from('roles_personalizados').insert([fila]);
    if (error) throw new Error(error.code === '23505' ? 'Ya existe un rol con ese nombre.' : error.message);
    await this.actividad.registrar(rol.id ? 'Editó rol' : 'Creó rol', `${fila.nombre}: ${fila.secciones.join(', ') || 'sin pestañas'}`);
  }

  /** Borra un rol. Los usuarios que lo tenían quedan sin rol personalizado (on delete set null). */
  async eliminar(rol: RolPersonalizado) {
    const { error } = await this.sb.from('roles_personalizados').delete().eq('id', rol.id);
    if (error) throw error;
    await this.actividad.registrar('Eliminó rol', rol.nombre);
  }

  /** Asigna (o quita, con null) el rol personalizado de un usuario. */
  async asignar(usuario: Usuario, rol: RolPersonalizado | null) {
    const { error } = await this.sb
      .from('usuarios')
      .update({ rol_personalizado_id: rol?.id ?? null })
      .eq('id', usuario.id);
    if (error) throw error;
    await this.actividad.registrar('Asignó rol del panel', `${usuario.email}: ${rol?.nombre ?? 'sin rol del panel'}`);
  }
}
