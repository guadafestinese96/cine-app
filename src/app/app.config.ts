import { ApplicationConfig, isDevMode, provideZonelessChangeDetection, LOCALE_ID } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { registerLocaleData } from '@angular/common';
import localeEsAr from '@angular/common/locales/es-AR';
import { routes } from './app.routes';

// Registra el idioma español de Argentina para que los pipes de Angular (DatePipe, etc.)
// muestren fechas y números en formato local (ej. "lunes", "$5.000").
registerLocaleData(localeEsAr);

// Configuración global de la app: acá se registran los "providers" que usa toda la aplicación.
export const appConfig: ApplicationConfig = {
  providers: [
    // Detección de cambios "zoneless": Angular no usa zone.js; la pantalla se actualiza
    // cuando cambian los signals.
    provideZonelessChangeDetection(),
    // Router con las rutas de app.routes.ts.
    provideRouter(
      routes,
      // Permite recibir parámetros de la URL (ej. :id) directamente como input() del componente.
      withComponentInputBinding(),
      // Al cambiar de página vuelve el scroll arriba y permite saltar a anclas (#contenido).
      withInMemoryScrolling({ scrollPositionRestoration: 'top', anchorScrolling: 'enabled' }),
    ),
    // Idioma por defecto de toda la app: es-AR.
    { provide: LOCALE_ID, useValue: 'es-AR' },
    // PWA: el service worker se registra solo en el build de producción
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
