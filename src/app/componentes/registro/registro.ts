import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth';
import { AvisosService } from '../../services/avisos';
import { CampoFechaComponent } from '../compartidos/campo-fecha/campo-fecha';
import { calcularEdad, errorLegible } from '../../core/utilidades';

/** La fecha de nacimiento tiene que ser real: pasada y con una edad razonable. */
// Validador personalizado: devuelve null si está bien o un objeto de error si no.
function fechaNacimientoValida(control: AbstractControl): ValidationErrors | null {
  if (!control.value) return null;
  const edad = calcularEdad(control.value);
  if (edad === null || edad < 0) return { fecha: true };
  if (edad > 110) return { fecha: true };
  return null;
}

@Component({
  selector: 'app-registro',
  imports: [ReactiveFormsModule, RouterLink, CampoFechaComponent],
  templateUrl: './registro.html',
  styleUrl: './registro.css',
})
export class RegistroComponent {
  private auth = inject(AuthService);
  private avisos = inject(AvisosService);
  private router = inject(Router);

  // Opciones que se muestran como fichas.
  readonly tiposSangre = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', '0+', '0-'];
  readonly coloresOjos = ['Marrones', 'Negros', 'Verdes', 'Azules', 'Grises', 'Miel'];

  enviando = signal(false);
  error = signal('');
  // true si Supabase pide confirmar el mail antes de poder ingresar.
  pendienteConfirmacion = signal(false);

  // Datos que pide el enunciado: mail, nombre, apellido, fecha de nacimiento,
  // tipo de sangre, color de ojos y días de vacaciones.
  form = inject(FormBuilder).nonNullable.group({
    nombre: ['', Validators.required],
    apellido: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
    fecha_nacimiento: ['', [Validators.required, fechaNacimientoValida]],
    tipo_sangre: ['', Validators.required],
    color_ojos: ['', Validators.required],
    dias_vacaciones: [14, [Validators.required, Validators.min(0), Validators.max(365)]],
  });

  // true si el campo fue tocado y tiene error (para mostrar el mensaje).
  invalido(campo: string) {
    const c = this.form.get(campo)!;
    return c.touched && c.invalid;
  }

  // Las fichas de tipo de sangre y color de ojos escriben su valor en el formulario.
  elegir(campo: 'tipo_sangre' | 'color_ojos', valor: string) {
    this.form.controls[campo].setValue(valor);
    this.form.controls[campo].markAsTouched();
  }

  async registrar() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.enviando.set(true);
    this.error.set('');
    try {
      // Separa mail y contraseña del resto de los datos y crea la cuenta.
      const { email, password, ...datos } = this.form.getRawValue();
      const conSesion = await this.auth.registrar(email.trim(), password, { ...datos, dias_vacaciones: Number(datos.dias_vacaciones) });
      if (conSesion) {
        this.avisos.exito(`¡Bienvenido/a, ${datos.nombre}! Tu primera compra tiene descuento.`);
        this.router.navigate(['/catalogo']);
      } else {
        this.pendienteConfirmacion.set(true);
      }
    } catch (e) {
      this.error.set(errorLegible(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
