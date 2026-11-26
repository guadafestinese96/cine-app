import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase';
import { ActividadService } from './actividad';
import { Funcion, Pelicula, Sala } from '../core/modelos';
import { aIsoLocal, formatearFuncion, inicioDelDia, parsearFechaLocal, sumarDias, sumarMinutos } from '../core/utilidades';

/** Minutos obligatorios de limpieza entre el fin de una función y el inicio de la siguiente. */
export const MINUTOS_LIMPIEZA = 30;

// Lo que carga el admin para programar funciones.
export interface PedidoProgramacion {
  pelicula: Pelicula;
  dias: number[]; // 0 = domingo … 6 = sábado
  horas: string[]; // "18:00"
  desde: Date;
  semanas: number;
  formato: string;
  idioma: string;
  precioBase: number | null;
  salaFija: number | null; // null = asignación automática
}

// Cada función de la vista previa: con la sala asignada o con el problema que impide crearla.
export interface FuncionPlanificada {
  inicio: Date;
  fin: Date;
  salaId: number | null;
  salaNombre: string;
  problema: string | null;
}

// Intervalo en que una sala está ocupada (en milisegundos).
interface Ocupacion {
  salaId: number;
  inicio: number;
  fin: number;
}

@Injectable({ providedIn: 'root' })
export class FuncionesService {
  private sb = inject(SupabaseService).client;
  private actividad = inject(ActividadService);

  // Trae cada función junto con su película y su sala (join de Supabase).
  private readonly seleccion = '*, peliculas(*), salas(*)';

  // Lista funciones activas; opcionalmente de una película y/o solo las futuras.
  async listar(filtro: { peliculaId?: number; soloFuturas?: boolean } = {}): Promise<Funcion[]> {
    let consulta = this.sb.from('funciones').select(this.seleccion).order('fecha_hora');
    if (filtro.peliculaId) consulta = consulta.eq('pelicula_id', filtro.peliculaId);
    const { data, error } = await consulta;
    if (error) throw error;
    let funciones = (data ?? []) as Funcion[];
    funciones = funciones.filter((f) => f.activa !== false);
    if (filtro.soloFuturas) {
      const ahora = Date.now();
      funciones = funciones.filter((f) => parsearFechaLocal(f.fecha_hora).getTime() > ahora);
    }
    return funciones;
  }

  // Trae una función con su película y su sala.
  async obtener(id: number): Promise<Funcion | null> {
    const { data, error } = await this.sb.from('funciones').select(this.seleccion).eq('id', id).maybeSingle();
    if (error) throw error;
    return data as Funcion | null;
  }

