import { Injectable, signal } from '@angular/core';

// Forma de cada mensaje: un id para poder cerrarlo, el texto y el tipo (define el color).
export interface Aviso {
  id: number;
  texto: string;
  tipo: 'exito' | 'error' | 'info';
}

/** Mensajes flotantes (toasts) para confirmar acciones o informar errores. */
@Injectable({ providedIn: 'root' })
export class AvisosService {
  // Lista de avisos visibles. El componente <app-avisos> la lee y la dibuja.
  readonly avisos = signal<Aviso[]>([]);
  // Contador para darle un id distinto a cada aviso.
  private siguiente = 1;

  // Agrega un aviso a la lista y programa que se cierre solo después de "duracionMs".
  mostrar(texto: string, tipo: Aviso['tipo'] = 'info', duracionMs = 4500) {
    const aviso = { id: this.siguiente++, texto, tipo };
    this.avisos.update((lista) => [...lista, aviso]);
    setTimeout(() => this.cerrar(aviso.id), duracionMs);
  }

  // Atajo para avisos verdes de éxito.
  exito(texto: string) {
    this.mostrar(texto, 'exito');
  }

  // Atajo para avisos rojos de error (duran más: 7 segundos).
  error(texto: string) {
    this.mostrar(texto, 'error', 7000);
  }

  // Saca de la lista el aviso con ese id (se usa al vencer el tiempo o al tocar la X).
  cerrar(id: number) {
    this.avisos.update((lista) => lista.filter((a) => a.id !== id));
  }
}
