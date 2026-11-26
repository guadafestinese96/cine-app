import { Component, effect, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NavbarComponent } from './componentes/navbar/navbar';
import { AvisosComponent } from './componentes/compartidos/avisos/avisos';
import { AuthService } from './services/auth';
import { NotificacionesService } from './services/notificaciones';
import { ConfiguracionService } from './services/configuracion';

// Componente raíz: es lo primero que se dibuja. Contiene la barra de navegación,
// el <router-outlet> (donde se cargan las páginas) y los avisos flotantes.
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, NavbarComponent, AvisosComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  private auth = inject(AuthService);
  private notificaciones = inject(NotificacionesService);

  constructor() {
    // Al arrancar la app se leen los precios y parámetros desde la tabla "configuracion".
    inject(ConfiguracionService).cargar();
    // Cada vez que alguien inicia sesión se revisan sus alertas de estreno
    effect(() => {
      const usuario = this.auth.usuarioActual();
      // Escucha en tiempo real sus notificaciones (lista de espera, función cancelada, propuestas).
      // Si cierra sesión (usuario null), se corta el canal.
      this.notificaciones.escuchar(usuario);
      if (usuario) this.notificaciones.revisar(usuario);
    });
  }
}
