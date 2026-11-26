import { ImagenRespaldoDirective } from '../compartidos/imagen-respaldo';
import { Component, computed, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth';
import { ComprasService } from '../../services/compras';
import { FidelidadService } from '../../services/fidelidad';
import { PeliculasService } from '../../services/peliculas';
import { AvisosService } from '../../services/avisos';
import { ListaEsperaService, MINUTOS_TURNO_ESPERA } from '../../services/lista-espera';
import { NotificacionesService } from '../../services/notificaciones';
import { EstrellasComponent } from '../compartidos/estrellas/estrellas';
import { Canje, Compra, LugarEspera, Notificacion, Recompensa, Resena } from '../../core/modelos';
import { errorLegible, formatearFuncion, parsearFechaLocal } from '../../core/utilidades';

// Las pestañas del perfil (espera y avisos se sumaron con el pedido del 10/03).
type Seccion = 'entradas' | 'peliculas' | 'puntos' | 'espera' | 'avisos';

// Tarjeta de "Mis películas": una por película, con la última fecha, cuántas veces la vio y su calificación.
interface PeliculaVista {
  peliculaId: number;
  nombre: string;
  imagen: string;
  fecha: Date;
  veces: number;
  estrellas: number;
}

@Component({
  selector: 'app-perfil',
  imports: [ImagenRespaldoDirective, RouterLink, DatePipe, EstrellasComponent],
  templateUrl: './perfil.html',
  styleUrl: './perfil.css',
})
export class PerfilComponent {
  auth = inject(AuthService);
  comprasSrv = inject(ComprasService);
  private fidelidad = inject(FidelidadService);
  private peliculasSrv = inject(PeliculasService);
  private avisos = inject(AvisosService);
  private listaEspera = inject(ListaEsperaService);
  private notificacionesSrv = inject(NotificacionesService);
  private router = inject(Router);

  // Pestaña activa desde la URL (/perfil?seccion=puntos).
  seccion = input<Seccion>();

  // Datos del usuario: compras, recompensas, canjes y reseñas.
  // confirmando = código de la compra que está por cancelar (muestra "¿Cancelar?").
  // ultimoCanje = para resaltar en la tabla el canje recién hecho.
  cargando = signal(true);
  compras = signal<Compra[]>([]);
  recompensas = signal<Recompensa[]>([]);
  canjes = signal<Canje[]>([]);
  resenas = signal<Resena[]>([]);
  confirmando = signal<string | null>(null);
  ultimoCanje = signal<string | null>(null);
  // Listas de espera en las que está anotado/a y sus avisos (pedido del 10/03).
  lugares = signal<LugarEspera[]>([]);
  notificaciones = signal<Notificacion[]>([]);
  readonly minutosTurno = MINUTOS_TURNO_ESPERA;

  activa = computed<Seccion>(() => this.seccion() ?? 'entradas');

  // Compras pagadas de funciones que todavía no pasaron; "anteriores" son todas las demás.
  proximas = computed(() =>
    this.compras().filter((c) => c.estado === 'pagada' && parsearFechaLocal(c.funciones?.fecha_hora ?? '').getTime() > Date.now()),
  );
  anteriores = computed(() => this.compras().filter((c) => !this.proximas().includes(c)));

  /** "Mis películas": todo lo que ya vio (funciones pasadas, no canceladas), una tarjeta por película */
  peliculasVistas = computed<PeliculaVista[]>(() => {
    // Agrupa por película con un Map. Se saltean las canceladas y las funciones futuras
    // (salvo que la entrada ya se haya validado en la puerta).
    const mapa = new Map<number, PeliculaVista>();
    const ahora = Date.now();
    for (const c of this.compras()) {
      const f = c.funciones;
      if (c.estado === 'cancelada' || !f?.peliculas) continue;
      const fecha = parsearFechaLocal(f.fecha_hora);
      if (fecha.getTime() > ahora && !c.entrada_validada_at) continue;
      const id = Number(f.peliculas.id);
      const previa = mapa.get(id);
      if (previa) {
        previa.veces++;
        if (fecha > previa.fecha) previa.fecha = fecha;
      } else {
        mapa.set(id, {
          peliculaId: id,
          nombre: f.peliculas.nombre,
          imagen: f.peliculas.imagen_url,
          fecha,
          veces: 1,
          estrellas: this.resenas().find((r) => Number(r.pelicula_id) === id)?.estrellas ?? 0,
        });
      }
    }
    return [...mapa.values()].sort((a, b) => b.fecha.getTime() - a.fecha.getTime());
  });

  // Actualiza puntos y crédito, y trae en paralelo compras, recompensas, canjes y reseñas.
  async ngOnInit() {
    try {
      await this.auth.refrescar();
      const u = this.auth.usuarioActual()!;
      const [compras, recompensas, canjes, resenas] = await Promise.all([
        this.comprasSrv.misCompras(),
        this.fidelidad.recompensas(),
        this.fidelidad.misCanjes(),
        this.peliculasSrv.resenasDeUsuario(u.id),
      ]);
      this.compras.set(compras);
      this.recompensas.set(recompensas);
      this.canjes.set(canjes);
      this.resenas.set(resenas);
      // Lista de espera y avisos: si la migración nueva no se corrió, quedan vacías sin romper el perfil.
      await this.cargarEspera();
      this.notificaciones.set(await this.notificacionesSrv.mias().catch(() => []));
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.cargando.set(false);
    }
  }

  // Primero procesa los turnos vencidos de cada función donde estoy anotado/a (puede que me haya
  // llegado el turno o que se me haya vencido) y después lee mis lugares con su posición.
  async cargarEspera() {
    try {
      const antes = await this.listaEspera.misLugares();
      const funciones = [...new Set(antes.map((l) => l.funcion_id))];
      await Promise.all(funciones.map((id) => this.listaEspera.avanzar(id)));
      this.lugares.set(await this.listaEspera.misLugares());
    } catch {
      this.lugares.set([]);
    }
  }

  // Salir de una lista de espera (si tenía el turno, las butacas pasan al siguiente).
  async salirDeLista(l: LugarEspera) {
    try {
      await this.listaEspera.salir(l);
      this.avisos.exito('Saliste de la lista de espera.');
      await this.cargarEspera();
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Texto de la función de un lugar en la lista ("sáb 14/3 · 20:30").
  funcionDeLugar(l: LugarEspera) {
    return l.funciones ? formatearFuncion(l.funciones.fecha_hora) : '';
  }

  // Cambia de pestaña escribiendo el query param (en "entradas" se borra porque es la de defecto).
  irA(seccion: Seccion) {
    this.router.navigate([], { queryParams: { seccion: seccion === 'entradas' ? null : seccion }, replaceUrl: true });
  }

  // Ayudas para el template: texto de la función, de las butacas y del crédito a devolver.
  funcionTexto(c: Compra) {
    return c.funciones ? formatearFuncion(c.funciones.fecha_hora) : '';
  }

  butacasTexto(c: Compra) {
    return c.butacas.map((b) => `${b.fila}${b.numero}`).join(', ');
  }

  reintegro(c: Compra) {
    return Number(c.total_pagado) + Number(c.credito_usado);
  }

  // Cancela la compra (pedido del 10/03): se devuelve crédito, no dinero. Se actualiza solo esa compra en la lista.
  async cancelar(c: Compra) {
    try {
      const credito = await this.comprasSrv.cancelar(c);
      this.compras.update((lista) => lista.map((x) => (x.codigo === c.codigo ? { ...x, estado: 'cancelada' as const } : x)));
      this.avisos.exito(`Compra cancelada. Te acreditamos $${credito} para tu próxima compra.`);
    } catch (e) {
      this.avisos.error(errorLegible(e));
    } finally {
      this.confirmando.set(null);
    }
  }

  // Canjea puntos por una recompensa y muestra cómo se usa según el tipo.
  async canjear(r: Recompensa) {
    try {
      const codigo = await this.fidelidad.canjear(r);
      this.ultimoCanje.set(codigo);
      this.canjes.set(await this.fidelidad.misCanjes());
      this.avisos.exito(
        r.tipo === 'entrada'
          ? `Canjeaste "${r.nombre}". Se aplica en tu próxima compra online.`
          : `Canjeaste "${r.nombre}". Mostrá el código ${codigo} en el candy bar.`,
      );
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }

  // Califica desde "Mis películas": guarda la reseña manteniendo el comentario que ya tenía.
  async calificar(p: PeliculaVista, estrellas: number) {
    const u = this.auth.usuarioActual();
    if (!u) return;
    const previa = this.resenas().find((r) => Number(r.pelicula_id) === p.peliculaId);
    try {
      await this.peliculasSrv.guardarResena({
        pelicula_id: p.peliculaId,
        usuario_id: u.id,
        autor: previa?.autor ?? `${u.nombre} ${u.apellido?.[0] ? u.apellido[0] + '.' : ''}`.trim(),
        estrellas,
        comentario: previa?.comentario ?? '',
      });
      this.resenas.set(await this.peliculasSrv.resenasDeUsuario(u.id));
    } catch (e) {
      this.avisos.error(errorLegible(e));
    }
  }
}
