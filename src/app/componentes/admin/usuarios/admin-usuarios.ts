import { Component, computed, inject, signal } from '@angular/core';
import { UsuariosService } from '../../../services/usuarios';
import { RolesService } from '../../../services/roles';
import { AuthService } from '../../../services/auth';
import { AvisosService } from '../../../services/avisos';
import { Rol, RolPersonalizado, Usuario } from '../../../core/modelos';
import { calcularEdad, errorLegible } from '../../../core/utilidades';

/** Alta de empleados y administradores: la persona se registra y acá se le asigna el rol. */
// Template inline: buscador y tabla de usuarios con fichas para cambiar el rol.
// El admin no puede cambiar su propio rol (el botón queda deshabilitado).
@Component({
  selector: 'app-admin-usuarios',
  template: `
    <p class="texto-suave intro">
      Para sumar un empleado, pedile que cree su cuenta desde "Crear cuenta" y después asignale el rol acá.
      Los empleados solo ven el validador de QR; los administradores, todo el panel.
      En "Panel" podés darle a alguien un rol personalizado (se crean en la pestaña Roles) para que vea solo algunas pestañas.
    </p>
    <div class="campo buscador">
      <input class="entrada" type="search" placeholder="Buscar por nombre o mail" aria-label="Buscar usuario"
        [value]="busqueda()" (input)="busqueda.set($any($event.target).value)" />
    </div>
    <div class="tabla-envoltura">
      <table class="tabla">
        <thead>
          <tr><th>Nombre</th><th>Mail</th><th class="num">Edad</th><th class="num">Puntos</th><th class="num">Crédito</th><th>Rol</th><th>Panel</th></tr>
        </thead>
        <tbody>
          @for (u of filtrados(); track u.id) {
            <tr>
              <td>{{ u.nombre }} {{ u.apellido }}</td>
              <td>{{ u.email }}</td>
              <td class="num">{{ edad(u) ?? '—' }}</td>
              <td class="num">{{ u.puntos }}</td>
              <td class="num">\${{ u.credito }}</td>
              <td>
                <div class="fichas roles">
                  @for (r of roles; track r.valor) {
                    <button type="button" class="ficha" [class.activa]="u.rol === r.valor"
                      [disabled]="u.id === auth.usuarioActual()?.id" (click)="cambiar(u, r.valor)">{{ r.nombre }}</button>
                  }
                </div>
              </td>
              <!-- Rol personalizado del panel (pedido del 10/03). El admin ya ve todo, así que no se le asigna. -->
              <td>
                @if (u.rol === 'admin') {
                  <span class="texto-suave">Todo el panel</span>
                } @else {
                  <select class="entrada rol-panel" [attr.aria-label]="'Rol del panel de ' + u.email"
                    [disabled]="u.id === auth.usuarioActual()?.id"
                    (change)="asignarRol(u, $any($event.target).value)">
                    <option value="" [selected]="!u.rol_personalizado_id">Sin acceso</option>
                    @for (r of rolesPanel(); track r.id) {
                      <option [value]="r.id" [selected]="u.rol_personalizado_id === r.id">{{ r.nombre }}</option>
                    }
                  </select>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="7" class="texto-suave">No hay usuarios que coincidan.</td></tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    .intro { margin-bottom: 16px; max-width: 70ch; }
    .buscador { max-width: 380px; }
    .roles { flex-wrap: nowrap; }
    .roles .ficha { min-height: 30px; padding: 4px 10px; font-size: 0.8rem; }
    .rol-panel { min-height: 32px; padding: 4px 8px; font-size: 0.85rem; min-width: 150px; }
  `,
})
export class AdminUsuariosComponent {
  private srv = inject(UsuariosService);
  private rolesSrv = inject(RolesService);
  private avisos = inject(AvisosService);
  // Se usa en el template para saber quién es el admin logueado.
  auth = inject(AuthService);

  // Roles posibles con el texto de cada ficha.
  readonly roles: { valor: Rol; nombre: string }[] = [
    { valor: 'cliente', nombre: 'Cliente' },
    { valor: 'empleado', nombre: 'Empleado' },
    { valor: 'admin', nombre: 'Admin' },
  ];

  usuarios = signal<Usuario[]>([]);
  // Roles personalizados creados en la pestaña Roles.
  rolesPanel = signal<RolPersonalizado[]>([]);
  busqueda = signal('');
  // Usuarios cuyo nombre, apellido o mail contienen el texto buscado.
  filtrados = computed(() => {
    const t = this.busqueda().toLowerCase().trim();
    return this.usuarios().filter((u) => !t || `${u.nombre} ${u.apellido} ${u.email}`.toLowerCase().includes(t));
  });

  constructor() {
    this.cargar();
  }

  // Trae todos los usuarios.
  async cargar() {
    try {
      this.usuarios.set(await this.srv.listar());
      // Si todavía no se corrió la migración de roles, la lista queda vacía.
      this.rolesPanel.set(await this.rolesSrv.listar().catch(() => []));
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Asigna (o quita) el rol personalizado del panel. valor = id del rol, o "" para "Sin acceso".
  async asignarRol(u: Usuario, valor: string) {
    const rol = this.rolesPanel().find((r) => String(r.id) === valor) ?? null;
    try {
      await this.rolesSrv.asignar(u, rol);
      this.usuarios.update((l) => l.map((x) => (x.id === u.id ? { ...x, rol_personalizado_id: rol?.id ?? null } : x)));
      this.avisos.exito(rol ? `${u.email} ahora tiene el rol "${rol.nombre}".` : `${u.email} ya no tiene acceso al panel.`);
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Edad calculada con la fecha de nacimiento (para la columna Edad).
  edad(u: Usuario) {
    return calcularEdad(u.fecha_nacimiento);
  }

  // Cambia el rol en la base y actualiza solo esa fila en la lista (sin volver a cargar todo).
  async cambiar(u: Usuario, rol: Rol) {
    if (u.rol === rol) return;
    try {
      await this.srv.cambiarRol(u, rol);
      this.usuarios.update((l) => l.map((x) => (x.id === u.id ? { ...x, rol } : x)));
      this.avisos.exito(`${u.email} ahora es ${rol}.`);
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }
}
