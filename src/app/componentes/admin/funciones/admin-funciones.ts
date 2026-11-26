import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FuncionesService, FuncionPlanificada, PedidoProgramacion } from '../../../services/funciones';
import { PeliculasService } from '../../../services/peliculas';
import { SalaService } from '../../../services/sala';
import { ConfiguracionService } from '../../../services/configuracion';
import { AvisosService } from '../../../services/avisos';
import { ListaEsperaService } from '../../../services/lista-espera';
import { AtajoFecha, CampoFechaComponent } from '../../compartidos/campo-fecha/campo-fecha';
import { FORMATOS, Funcion, IDIOMAS, Pelicula, Sala } from '../../../core/modelos';
import {
  aFechaIso, errorLegible, etiquetaDia, formatearFuncion, formatearHora, inicioDelDia, parsearFechaLocal, sumarDias,
} from '../../../core/utilidades';

// Días para las fichas (n = número de día de JavaScript: 0 domingo … 6 sábado).
const DIAS_SEMANA = [
  { n: 1, corto: 'Lun' }, { n: 2, corto: 'Mar' }, { n: 3, corto: 'Mié' }, { n: 4, corto: 'Jue' },
  { n: 5, corto: 'Vie' }, { n: 6, corto: 'Sáb' }, { n: 0, corto: 'Dom' },
];
// Horarios que aparecen como fichas para elegir con un toque (pedido del mail del 28/02: menos scroll).
const HORARIOS_FRECUENTES = ['13:00', '14:30', '15:30', '16:00', '17:30', '18:00', '19:00', '20:00', '20:30', '21:30', '22:00', '23:00'];

@Component({
  selector: 'app-admin-funciones',
  imports: [FormsModule, CampoFechaComponent],
  templateUrl: './admin-funciones.html',
  styles: `
    .vista-previa { margin-top: 18px; }
    .plan { list-style: none; padding: 0; margin: 12px 0; max-height: 320px; overflow-y: auto; font-size: 0.9rem; }
    .plan li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--linea); }
    .plan li.problema { color: var(--error); }
    .hora-libre { display: flex; gap: 8px; margin-top: 10px; }
    .hora-libre .entrada { width: 110px; }
    .dia-titulo { margin: 22px 0 6px; font-size: 0.9rem; color: var(--bronce-claro); }
    .dia-titulo::first-letter { text-transform: uppercase; }
    .precio-funcion { width: 100px; min-height: 34px; padding: 4px 8px; }
    .en-espera { font-size: 0.8rem; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--bronce-claro); color: var(--bronce-claro); white-space: nowrap; }
    .cancelar-funcion { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 0 14px; border-bottom: 1px solid var(--linea); }
    .cancelar-funcion .entrada { flex: 1; min-width: 200px; }
    .hora { font-weight: 800; font-size: 1.1rem; color: var(--bronce-claro); width: 56px; }
  `,
})
export class AdminFuncionesComponent {
  private funcionesSrv = inject(FuncionesService);
  private peliculasSrv = inject(PeliculasService);
  private salaSrv = inject(SalaService);
  private avisos = inject(AvisosService);
  private listaEspera = inject(ListaEsperaService);
  config = inject(ConfiguracionService);

  readonly formatos = FORMATOS;
  readonly idiomas = IDIOMAS;
  readonly diasSemana = DIAS_SEMANA;
  readonly horariosFrecuentes = HORARIOS_FRECUENTES;
  // Atajos de fecha para el campo "Desde": Hoy, Mañana, próximo jueves y próximo lunes.
  readonly atajosDesde: AtajoFecha[] = (() => {
    const hoy = inicioDelDia(new Date());
    return [
      { etiqueta: 'Hoy', fecha: hoy },
      { etiqueta: 'Mañana', fecha: sumarDias(hoy, 1) },
      { etiqueta: 'Próximo jueves', fecha: sumarDias(hoy, (4 - hoy.getDay() + 7) % 7 || 7) },
      { etiqueta: 'Próximo lunes', fecha: sumarDias(hoy, (1 - hoy.getDay() + 7) % 7 || 7) },
    ];
  })();

  // Datos de la base.
  peliculas = signal<Pelicula[]>([]);
  salas = signal<Sala[]>([]);
  funciones = signal<Funcion[]>([]);

