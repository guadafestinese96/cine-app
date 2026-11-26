import { Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FuncionesService } from '../../services/funciones';
import { PeliculasService } from '../../services/peliculas';
import { ButacasService } from '../../services/butacas';
import { ComprasService } from '../../services/compras';
import { ConfiguracionService } from '../../services/configuracion';
import { AuthService } from '../../services/auth';
import { AvisosService } from '../../services/avisos';
import { ListaEsperaService, MINUTOS_TURNO_ESPERA } from '../../services/lista-espera';
import { NotificacionesService } from '../../services/notificaciones';
import { Asiento, SalaService } from '../../services/sala';
import { MapaButacasComponent } from '../compartidos/mapa-butacas/mapa-butacas';
import { ButacaElegida, Funcion, LugarEspera } from '../../core/modelos';
import { calcularEdad, clasificacionDe, dos, edadMinima, errorLegible, formatearFuncion, parsearFechaLocal } from '../../core/utilidades';

// Máximo de butacas por compra.
export const MAXIMO_BUTACAS = 10;

@Component({
  selector: 'app-sala',
  imports: [RouterLink, MapaButacasComponent],
  templateUrl: './sala.html',
  styleUrl: './sala.css',
})
export class SalaComponent {
  private funcionesSrv = inject(FuncionesService);
  private peliculasSrv = inject(PeliculasService);
  private butacasSrv = inject(ButacasService);
  private compras = inject(ComprasService);
  private config = inject(ConfiguracionService);
  auth = inject(AuthService);
  private avisos = inject(AvisosService);
  private listaEspera = inject(ListaEsperaService);
  private notificaciones = inject(NotificacionesService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  salaSrv = inject(SalaService);

  // Viene de la URL /sala/:funcionId.
  funcionId = input.required<string>();

  // Estado: función, mis butacas, butacas ocupadas por otros, vencimiento de la reserva,
  // hora actual (para el contador), si se está procesando un toque y el motivo de bloqueo (si lo hay).
  cargando = signal(true);
  funcion = signal<Funcion | null>(null);
  mias = signal<Set<string>>(new Set());
  ocupadas = signal<Set<string>>(new Set());
  vencimiento = signal<Date | null>(null);
  ahora = signal(Date.now());
  procesando = signal(false);
  bloqueo = signal('');
  // Función cancelada por el cine (pedido del 10/03): se muestra un aviso en vez del mapa.
  cancelada = signal(false);

  // Lista de espera (pedido del 10/03): mi lugar en la fila de esta función y cuántas butacas pido.
  miLugar = signal<LugarEspera | null>(null);
  cantidadEspera = signal(1);
  anotando = signal(false);

  readonly maximo = MAXIMO_BUTACAS;
  readonly minutosTurno = MINUTOS_TURNO_ESPERA;
  readonly opcionesCantidad = Array.from({ length: MAXIMO_BUTACAS }, (_, i) => i + 1);

  // Película, clasificación y edad mínima.
  pelicula = computed(() => this.funcion()?.peliculas);
  clasificacion = computed(() => clasificacionDe(this.pelicula()));
  restriccion = computed(() => edadMinima(this.clasificacion()));
  // true si el usuario logueado tiene menos de 18 (para el aviso de adulto acompañante).
  esMenor = computed(() => {
    const edad = calcularEdad(this.auth.usuarioActual()?.fecha_nacimiento);
    return edad !== null && edad < 18;
  });
  // Butacas fuera de servicio de esta sala (las marca el admin).
  bloqueadas = computed(() => this.funcion()?.salas?.butacas_bloqueadas ?? []);
  // Precio de la entrada general y de la VIP (+ recargo).
  precioEstandar = computed(() => this.peliculasSrv.precioEntrada(this.pelicula(), this.funcion()));
  precioVip = computed(() => this.config.precioVip(this.precioEstandar()));
  descripcionFuncion = computed(() => {
    const f = this.funcion();
    return f ? `${formatearFuncion(f.fecha_hora)} · ${f.salas?.nombre ?? 'Sala ' + f.sala_id} · ${f.formato} ${f.idioma}` : '';
  });

  // Recorre el plano y arma la lista de mis butacas con su tipo y precio (VIP o estándar).
  elegidas = computed<ButacaElegida[]>(() => {
    const ids = this.mias();
    return this.salaSrv.plano
      .flatMap((f) => f.bloques.flat())
      .filter((a): a is Asiento => !!a && ids.has(a.id))
      .map((a) => ({ fila: a.fila, numero: a.numero, tipo: a.tipo, precio: a.tipo === 'vip' ? this.precioVip() : this.precioEstandar() }));
  });
  // Total de las entradas y si hay alguna VIP (para avisar antes de pagar, pedido del 10/03).
  total = computed(() => this.elegidas().reduce((t, b) => t + b.precio, 0));
  hayVip = computed(() => this.elegidas().some((b) => b.tipo === 'vip'));

  // Butacas libres: las del plano que no están ocupadas, ni fuera de servicio, ni son mías.
  libres = computed(() => {
    const ocupadas = this.ocupadas();
    const mias = this.mias();
    const bloqueadas = new Set(this.bloqueadas());
    return this.salaSrv.plano
      .flatMap((f) => f.bloques.flat())
      .filter((a): a is Asiento => !!a && !ocupadas.has(a.id) && !bloqueadas.has(a.id) && !mias.has(a.id)).length;
  });
  // Función agotada: no queda ninguna libre y yo no tengo ninguna → se ofrece la lista de espera.
  agotada = computed(() => this.libres() === 0 && this.mias().size === 0);
  // Es mi turno en la lista de espera: tengo butacas guardadas hasta turno_hasta.
  esMiTurno = computed(() => this.miLugar()?.estado === 'turno');

  // Contador "mm:ss" de lo que falta para que venza la reserva.
  restante = computed(() => {
    const v = this.vencimiento();
    if (!v || !this.mias().size) return '';
    const seg = Math.max(0, Math.floor((v.getTime() - this.ahora()) / 1000));
    return `${Math.floor(seg / 60)}:${dos(seg % 60)}`;
  });

  // Al abrir la sala: carga la función y hace los controles antes de mostrar el mapa.
  async ngOnInit() {
    const id = Number(this.funcionId());
    try {
      await this.config.cargar();
      const funcion = await this.funcionesSrv.obtener(id);
      if (!funcion || !funcion.peliculas) {
        this.bloqueo.set('Esa función no existe.');
        return;
      }
      this.funcion.set(funcion);
      this.compras.iniciar(id);

      // Control 0: la función no tiene que estar cancelada por el cine.
      if (funcion.cancelada || funcion.activa === false) {
        this.cancelada.set(true);
        return;
      }

      // Control 1: la función no tiene que haber empezado.
      if (parsearFechaLocal(funcion.fecha_hora).getTime() <= Date.now()) {
        this.bloqueo.set('Esta función ya comenzó. Elegí otro horario.');
        return;
      }
      // Control 2: la película tiene que estar a la venta (cartelera o preventa).
      if (!this.peliculasSrv.estaEnVenta(funcion.peliculas)) {
        this.bloqueo.set('Las entradas para esta película todavía no están a la venta.');
        return;
      }
      // Control 3: si el usuario tiene cuenta y no alcanza la edad mínima, no puede comprar.
      const minima = edadMinima(clasificacionDe(funcion.peliculas));
      const edad = calcularEdad(this.auth.usuarioActual()?.fecha_nacimiento);
      if (minima && edad !== null && edad < minima) {
        this.bloqueo.set(`"${funcion.peliculas.nombre}" es para mayores de ${minima} años. Con tu cuenta no se pueden comprar entradas para esta película.`);
        return;
      }

      if (this.esMenor()) {
        this.avisos.mostrar('Como sos menor de edad, para ver la película tenés que ir acompañado/a de un adulto.', 'info', 9000);
      }

      // Lista de espera: primero se procesan los turnos vencidos (no hay un proceso en el servidor
      // que lo haga solo, así que lo dispara la app cada vez que alguien mira la sala).
      await this.listaEspera.avanzar(id);
      // Lee el estado actual de las butacas.
      await this.refrescar();
      // Tiempo real: ante cualquier cambio en las butacas de esta función, vuelve a leer el estado.
      const desuscribir = this.butacasSrv.escuchar(id, () => this.refrescar());
      // Cada 1 segundo actualiza el contador; si mi reserva venció, refresca el mapa.
      let segundos = 0;
      const reloj = setInterval(() => {
        this.ahora.set(Date.now());
        const v = this.vencimiento();
        if (v && this.mias().size && v.getTime() <= Date.now()) this.refrescar();
        // Cada 30 segundos se procesa la lista de espera (por si venció el turno de alguien).
        if (++segundos % 30 === 0) this.listaEspera.avanzar(id).then(() => this.refrescar());
      }, 1000);
      // Al salir de la pantalla se corta la suscripción a Realtime y el reloj.
      this.destroyRef.onDestroy(() => {
        desuscribir();
        clearInterval(reloj);
      });
    } catch (e) {
      this.bloqueo.set(errorLegible(e));
    } finally {
      this.cargando.set(false);
    }
  }

  // Evita pedir el estado dos veces al mismo tiempo.
  private refrescando = false;
  // Pide al servicio qué butacas son mías y cuáles están ocupadas, y actualiza los signals.
  async refrescar() {
    if (this.refrescando) return;
    this.refrescando = true;
    try {
      const estado = await this.butacasSrv.estado(Number(this.funcionId()));
      this.mias.set(estado.mias);
      this.ocupadas.set(estado.ocupadas);
      this.vencimiento.set(estado.vencimiento);
      // Mi lugar en la lista de espera (solo si tengo cuenta). Si falla (migración sin correr), se ignora.
      if (this.auth.usuarioActual()) {
        this.miLugar.set(await this.listaEspera.miLugar(Number(this.funcionId())).catch(() => null));
      }
    } finally {
      this.refrescando = false;
    }
  }

  // Al tocar una butaca: si era mía la libera; si no, la reserva (respetando el máximo).
  // Primero se actualiza la pantalla (respuesta inmediata) y después la base;
  // al final siempre se refresca para mostrar el estado real.
  async tocar(a: Asiento) {
    const id = Number(this.funcionId());
    const mias = new Set(this.mias());
    this.procesando.set(true);
    try {
      if (mias.has(a.id)) {
        mias.delete(a.id);
        this.mias.set(mias);
        await this.butacasSrv.liberar(id, a);
      } else {
        if (mias.size >= MAXIMO_BUTACAS) {
          this.avisos.mostrar(`Podés elegir hasta ${MAXIMO_BUTACAS} butacas por compra.`);
          return;
        }
        mias.add(a.id);
        this.mias.set(mias);
        await this.butacasSrv.reservar(id, a, this.auth.usuarioActual()?.email);
      }
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.procesando.set(false);
      await this.refrescar();
    }
  }

  // Lista de espera: me anoto pidiendo N butacas y pido permiso para mandar notificaciones.
  async anotarme() {
    this.anotando.set(true);
    try {
      await this.listaEspera.anotarme(Number(this.funcionId()), this.cantidadEspera());
      this.notificaciones.pedirPermiso();
      this.avisos.exito('¡Listo! Te avisamos apenas se liberen butacas.');
      await this.refrescar();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.anotando.set(false);
    }
  }

  // Salgo de la lista. Si tenía el turno, mis butacas pasan al siguiente.
  async salirDeLaLista() {
    const lugar = this.miLugar();
    if (!lugar) return;
    this.anotando.set(true);
    try {
      await this.listaEspera.salir(lugar);
      this.avisos.exito('Saliste de la lista de espera.');
      await this.refrescar();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.anotando.set(false);
    }
  }

  // Botón "Quitar todas".
  async soltarTodas() {
    await this.butacasSrv.liberarTodas(Number(this.funcionId()));
    await this.refrescar();
  }

  // Renueva el tiempo de reserva, guarda las butacas en el carrito y pasa al candy bar.
  async continuar() {
    if (!this.elegidas().length) return;
    this.procesando.set(true);
    try {
      await this.butacasSrv.renovar(Number(this.funcionId()));
      this.compras.definirButacas(this.elegidas());
      this.router.navigate(['/candy']);
    } finally {
      this.procesando.set(false);
    }
  }
}
