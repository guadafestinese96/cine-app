import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth';
import { SECCIONES_ADMIN, SeccionAdmin } from '../../core/modelos';
import { AdminReportesComponent } from './reportes/admin-reportes';
import { AdminPeliculasComponent } from './peliculas/admin-peliculas';
import { AdminPropuestasComponent } from './propuestas/admin-propuestas';
import { AdminFuncionesComponent } from './funciones/admin-funciones';
import { AdminSalasComponent } from './salas/admin-salas';
import { AdminCandyComponent } from './candy/admin-candy';
import { AdminBeneficiosComponent } from './beneficios/admin-beneficios';
import { AdminUsuariosComponent } from './usuarios/admin-usuarios';
import { AdminRolesComponent } from './roles/admin-roles';
import { AdminActividadComponent } from './actividad/admin-actividad';

/**
 * Panel de administración: cada pestaña es un componente independiente.
 * Las pestañas (SECCIONES_ADMIN) están en core/modelos.ts porque también las usan los roles configurables.
 */
@Component({
  selector: 'app-admin',
  imports: [
    AdminReportesComponent,
    AdminPeliculasComponent,
    AdminPropuestasComponent,
    AdminFuncionesComponent,
    AdminSalasComponent,
    AdminCandyComponent,
    AdminBeneficiosComponent,
    AdminUsuariosComponent,
    AdminRolesComponent,
    AdminActividadComponent,
  ],
  templateUrl: './admin.html',
  styleUrl: './admin.css',
})
export class AdminComponent {
  private router = inject(Router);
  private auth = inject(AuthService);

  // Solo las pestañas que este usuario puede ver: todas si es admin, o las de su rol personalizado.
  readonly secciones = computed(() => SECCIONES_ADMIN.filter((s) => this.auth.seccionesPermitidas().includes(s.id)));

  // Viene del query param de la URL (/admin?seccion=funciones) gracias a withComponentInputBinding.
  seccion = input<string>();
  // Pestaña activa: la de la URL si existe y tiene permiso; si no, la primera que puede ver.
  // Así, aunque alguien escriba a mano ?seccion=usuarios, no ve una pestaña que no le corresponde.
  activa = computed<SeccionAdmin | null>(
    () => this.secciones().find((s) => s.id === this.seccion())?.id ?? this.secciones()[0]?.id ?? null,
  );

  // Cambia la pestaña escribiendo el query param en la URL (así un F5 deja la misma pestaña).
  // replaceUrl evita llenar el historial del navegador.
  ir(id: SeccionAdmin) {
    this.router.navigate([], { queryParams: { seccion: id }, replaceUrl: true });
  }
}
