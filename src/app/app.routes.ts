import { Routes } from '@angular/router';
import { CatalogoComponent } from './componentes/catalogo/catalogo';
import { authGuard } from './guards/auth.guard';
import { adminGuard } from './guards/admin.guard';
import { empleadoGuard } from './guards/empleado.guard';
import { sessionGuard } from './guards/session.guard';

// La cartelera se carga de entrada; el resto de las pantallas se carga bajo demanda (lazy loading).
export const routes: Routes = [
  // La raíz del sitio redirige a la cartelera.
  { path: '', redirectTo: 'catalogo', pathMatch: 'full' },
  // Cartelera: única ruta que se carga de entrada (component), el resto usa loadComponent (lazy).
  { path: 'catalogo', component: CatalogoComponent, title: 'CineWidi · Cartelera' },
  {
    // Detalle de una película. ":id" llega al componente como input gracias a withComponentInputBinding.
    path: 'pelicula/:id',
    loadComponent: () => import('./componentes/detalle-pelicula/detalle-pelicula').then((m) => m.DetallePelicula),
    title: 'CineWidi · Película',
  },
  {
    // Flujo de compra (sala → candy → pago): sessionGuard le asigna un id a la pestaña
    // para poder reservar butacas aunque la persona no tenga cuenta.
    path: 'sala/:funcionId',
    loadComponent: () => import('./componentes/sala/sala').then((m) => m.SalaComponent),
    canActivate: [sessionGuard],
    title: 'CineWidi · Elegí tus butacas',
  },
  {
    path: 'candy',
    loadComponent: () => import('./componentes/candy/candy').then((m) => m.CandyComponent),
    canActivate: [sessionGuard],
    title: 'CineWidi · Candy bar',
  },
  {
    path: 'pago',
    loadComponent: () => import('./componentes/pago/pago').then((m) => m.PagoComponent),
    canActivate: [sessionGuard],
    title: 'CineWidi · Pago',
  },
  {
    // Entrada comprada con su QR (no lleva guard: con el código alcanza).
    path: 'ticket/:codigo',
    loadComponent: () => import('./componentes/ticket/ticket').then((m) => m.TicketComponent),
    title: 'CineWidi · Tu entrada',
  },
  {
    path: 'login',
    loadComponent: () => import('./componentes/login/login').then((m) => m.LoginComponent),
    title: 'CineWidi · Ingresar',
  },
  {
    path: 'registro',
    loadComponent: () => import('./componentes/registro/registro').then((m) => m.RegistroComponent),
    title: 'CineWidi · Crear cuenta',
  },
  {
    // Mi cuenta: solo con sesión iniciada (authGuard).
    path: 'perfil',
    loadComponent: () => import('./componentes/perfil/perfil').then((m) => m.PerfilComponent),
    canActivate: [authGuard],
    title: 'CineWidi · Mi cuenta',
  },
  {
    // Proponer una película (pedido del 10/03): solo con sesión iniciada.
    path: 'proponer',
    loadComponent: () => import('./componentes/proponer/proponer').then((m) => m.ProponerComponent),
    canActivate: [authGuard],
    title: 'CineWidi · Proponer una película',
  },
  {
    // Escáner de QR: solo empleados o admins (empleadoGuard).
    path: 'validar',
    loadComponent: () => import('./componentes/validar/validar').then((m) => m.ValidarComponent),
    canActivate: [empleadoGuard],
    title: 'CineWidi · Validar QR',
  },
  {
    // Panel de administración: admins y roles personalizados (adminGuard).
    path: 'admin',
    loadComponent: () => import('./componentes/admin/admin').then((m) => m.AdminComponent),
    canActivate: [adminGuard],
    title: 'CineWidi · Administración',
  },
  // Cualquier otra URL que no exista vuelve a la cartelera.
  { path: '**', redirectTo: 'catalogo' },
];
