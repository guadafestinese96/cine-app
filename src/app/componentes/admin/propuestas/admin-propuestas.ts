import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { PropuestasService } from '../../../services/propuestas';
import { AuthService } from '../../../services/auth';
import { AvisosService } from '../../../services/avisos';
import { Propuesta } from '../../../core/modelos';
import { errorLegible } from '../../../core/utilidades';

/**
 * Propuestas de películas de los clientes (pedido del 10/03).
 * El admin las acepta o rechaza. Al aceptar, se abre la pestaña Películas con el formulario
 * de "Nueva película" ya cargado con el título y la descripción de la propuesta.
 */
// Template inline: fichas de filtro y una tarjeta por propuesta con sus botones.
@Component({
  selector: 'app-admin-propuestas',
  imports: [DatePipe],
  template: `
    <p class="texto-suave intro">
      Los clientes pueden proponer películas que no están en cartelera (una propuesta a la vez).
      Al aceptar una, se abre "Nueva película" con sus datos para completar el resto.
    </p>
    <div class="fichas filtros" role="group" aria-label="Filtrar propuestas">
      <button type="button" class="ficha" [class.activa]="filtro() === 'pendiente'" (click)="filtro.set('pendiente')">
        Pendientes ({{ cantidadPendientes() }})
      </button>
      <button type="button" class="ficha" [class.activa]="filtro() === 'todas'" (click)="filtro.set('todas')">Todas</button>
    </div>

    @for (p of visibles(); track p.id) {
      <article class="panel propuesta" [class.apagada]="p.estado !== 'pendiente'">
        <div class="cabecera">
          <h3>{{ p.titulo }}</h3>
          <span class="estado">{{ textoEstado(p) }}</span>
        </div>
        <p class="texto-suave chico">{{ p.usuario_email }} · {{ p.created_at | date: 'd/M/yyyy HH:mm' }}</p>
        <p>{{ p.descripcion }}</p>
        <p class="texto-suave"><strong>Por qué:</strong> {{ p.motivo }}</p>
        @if (p.estado === 'pendiente') {
          <div class="acciones-form">
            <button type="button" class="boton chico" [disabled]="procesando()" (click)="aceptar(p)">Aceptar y crear película</button>
            <button type="button" class="boton fantasma chico" [disabled]="procesando()" (click)="rechazar(p)">Rechazar</button>
          </div>
        }
      </article>
    } @empty {
      <p class="vacio">{{ filtro() === 'pendiente' ? 'No hay propuestas pendientes.' : 'Todavía no hay propuestas.' }}</p>
    }
  `,
  styles: `
    .intro { margin-bottom: 14px; max-width: 70ch; }
    .filtros { margin-bottom: 16px; }
    .propuesta { margin-bottom: 14px; }
    .propuesta p { margin: 6px 0; }
    .propuesta.apagada { opacity: 0.6; }
    .cabecera { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .cabecera h3 { margin: 0; }
    .estado { font-size: 0.8rem; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--linea-fuerte); white-space: nowrap; }
    .chico { font-size: 0.85rem; }
  `,
})
export class AdminPropuestasComponent {
  private srv = inject(PropuestasService);
  private auth = inject(AuthService);
  private avisos = inject(AvisosService);
  private router = inject(Router);

  propuestas = signal<Propuesta[]>([]);
  filtro = signal<'pendiente' | 'todas'>('pendiente');
  procesando = signal(false);

  cantidadPendientes = computed(() => this.propuestas().filter((p) => p.estado === 'pendiente').length);
  visibles = computed(() => (this.filtro() === 'todas' ? this.propuestas() : this.propuestas().filter((p) => p.estado === 'pendiente')));

  constructor() {
    this.cargar();
  }

  async cargar() {
    try {
      this.propuestas.set(await this.srv.listar());
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  textoEstado(p: Propuesta) {
    return p.estado === 'aceptada' ? 'Aceptada' : p.estado === 'rechazada' ? 'Rechazada' : 'Pendiente';
  }

  // Acepta y lleva a la pestaña Películas, que lee la propuesta de PropuestasService.paraCrear
  // y llena el formulario de "Nueva película".
  async aceptar(p: Propuesta) {
    this.procesando.set(true);
    try {
      await this.srv.aceptar(p);
      if (this.auth.seccionesPermitidas().includes('peliculas')) {
        this.router.navigate([], { queryParams: { seccion: 'peliculas' }, replaceUrl: true });
      } else {
        this.avisos.exito(`Aceptaste "${p.titulo}". Pedile a un administrador que la cargue en Películas.`);
        await this.cargar();
      }
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.procesando.set(false);
    }
  }

  async rechazar(p: Propuesta) {
    this.procesando.set(true);
    try {
      await this.srv.rechazar(p);
      this.avisos.exito(`Rechazaste "${p.titulo}". Le avisamos a ${p.usuario_email}.`);
      await this.cargar();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.procesando.set(false);
    }
  }
}