  // Cada cambio en el pedido borra el plan (plan.set([])) para no confirmar una vista previa vieja.
  // Pedido
  peliculaId = signal<number | null>(null);
  formato = signal('2D');
  idioma = signal('Castellano');
  dias = signal<number[]>([]);
  horas = signal<string[]>([]);
  horaLibre = signal('');
  desde = aFechaIso(new Date());
  semanas = signal(1);
  salaFija = signal<number | null>(null);
  precio: number | null = null;

  // Vista previa calculada por FuncionesService.planificar().
  plan = signal<FuncionPlanificada[]>([]);
  guardando = signal(false);
  filtroPelicula = signal<number | null>(null);

  // Lista de espera: cuántas personas esperan en cada función (id de función → cantidad).
  enEspera = signal<Map<number, number>>(new Map());
  // Cancelación de una función por el cine (pedido del 10/03): id de la función que se está
  // por cancelar (muestra el campo del motivo) y el motivo escrito.
  cancelando = signal<number | null>(null);
  motivo = '';

  // Película elegida (objeto completo) y cantidad de funciones válidas de la vista previa.
  pelicula = computed(() => this.peliculas().find((p) => p.id === this.peliculaId()) ?? null);
  validas = computed(() => this.plan().filter((p) => !p.problema).length);

  // Agrupa las próximas funciones por día (Map con clave "YYYY-MM-DD") para la lista de la derecha.
  // Respeta el filtro por película y muestra como máximo 21 días.
  proximas = computed(() => {
    const ahora = Date.now();
    const grupos = new Map<string, { etiqueta: string; funciones: Funcion[] }>();
    for (const f of this.funciones()) {
      const fecha = parsearFechaLocal(f.fecha_hora);
      if (fecha.getTime() < ahora) continue;
      if (this.filtroPelicula() && Number(f.pelicula_id) !== this.filtroPelicula()) continue;
      const clave = aFechaIso(fecha);
      if (!grupos.has(clave)) grupos.set(clave, { etiqueta: etiquetaDia(fecha), funciones: [] });
      grupos.get(clave)!.funciones.push(f);
    }
    return [...grupos.values()].slice(0, 21);
  });

  constructor() {
    this.cargar();
  }

