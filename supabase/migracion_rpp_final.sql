-- =====================================================================
-- CineWidi · Pedidos del mail del 10/03 (RPP final)
--   1. Propuestas de películas
--   2. Roles configurables del panel de administración
--   3. Lista de espera para funciones agotadas
--   4. Cancelación de funciones por parte del cine
--
-- Se corre DESPUÉS de migracion_tp.sql, en Supabase → SQL Editor → Run.
-- Se puede correr más de una vez sin romper nada (usa "if not exists").
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Notificaciones (las usan la lista de espera, la cancelación de
--    funciones y las propuestas). La app las escucha en tiempo real.
-- ---------------------------------------------------------------------
create table if not exists public.notificaciones (
  id bigint generated always as identity primary key,
  usuario_id uuid not null,
  titulo text not null,
  mensaje text not null,
  enlace text,                                   -- ruta de la app a la que lleva (ej. /sala/12)
  leida boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notificaciones_usuario_idx on public.notificaciones (usuario_id, leida, created_at desc);

-- ---------------------------------------------------------------------
-- 1. Propuestas de películas
-- ---------------------------------------------------------------------
create table if not exists public.propuestas (
  id bigint generated always as identity primary key,
  usuario_id uuid not null,
  usuario_email text,
  titulo text not null check (char_length(titulo) between 1 and 120),
  descripcion text not null check (char_length(descripcion) <= 1000),
  motivo text not null check (char_length(motivo) <= 1000),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aceptada', 'rechazada')),
  resuelta_at timestamptz,
  created_at timestamptz not null default now()
);
-- "Una propuesta a la vez": como máximo UNA pendiente por usuario.
-- Es un índice único parcial: solo mira las filas con estado 'pendiente'.
create unique index if not exists propuestas_una_pendiente
  on public.propuestas (usuario_id) where estado = 'pendiente';

-- ---------------------------------------------------------------------
-- 2. Roles configurables
--    Un rol personalizado es un nombre + la lista de pestañas del panel
--    que puede ver (ej. 'Analista' → {reportes}).
-- ---------------------------------------------------------------------
create table if not exists public.roles_personalizados (
  id bigint generated always as identity primary key,
  nombre text not null unique,
  secciones text[] not null default '{}',
  created_at timestamptz not null default now()
);
-- Cada usuario puede tener (o no) un rol personalizado. Si se borra el rol, queda en null.
alter table public.usuarios add column if not exists rol_personalizado_id bigint
  references public.roles_personalizados (id) on delete set null;

-- ---------------------------------------------------------------------
-- 3. Lista de espera
-- ---------------------------------------------------------------------
create table if not exists public.lista_espera (
  id bigint generated always as identity primary key,
  funcion_id bigint not null references public.funciones (id) on delete cascade,
  usuario_id uuid not null,
  usuario_email text,
  cantidad integer not null default 1 check (cantidad between 1 and 10),
  -- esperando → turno (15 min para comprar) → compro | vencido.  salio = se bajó.  cancelada = el cine canceló la función.
  estado text not null default 'esperando'
    check (estado in ('esperando', 'turno', 'compro', 'vencido', 'salio', 'cancelada')),
  turno_hasta timestamptz,
  created_at timestamptz not null default now()
);
-- Una persona no puede estar anotada dos veces en la misma función.
create unique index if not exists lista_espera_unica
  on public.lista_espera (funcion_id, usuario_id) where estado in ('esperando', 'turno');
create index if not exists lista_espera_orden_idx on public.lista_espera (funcion_id, estado, created_at);

-- ---------------------------------------------------------------------
-- 4. Cancelación de funciones por parte del cine
-- ---------------------------------------------------------------------
alter table public.funciones add column if not exists cancelada boolean not null default false;
alter table public.funciones add column if not exists motivo_cancelacion text;
alter table public.compras add column if not exists cancelada_por_cine boolean not null default false;

-- =====================================================================
-- Funciones SQL (se llaman desde Angular con supabase.rpc)
-- Cada función de PostgreSQL corre dentro de UNA transacción:
-- si algo falla en el medio, se deshace todo (atomicidad).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Lista de espera: reparte las butacas liberadas.
--
-- Cómo funciona el "pozo":
--   · Cuando alguien cancela y hay gente esperando, sus butacas NO se liberan
--     para todo el público: quedan reservadas con session_id = 'espera-pozo'.
--   · Esta función toma el pozo y le da las butacas al primero de la fila:
--     quedan reservadas a su nombre (session_id = 'espera-<id del usuario>')
--     por 15 minutos, y se le manda una notificación.
--   · Si esa persona no compra en 15 minutos, pierde el turno: sus butacas
--     vuelven al pozo y pasan al siguiente.
--   · Si sobran butacas y no queda nadie esperando, se liberan para todos.
-- No hay un proceso que corra solo cada minuto: la app llama a esta función
-- al abrir la sala, el perfil o el admin, y al cancelar una compra.
-- ---------------------------------------------------------------------
create or replace function public.avanzar_lista_espera(p_funcion bigint)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e public.lista_espera%rowtype;
  v_pozo integer;
  v_dar integer;
  v_turnos integer := 0;
  v_pelicula text;
begin
  -- Bloquea la fila de la función: si dos personas llaman a la vez, la segunda espera
  -- y no se reparten dos veces las mismas butacas.
  perform 1 from public.funciones where id = p_funcion for update;

  -- 1. Turnos vencidos: se pierde el turno y las butacas retenidas vuelven al pozo
  update public.lista_espera
     set estado = 'vencido'
   where funcion_id = p_funcion and estado = 'turno' and turno_hasta < now();

  update public.butacas_ocupadas
     set session_id = 'espera-pozo'
   where funcion_id = p_funcion
     and estado = 'reservada'
     and session_id like 'espera-%'
     and session_id <> 'espera-pozo'
     and expira_en < now();

  select p.nombre into v_pelicula
    from public.funciones f join public.peliculas p on p.id = f.pelicula_id
   where f.id = p_funcion;

  -- 2. Mientras haya butacas en el pozo y gente esperando, se le dan al primero de la fila
  loop
    select count(*) into v_pozo
      from public.butacas_ocupadas
     where funcion_id = p_funcion and session_id = 'espera-pozo';
    exit when v_pozo = 0;

    select * into e
      from public.lista_espera
     where funcion_id = p_funcion and estado = 'esperando'
     order by created_at
     limit 1;
    exit when not found;

    -- Se le dan tantas butacas como pidió (o las que haya, si son menos)
    v_dar := least(e.cantidad, v_pozo);
    update public.butacas_ocupadas
       set session_id = 'espera-' || e.usuario_id,
           usuario_email = e.usuario_email,
           expira_en = now() + interval '15 minutes'
     where ctid in (
       select ctid from public.butacas_ocupadas
        where funcion_id = p_funcion and session_id = 'espera-pozo'
        order by fila, numero
        limit v_dar
     );

    update public.lista_espera
       set estado = 'turno', turno_hasta = now() + interval '15 minutes'
     where id = e.id;

    insert into public.notificaciones (usuario_id, titulo, mensaje, enlace)
    values (
      e.usuario_id,
      '¡Se liberaron butacas!',
      format('Te guardamos %s butaca(s) para "%s". Tenés 15 minutos para comprarlas.', v_dar, v_pelicula),
      '/sala/' || p_funcion
    );
    v_turnos := v_turnos + 1;
  end loop;

  -- 3. Sobran butacas y no queda nadie esperando: se liberan para todos
  delete from public.butacas_ocupadas
   where funcion_id = p_funcion and session_id = 'espera-pozo';

  return v_turnos;
end $$;

-- ---------------------------------------------------------------------
-- Cuando un cliente cancela su compra: si hay gente en la lista de espera,
-- las butacas van al pozo y se reparten; si no, se liberan para todos.
-- ---------------------------------------------------------------------
create or replace function public.liberar_butacas_compra(p_codigo text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_funcion bigint;
begin
  select funcion_id into v_funcion from public.compras where codigo = p_codigo;
  if v_funcion is null then return; end if;

  if exists (select 1 from public.lista_espera where funcion_id = v_funcion and estado = 'esperando') then
    update public.butacas_ocupadas
       set estado = 'reservada',
           session_id = 'espera-pozo',
           compra_id = null,
           expira_en = now() + interval '15 minutes'
     where compra_id = p_codigo;
    perform public.avanzar_lista_espera(v_funcion);
  else
    delete from public.butacas_ocupadas where compra_id = p_codigo;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Cancelación de una función completa por parte del cine. TODO O NADA:
--   · la función queda cancelada (y deja de mostrarse),
--   · cada compra pagada pasa a cancelada y su dueño recibe como crédito
--     el monto total (entradas + candy, incluido el crédito que había usado),
--   · se devuelven los canjes de puntos usados,
--   · se liberan todas las butacas,
--   · cada comprador y cada persona en lista de espera recibe una notificación
--     con un enlace a la película para elegir otra función.
-- Si cualquier paso falla (por ejemplo, un error al acreditar a un usuario),
-- PostgreSQL deshace la transacción entera: nadie queda acreditado a medias.
-- Devuelve cuántas compras se cancelaron.
-- ---------------------------------------------------------------------
create or replace function public.cancelar_funcion(p_funcion bigint, p_motivo text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  c public.compras%rowtype;
  v_pelicula_id bigint;
  v_pelicula text;
  v_cuando text;
  v_motivo text := coalesce(': ' || nullif(trim(p_motivo), ''), '');
  v_monto numeric;
  v_afectadas integer := 0;
begin
  -- Bloquea la función (nadie puede comprar ni cancelarla en paralelo)
  select f.pelicula_id, p.nombre, to_char(f.fecha_hora::timestamp, 'DD/MM HH24:MI')
    into v_pelicula_id, v_pelicula, v_cuando
    from public.funciones f
    join public.peliculas p on p.id = f.pelicula_id
   where f.id = p_funcion and not f.cancelada
     for update of f;
  if not found then
    raise exception 'La función no existe o ya estaba cancelada.';
  end if;

  update public.funciones
     set cancelada = true, activa = false, motivo_cancelacion = nullif(trim(p_motivo), '')
   where id = p_funcion;

  -- Cada compra pagada de esa función
  for c in
    select * from public.compras where funcion_id = p_funcion and estado = 'pagada' for update
  loop
    update public.compras
       set estado = 'cancelada', cancelada_at = now(), cancelada_por_cine = true
     where id = c.id;

    if c.usuario_id is not null then
      v_monto := c.total_pagado + c.credito_usado;
      update public.usuarios
         set credito = credito + v_monto,
             puntos  = greatest(0, puntos - c.puntos_ganados)
       where id = c.usuario_id;

      insert into public.notificaciones (usuario_id, titulo, mensaje, enlace)
      values (
        c.usuario_id,
        'Se canceló tu función',
        format('La función de "%s" del %s fue cancelada%s. Te acreditamos $%s: elegí otra función y usalo en el pago.',
               v_pelicula, v_cuando, v_motivo, round(v_monto)),
        '/pelicula/' || v_pelicula_id
      );
    end if;

    if c.canje_codigo is not null then
      update public.canjes set usado = false, usado_at = null where codigo = c.canje_codigo;
    end if;

    v_afectadas := v_afectadas + 1;
  end loop;

  -- Libera todas las butacas (vendidas, reservadas y retenidas para la lista de espera)
  delete from public.butacas_ocupadas where funcion_id = p_funcion;

  -- Avisa a quienes estaban en lista de espera y los da de baja
  insert into public.notificaciones (usuario_id, titulo, mensaje, enlace)
  select usuario_id,
         'Se canceló una función',
         format('La función de "%s" del %s, en la que estabas en lista de espera, fue cancelada%s.', v_pelicula, v_cuando, v_motivo),
         '/pelicula/' || v_pelicula_id
    from public.lista_espera
   where funcion_id = p_funcion and estado in ('esperando', 'turno');

  update public.lista_espera
     set estado = 'cancelada'
   where funcion_id = p_funcion and estado in ('esperando', 'turno');

  return v_afectadas;
end $$;

grant execute on function public.avanzar_lista_espera(bigint) to anon, authenticated;
grant execute on function public.liberar_butacas_compra(text) to anon, authenticated;
grant execute on function public.cancelar_funcion(bigint, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Seguridad (RLS): mismas políticas abiertas que el resto del TP
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['notificaciones', 'propuestas', 'roles_personalizados', 'lista_espera']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "tp_acceso_total" on public.%I', t);
    execute format('create policy "tp_acceso_total" on public.%I for all to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Realtime: la app escucha las notificaciones nuevas de cada usuario
-- ---------------------------------------------------------------------
alter table public.notificaciones replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.notificaciones;
exception when duplicate_object then null;
          when others then raise notice 'Realtime: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------
-- Rol de ejemplo (opcional): acceso solo a Reportes
-- ---------------------------------------------------------------------
insert into public.roles_personalizados (nombre, secciones)
values ('Analista de reportes', '{reportes}')
on conflict (nombre) do nothing;
