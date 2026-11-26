import { Injectable } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../environments/environment';

/** Único punto de acceso al cliente de Supabase (base de datos, auth y realtime). */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  // Se crea UNA sola vez con la URL y la clave pública del proyecto (environment.ts).
  // Todos los demás servicios usan este mismo "client".
  readonly client: SupabaseClient = createClient(environment.supabaseUrl, environment.supabaseKey);
}
