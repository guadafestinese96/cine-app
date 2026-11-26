import { Component, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { AuthService } from '../../services/auth';
import { ComprasService } from '../../services/compras';

@Component({
  selector: 'app-navbar',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './navbar.html',
  styleUrl: './navbar.css',
})
export class NavbarComponent {
  // Públicos para el template: auth (usuario y rol) y compras (butacas en espera).
  auth = inject(AuthService);
  compras = inject(ComprasService);
  // Si el menú lateral de la cuenta está abierto.
  menuAbierto = signal(false);

  constructor() {
    // Cada vez que termina una navegación se cierra el menú.
    // takeUntilDestroyed cancela la suscripción automáticamente.
    inject(Router)
      .events.pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.menuAbierto.set(false));
  }

  // Iniciales para el avatar (nombre + apellido, o la primera letra del mail).
  iniciales(): string {
    const u = this.auth.usuarioActual();
    if (!u) return '';
    return ((u.nombre?.[0] ?? '') + (u.apellido?.[0] ?? '') || u.email[0]).toUpperCase();
  }

  // Cierra el menú y la sesión.
  cerrarSesion() {
    this.menuAbierto.set(false);
    this.auth.cerrarSesion();
  }
}
