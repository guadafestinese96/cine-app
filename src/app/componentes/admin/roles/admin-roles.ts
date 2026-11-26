import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RolesService } from '../../../services/roles';
import { AvisosService } from '../../../services/avisos';
import { RolPersonalizado, SECCIONES_ADMIN, SECCIONES_SOLO_ADMIN } from '../../../core/modelos';
import { errorLegible } from '../../../core/utilidades';

/**
 * Roles configurables (pedido del 10/03).
 * El admin crea un rol con las pestañas del panel que puede ver (ej. "Analista" → solo Reportes)
 * y después se lo asigna a un usuario en la pestaña Usuarios.
 * Usuarios y Roles no se pueden dar: así nadie con un rol personalizado puede darse más permisos.
 */
// Template inline: formulario a la izquierda y lista de roles a la derecha.
@Component({
  selector: 'app-admin-roles',
  imports: [FormsModule],
  template: `
    <div class="admin-dos">
      <form class="panel" (ngSubmit)="guardar()">
        <h2 class="admin-titulo">{{ rol.id ? 'Editar "' + nombreOriginal + '"' : 'Nuevo rol' }}</h2>
        <div class="campo">
          <label for="rol-nombre">Nombre del rol</label>
          <input id="rol-nombre" class="entrada" name="nombre" [(ngModel)]="rol.nombre" placeholder="Ej.: Analista de reportes" />
        </div>
        <div class="campo">
          <span class="etiqueta">Pestañas que puede ver</span>
          <!-- Fichas de selección múltiple: cada una agrega o saca una pestaña. -->
          <div class="fichas">
            @for (s of configurables; track s.id) {
              <button type="button" class="ficha" [class.activa]="rol.secciones.includes(s.id)" (click)="alternar(s.id)">{{ s.nombre }}</button>
            }
          </div>
          <span class="texto-suave nota">Usuarios y Roles quedan siempre para el administrador.</span>
        </div>
        <div class="acciones-form">
          <button class="boton" type="submit">{{ rol.id ? 'Guardar cambios' : 'Crear rol' }}</button>
          @if (rol.id) {
            <button type="button" class="boton fantasma" (click)="nuevo()">Cancelar</button>
          }
        </div>
      </form>

      <section>
        <p class="texto-suave intro">Después de crear un rol, asignáselo a una persona desde la pestaña Usuarios.</p>
        @for (r of roles(); track r.id) {
          <div class="admin-fila">
            <div class="crece">
              <strong>{{ r.nombre }}</strong>
              <span>{{ nombresDe(r) }}</span>
            </div>
            <button type="button" class="boton fantasma chico" (click)="editar(r)">Editar</button>
            <!-- Eliminar en dos pasos: los usuarios con este rol quedan sin acceso al panel. -->
            @if (confirmando() === r.id) {
              <button type="button" class="boton peligro chico" (click)="eliminar(r)">Sí, eliminar</button>
              <button type="button" class="boton fantasma chico" (click)="confirmando.set(null)">No</button>
            } @else {
              <button type="button" class="boton fantasma chico" (click)="confirmando.set(r.id ?? null)">Eliminar</button>
            }
          </div>
        } @empty {
          <p class="vacio">Todavía no hay roles personalizados.</p>
        }
      </section>
    </div>
  `,
  styles: `
    .nota { display: block; margin-top: 8px; font-size: 0.85rem; }
    .intro { margin-bottom: 12px; }
  `,
})
export class AdminRolesComponent {
  private srv = inject(RolesService);
  private avisos = inject(AvisosService);

  // Las pestañas que se pueden dar en un rol (todas menos Usuarios y Roles).
  readonly configurables = SECCIONES_ADMIN.filter((s) => !SECCIONES_SOLO_ADMIN.includes(s.id));

  roles = signal<RolPersonalizado[]>([]);
  confirmando = signal<number | null>(null);
  // Rol que se está creando o editando (formulario template-driven con [(ngModel)]).
  rol: RolPersonalizado = { nombre: '', secciones: [] };
  nombreOriginal = '';

  constructor() {
    this.cargar();
  }

  async cargar() {
    try {
      this.roles.set(await this.srv.listar());
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Texto con los nombres de las pestañas del rol: "Reportes, Funciones".
  nombresDe(r: RolPersonalizado) {
    const nombres = SECCIONES_ADMIN.filter((s) => r.secciones.includes(s.id)).map((s) => s.nombre);
    return nombres.join(', ') || 'Sin pestañas';
  }

  // Agrega o saca una pestaña del rol.
  alternar(id: string) {
    const s = this.rol.secciones;
    this.rol.secciones = s.includes(id) ? s.filter((x) => x !== id) : [...s, id];
  }

  editar(r: RolPersonalizado) {
    this.rol = { ...r, secciones: [...r.secciones] };
    this.nombreOriginal = r.nombre;
  }

  nuevo() {
    this.rol = { nombre: '', secciones: [] };
    this.nombreOriginal = '';
  }

  async guardar() {
    if (!this.rol.nombre.trim()) {
      this.avisos.error('Ponele un nombre al rol.');
      return;
    }
    if (!this.rol.secciones.length) {
      this.avisos.error('Elegí al menos una pestaña.');
      return;
    }
    try {
      await this.srv.guardar(this.rol);
      this.avisos.exito(this.rol.id ? 'Rol actualizado.' : 'Rol creado. Ahora asignáselo a alguien en Usuarios.');
      this.nuevo();
      await this.cargar();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  async eliminar(r: RolPersonalizado) {
    try {
      await this.srv.eliminar(r);
      this.roles.update((l) => l.filter((x) => x.id !== r.id));
      if (this.rol.id === r.id) this.nuevo();
      this.avisos.exito(`Eliminaste el rol "${r.nombre}".`);
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.confirmando.set(null);
    }
  }
}