  // Carga configuración, películas activas, salas activas y funciones (en paralelo).
  async cargar() {
    try {
      await this.config.cargar();
      const [peliculas, salas, funciones] = await Promise.all([
        this.peliculasSrv.listar(true),
        this.salaSrv.listar(false),
        this.funcionesSrv.listar(),
      ]);
      this.peliculas.set(peliculas.filter((p) => p.activa !== false));
      this.salas.set(salas);
      this.funciones.set(funciones);
      await this.cargarEspera();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Procesa los turnos vencidos de las funciones con gente esperando y cuenta cuántos quedan.
  // Si la migración de lista de espera no se corrió, simplemente no se muestran los contadores.
  async cargarEspera() {
    try {
      const antes = await this.listaEspera.personasPorFuncion();
      await Promise.all([...antes.keys()].map((id) => this.listaEspera.avanzar(id)));
      this.enEspera.set(await this.listaEspera.personasPorFuncion());
    } catch {
      this.enEspera.set(new Map());
    }
  }

  // Agrega o saca un día de la selección.
  alternarDia(n: number) {
    this.dias.update((d) => (d.includes(n) ? d.filter((x) => x !== n) : [...d, n]));
    this.plan.set([]);
  }

  // Atajos: todos los días, lunes a viernes o viernes a domingo.
  diasAtajo(tipo: 'todos' | 'semana' | 'finde') {
    this.dias.set(tipo === 'todos' ? [0, 1, 2, 3, 4, 5, 6] : tipo === 'semana' ? [1, 2, 3, 4, 5] : [5, 6, 0]);
    this.plan.set([]);
  }

  // Agrega o saca un horario (la lista queda ordenada).
  alternarHora(h: string) {
    this.horas.update((l) => (l.includes(h) ? l.filter((x) => x !== h) : [...l, h].sort()));
    this.plan.set([]);
  }

  /** Acepta "1830", "18:30" o "18.30" */
  agregarHoraLibre() {
    // Deja solo los números y completa a 4 dígitos: "1830" → hh=18, mm=30.
    const limpio = this.horaLibre().replace(/\D/g, '').padStart(4, '0').slice(-4);
    const hh = Number(limpio.slice(0, 2));
    const mm = Number(limpio.slice(2));
    if (hh > 23 || mm > 59 || !this.horaLibre().trim()) {
      this.avisos.error('Escribí la hora como 18:30.');
      return;
    }
    const hora = `${limpio.slice(0, 2)}:${limpio.slice(2)}`;
    if (!this.horas().includes(hora)) this.alternarHora(hora);
    this.horaLibre.set('');
  }

  // Junta todo lo elegido en un objeto PedidoProgramacion (o null si falta algo).
  armarPedido(): PedidoProgramacion | null {
    const pelicula = this.pelicula();
    if (!pelicula || !this.dias().length || !this.horas().length || !this.desde) return null;
    return {
      pelicula,
      dias: this.dias(),
      horas: this.horas(),
      desde: parsearFechaLocal(this.desde),
      semanas: this.semanas(),
      formato: this.formato(),
      idioma: this.idioma(),
      precioBase: this.precio ? Number(this.precio) : null,
      salaFija: this.salaFija(),
    };
  }

  // Calcula la vista previa con la asignación automática de salas (no guarda nada).
  previsualizar() {
    const pedido = this.armarPedido();
    if (!pedido) {
      this.avisos.error('Elegí película, al menos un día, un horario y la fecha de inicio.');
      return;
    }
    const duraciones = new Map<number, number>(this.peliculas().map((p) => [p.id, p.duracion_minutos] as [number, number]));
    this.plan.set(this.funcionesSrv.planificar(pedido, this.funciones(), this.salas(), duraciones));
  }

  // Guarda las funciones de la vista previa en la base.
  async confirmar() {
    const pedido = this.armarPedido();
    if (!pedido) return;
    this.guardando.set(true);
    try {
      // Se recalcula con datos frescos por si otro admin programó algo mientras tanto
      this.funciones.set(await this.funcionesSrv.listar());
      this.previsualizar();
      const creadas = await this.funcionesSrv.crear(pedido, this.plan());
      this.avisos.exito(`Se programaron ${creadas} funciones de "${pedido.pelicula.nombre}".`);
      this.plan.set([]);
      this.funciones.set(await this.funcionesSrv.listar());
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.guardando.set(false);
    }
  }

  // Texto de cada fila de la vista previa: "Lun 3 nov, 18:00 h → termina 20:10".
  textoPlan(p: FuncionPlanificada) {
    return `${formatearFuncion(p.inicio)} → termina ${formatearHora(p.fin)}`;
  }

  hora(f: Funcion) {
    return formatearHora(parsearFechaLocal(f.fecha_hora));
  }

  // Se llama al cambiar el precio de una función en la lista (vacío = precio general).
  async guardarPrecio(f: Funcion, valor: string) {
    const precio = valor ? Number(valor) : null;
    if (precio === (f.precio_base ?? null)) return;
    try {
      await this.funcionesSrv.cambiarPrecio(f, precio);
      f.precio_base = precio;
      this.avisos.exito('Precio actualizado.');
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Muestra (o esconde) el campo del motivo para cancelar esa función.
  pedirCancelacion(f: Funcion | null) {
    this.cancelando.set(f?.id ?? null);
    this.motivo = '';
  }

  // Cancela la función completa. Todo pasa en la base en una sola transacción (función SQL
  // cancelar_funcion): crédito a cada comprador, butacas liberadas y avisos. Si algo falla, no cambia nada.
  async cancelarFuncion(f: Funcion) {
    if (!this.motivo.trim()) {
      this.avisos.error('Escribí el motivo: se lo mostramos a quienes compraron.');
      return;
    }
    this.guardando.set(true);
    try {
      const compras = await this.funcionesSrv.cancelar(f, this.motivo.trim());
      this.funciones.update((l) => l.filter((x) => x.id !== f.id));
      this.pedirCancelacion(null);
      this.avisos.exito(
        compras
          ? `Función cancelada. Se devolvió el crédito y se avisó a ${compras} ${compras === 1 ? 'comprador' : 'compradores'}.`
          : 'Función cancelada. No tenía entradas vendidas.',
      );
      await this.cargarEspera();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.guardando.set(false);
    }
  }

  // Borra una función (el servicio no deja si ya tiene entradas vendidas).
  async eliminar(f: Funcion) {
    try {
      await this.funcionesSrv.eliminar(f);
      this.funciones.update((l) => l.filter((x) => x.id !== f.id));
      this.avisos.exito('Función eliminada.');
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }
}
