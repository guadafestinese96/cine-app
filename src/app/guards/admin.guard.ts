import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth';

/** Panel de administración: admins y usuarios con un rol personalizado. Un cliente vuelve a la cartelera. */
export const adminGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  // Espera a que se restaure la sesión (si no, después de un F5 parecería que no hay usuario).
  await auth.esperarInicio();
  if (!auth.estaAutenticado()) return router.createUrlTree(['/login'], { queryParams: { volver: state.url } });
  // Entra el admin y también quien tenga un rol personalizado con alguna pestaña del panel.
  // Qué pestañas ve cada uno lo decide después el componente del panel.
  return auth.puedeEntrarAlPanel() ? true : router.createUrlTree(['/catalogo']);
};