  /**
   * Arma el calendario pedido (ej. lunes, martes y viernes a las 18 h durante 2 semanas)
   * y asigna a cada función la primera sala libre, respetando duración + 30 min de limpieza.
   * No guarda nada: devuelve la vista previa para que el admin confirme.
   */
  planificar(pedido: PedidoProgramacion, existentes: Funcion[], salas: Sala[], duraciones: Map<number, number>): FuncionPlanificada[] {
    // Paso 1: convierte las funciones existentes en intervalos ocupados (inicio → inicio + duración).
    const ocupadas: Ocupacion[] = existentes.map((f) => {
      const inicio = parsearFechaLocal(f.fecha_hora).getTime();
      const duracion = Number(f.peliculas?.duracion_minutos ?? duraciones.get(Number(f.pelicula_id)) ?? 120);
      return { salaId: Number(f.sala_id), inicio, fin: inicio + duracion * 60_000 };
    });

    // Salas posibles: las activas, o solo la sala fija si el admin eligió una.
    const candidatas = salas.filter((s) => s.activa !== false && (!pedido.salaFija || s.id === pedido.salaFija));
    const duracion = Number(pedido.pelicula.duracion_minutos);
    const estreno = pedido.pelicula.fecha_estreno ? parsearFechaLocal(pedido.pelicula.fecha_estreno) : null;
    const ahora = Date.now();
    const resultado: FuncionPlanificada[] = [];
    const desde = inicioDelDia(pedido.desde);

    // Paso 2: recorre día por día; solo sigue en los días de la semana elegidos.
    for (let d = 0; d < pedido.semanas * 7; d++) {
      const dia = sumarDias(desde, d);
      if (!pedido.dias.includes(dia.getDay())) continue;

      // Paso 3: por cada horario arma la función (inicio y fin según la duración de la película).
      for (const hora of [...pedido.horas].sort()) {
        const [hh, mm] = hora.split(':').map(Number);
        const inicio = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), hh, mm);
        const fin = sumarMinutos(inicio, duracion);
        const item: FuncionPlanificada = { inicio, fin, salaId: null, salaNombre: '', problema: null };

        // Validaciones: no se programan funciones en el pasado ni antes del estreno.
        if (inicio.getTime() <= ahora) {
          item.problema = 'El horario ya pasó';
        } else if (estreno && inicio < estreno) {
          item.problema = 'Es anterior a la fecha de estreno';
        } else {
          // Paso 4: primera sala sin superposición. Si la encuentra, la anota como ocupada
          // para que las siguientes funciones del mismo lote no la pisen.
          const libre = candidatas.find((s) => !this.haySuperposicion(ocupadas, s.id, inicio.getTime(), fin.getTime()));
          if (libre) {
            item.salaId = libre.id;
            item.salaNombre = libre.nombre;
            ocupadas.push({ salaId: libre.id, inicio: inicio.getTime(), fin: fin.getTime() });
          } else {
            item.problema = pedido.salaFija ? 'La sala elegida está ocupada' : 'No hay salas libres en ese horario';
          }
        }
        resultado.push(item);
      }
    }
    return resultado;
  }

  /** Dos funciones chocan si alguna empieza antes de que la otra termine + 30 minutos. */
  private haySuperposicion(ocupadas: Ocupacion[], salaId: number, inicio: number, fin: number): boolean {
    // Compara intervalos agrandados 30 min: chocan si cada una empieza antes de que la otra termine + limpieza.
    const margen = MINUTOS_LIMPIEZA * 60_000;
    return ocupadas.some((o) => o.salaId === salaId && inicio < o.fin + margen && o.inicio < fin + margen);
  }

  // Inserta en la base solo las funciones de la vista previa que tienen sala y no tienen problema.
  async crear(pedido: PedidoProgramacion, plan: FuncionPlanificada[]): Promise<number> {
    const filas = plan
      .filter((p) => p.salaId && !p.problema)
      .map((p) => ({
        pelicula_id: pedido.pelicula.id,
        sala_id: p.salaId,
        fecha_hora: aIsoLocal(p.inicio),
        formato: pedido.formato,
        idioma: pedido.idioma,
        precio_base: pedido.precioBase,
      }));
    if (!filas.length) return 0;
    const { error } = await this.sb.from('funciones').insert(filas);
    if (error) throw error;

    // Arma un texto con todas las funciones creadas para el log de actividad.
    const detalle = plan
      .filter((p) => p.salaId && !p.problema)
      .map((p) => `${formatearFuncion(p.inicio)} (${p.salaNombre})`)
      .join('; ');
    await this.actividad.registrar(
      filas.length === 1 ? 'Creó función' : `Creó ${filas.length} funciones`,
      `"${pedido.pelicula.nombre}" ${pedido.formato} ${pedido.idioma}: ${detalle}`,
    );
    return filas.length;
  }

  // Cambia el precio propio de una función (null = usa el precio general) y lo anota en el log.
  async cambiarPrecio(funcion: Funcion, precio: number | null) {
    const { error } = await this.sb.from('funciones').update({ precio_base: precio }).eq('id', funcion.id);
    if (error) throw error;
    await this.actividad.registrar(
      'Modificó precio de función',
      `"${funcion.peliculas?.nombre}" ${formatearFuncion(funcion.fecha_hora)}: ${funcion.precio_base ?? 'general'} → ${precio ?? 'general'}`,
    );
  }

  /**
   * El cine cancela una función completa (pedido del 10/03). Todo pasa en la función SQL
   * cancelar_funcion, dentro de UNA transacción: se cancelan las compras, se acredita el total
   * a cada comprador, se liberan las butacas y se avisa a todos. Si algo falla, no cambia nada.
   * Devuelve cuántas compras se cancelaron.
   */
  async cancelar(funcion: Funcion, motivo: string): Promise<number> {
    const { data, error } = await this.sb.rpc('cancelar_funcion', { p_funcion: funcion.id, p_motivo: motivo });
    if (error) throw new Error(error.message);
    const afectadas = Number(data ?? 0);
    await this.actividad.registrar(
      'Canceló función',
      `"${funcion.peliculas?.nombre}" ${formatearFuncion(funcion.fecha_hora)} · ${afectadas} compra(s) pasadas a crédito` +
        (motivo ? ` · Motivo: ${motivo}` : ''),
    );
    return afectadas;
  }

  /** Solo se pueden borrar funciones sin entradas vendidas. */
  async eliminar(funcion: Funcion) {
    // Cuenta compras pagadas de la función: si hay alguna, no se deja borrar.
    const { count } = await this.sb
      .from('compras')
      .select('id', { count: 'exact', head: true })
      .eq('funcion_id', funcion.id)
      .eq('estado', 'pagada');
    if (count) throw new Error('No se puede eliminar: la función ya tiene entradas vendidas.');
    const { error } = await this.sb.from('funciones').delete().eq('id', funcion.id);
    if (error) throw error;
    await this.actividad.registrar(
      'Eliminó función',
      `"${funcion.peliculas?.nombre}" ${formatearFuncion(funcion.fecha_hora)} (${funcion.salas?.nombre ?? 'Sala ' + funcion.sala_id})`,
    );
  }
}
