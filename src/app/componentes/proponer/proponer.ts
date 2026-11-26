import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PropuestasService } from '../../services/propuestas';
import { AvisosService } from '../../services/avisos';
import { Propuesta } from '../../core/modelos';
import { errorLegible } from '../../core/utilidades';

/**
 * Proponer una película (pedido del 10/03).
 * El cliente manda título, descripción y por qué la quiere ver en el cine.
 * Solo puede tener una propuesta pendiente: mientras espera la respuesta, el formulario no se muestra.
 */
@Component({
  selector: 'app-proponer',
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './proponer.html',
  styleUrl: './proponer.css',
})
export class ProponerComponent {
  private srv = inject(PropuestasService);
  private avisos = inject(AvisosService);

  cargando = signal(true);
  enviando = signal(false);
  propuestas = signal<Propuesta[]>([]);
  // La propuesta que está esperando respuesta (si hay una, no puede mandar otra).
  pendiente = computed(() => this.propuestas().find((p) => p.estado === 'pendiente') ?? null);
  anteriores = computed(() => this.propuestas().filter((p) => p.estado !== 'pendiente'));

  // Límites de caracteres (iguales a los de la tabla en la base).
  readonly maxTitulo = 120;
  readonly maxTexto = 1000;

  form = inject(FormBuilder).nonNullable.group({
    titulo: ['', [Validators.required, Validators.maxLength(this.maxTitulo)]],
    descripcion: ['', [Validators.required, Validators.maxLength(this.maxTexto)]],
    motivo: ['', [Validators.required, Validators.maxLength(this.maxTexto)]],
  });

  constructor() {
    this.cargar();
  }

  async cargar() {
    try {
      this.propuestas.set(await this.srv.mias());
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.cargando.set(false);
    }
  }

  // true si el campo fue tocado y tiene error (para mostrar el mensaje).
  invalido(campo: 'titulo' | 'descripcion' | 'motivo') {
    const c = this.form.controls[campo];
    return c.touched && c.invalid;
  }

  async enviar() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.enviando.set(true);
    try {
      await this.srv.enviar(this.form.getRawValue());
      this.avisos.exito('¡Gracias! Recibimos tu propuesta. Te avisamos cuando la revisemos.');
      this.form.reset();
      await this.cargar();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.enviando.set(false);
    }
  }

  textoEstado(p: Propuesta) {
    return p.estado === 'aceptada' ? 'Aceptada' : p.estado === 'rechazada' ? 'No aceptada' : 'En revisión';
  }
}
