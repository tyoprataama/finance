-- ============================================================
-- Keuanganku · Migrasi 07: Barang Keluar, Stok Opname, Stok Minimum
-- Kolom baru: finance_items.min_stock
-- Tabel baru: finance_stock_movements
-- RPC baru: finance_set_item_min_stock, finance_create_stock_out,
--           finance_create_stock_opname, finance_void_stock_movement
-- Jalankan di Supabase Dashboard > SQL Editor setelah 01..06.
--
-- Aturan migrasi ini: HANYA menambah dan idempoten (aman dijalankan ulang).
-- Semua tabel berawalan finance_. Stok hanya diubah lewat fungsi Postgres.
-- Tidak membuat transaksi uang dan tidak mengubah Nota.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Stok Minimum per Barang (0 = tidak dipantau)
-- ------------------------------------------------------------
alter table public.finance_items
  add column if not exists min_stock numeric(14, 2) not null default 0 check (min_stock >= 0);

-- ------------------------------------------------------------
-- 2. Tabel Mutasi Stok Manual (Barang Keluar & Stok Opname)
-- ------------------------------------------------------------
create table if not exists public.finance_stock_movements (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number        text not null,
  item_id       uuid not null references public.finance_items (id) on delete restrict,
  movement_type text not null check (movement_type in ('out', 'opname')),
  reason_code   text check (
    (movement_type = 'out' and reason_code in ('usage', 'sale', 'damaged'))
    or (movement_type = 'opname' and reason_code is null)
  ),
  date          date not null default current_date,
  qty           numeric(14, 2) not null check (qty >= 0),
  delta         numeric(14, 2) not null,
  stock_before  numeric(14, 2) not null check (stock_before >= 0),
  stock_after   numeric(14, 2) not null check (stock_after >= 0),
  note          text,
  voided_at     timestamptz,
  void_reason   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (workspace_id, number)
);

create index if not exists finance_stock_movements_ws_idx
  on public.finance_stock_movements (workspace_id, date desc, created_at desc);

create index if not exists finance_stock_movements_item_idx
  on public.finance_stock_movements (workspace_id, item_id, date desc, created_at desc);

alter table public.finance_stock_movements enable row level security;

do $$ begin
  create policy "finance_stock_movements_ws" on public.finance_stock_movements
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 3. Helper Penomoran Mutasi Stok (OUT-YYYY-001, OPN-YYYY-001)
-- ------------------------------------------------------------
create or replace function public.finance_next_stock_movement_number(
  p_workspace_id uuid,
  p_prefix text,
  p_date date default current_date
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_date, current_date);
  v_yyyy text := to_char(v_date, 'YYYY');
  v_full_prefix text;
  v_max integer := 0;
begin
  if p_prefix not in ('OUT', 'OPN') then
    raise exception 'Prefiks mutasi stok tidak valid' using errcode = '22023';
  end if;

  v_full_prefix := p_prefix || '-' || v_yyyy || '-';
  perform pg_advisory_xact_lock(hashtext(p_workspace_id::text || v_full_prefix));

  select coalesce(max(substring(number from length(v_full_prefix) + 1)::int), 0)
    into v_max
    from public.finance_stock_movements
    where workspace_id = p_workspace_id
      and number like v_full_prefix || '%'
      and substring(number from length(v_full_prefix) + 1) ~ '^\d+$';

  return v_full_prefix || lpad((v_max + 1)::text, 3, '0');
end;
$$;

-- ------------------------------------------------------------
-- 4. RPC: Atur Stok Minimum Barang
-- ------------------------------------------------------------
create or replace function public.finance_set_item_min_stock(
  p_item_id uuid,
  p_min_stock numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.finance_items%rowtype;
  v_ws public.finance_workspaces%rowtype;
  v_min numeric(14, 2);
begin
  select * into v_item
    from public.finance_items
    where id = p_item_id
    for update;
  if not found then
    raise exception 'Barang tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_item.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = v_item.workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Stok minimum hanya berlaku di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  v_min := round(coalesce(p_min_stock, 0), 2);
  if v_min < 0 then
    raise exception 'Stok minimum tidak boleh negatif' using errcode = '22023';
  end if;

  update public.finance_items
    set min_stock = v_min,
        updated_at = now()
    where id = v_item.id;
end;
$$;

-- ------------------------------------------------------------
-- 5. RPC: Catat Barang Keluar (Stok Tidak Boleh Minus)
-- ------------------------------------------------------------
create or replace function public.finance_create_stock_out(
  p_workspace_id uuid,
  p_item_id uuid,
  p_date date,
  p_qty numeric,
  p_reason_code text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_item public.finance_items%rowtype;
  v_qty numeric(14, 2);
  v_after numeric(14, 2);
  v_number text;
  v_reason_label text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_ledger_note text;
  v_actor uuid;
  v_id uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Barang keluar hanya berlaku di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  if p_date is null then
    raise exception 'Tanggal barang keluar wajib diisi' using errcode = '22023';
  end if;

  if p_reason_code not in ('usage', 'sale', 'damaged') then
    raise exception 'Alasan barang keluar tidak valid (usage, sale, atau damaged)' using errcode = '22023';
  end if;

  v_qty := round(coalesce(p_qty, 0), 2);
  if v_qty <= 0 then
    raise exception 'Jumlah barang keluar harus lebih dari 0' using errcode = '22023';
  end if;

  select * into v_item
    from public.finance_items
    where id = p_item_id and workspace_id = p_workspace_id
    for update;
  if not found then
    raise exception 'Barang tidak ditemukan di buku ini' using errcode = 'P0002';
  end if;

  if v_item.archived_at is not null then
    raise exception 'Barang sudah diarsipkan' using errcode = '22023';
  end if;

  v_after := v_item.stock - v_qty;
  if v_after < 0 then
    raise exception 'Stok tidak mencukupi (tersedia % %, diminta % %)',
      v_item.stock, v_item.unit, v_qty, v_item.unit
      using errcode = '22023';
  end if;

  v_reason_label := case p_reason_code
    when 'usage' then 'Pemakaian'
    when 'sale' then 'Penjualan'
    else 'Rusak'
  end;
  v_ledger_note := case
    when v_clean_note is not null then v_reason_label || ': ' || v_clean_note
    else v_reason_label
  end;

  v_number := public.finance_next_stock_movement_number(p_workspace_id, 'OUT', p_date);
  v_actor := coalesce(auth.uid(), v_ws.owner_id);

  insert into public.finance_stock_movements (
    workspace_id, user_id, number, item_id, movement_type, reason_code,
    date, qty, delta, stock_before, stock_after, note
  ) values (
    p_workspace_id,
    v_actor,
    v_number,
    v_item.id,
    'out',
    p_reason_code,
    p_date,
    v_qty,
    -v_qty,
    v_item.stock,
    v_after,
    v_clean_note
  )
  returning id into v_id;

  update public.finance_items
    set stock = v_after,
        updated_at = now()
    where id = v_item.id;

  insert into public.finance_stock_ledger (
    workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note
  ) values (
    p_workspace_id,
    v_item.id,
    p_date,
    -v_qty,
    v_item.stock,
    v_after,
    'stock_out',
    v_number,
    v_ledger_note
  );

  return v_id;
end;
$$;

-- ------------------------------------------------------------
-- 6. RPC: Catat Stok Opname (Isi Stok Fisik, Catat Selisih)
-- ------------------------------------------------------------
create or replace function public.finance_create_stock_opname(
  p_workspace_id uuid,
  p_item_id uuid,
  p_date date,
  p_physical_stock numeric,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_item public.finance_items%rowtype;
  v_phys numeric(14, 2);
  v_delta numeric(14, 2);
  v_number text;
  v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
  v_ledger_note text;
  v_actor uuid;
  v_id uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Stok opname hanya berlaku di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  if p_date is null then
    raise exception 'Tanggal stok opname wajib diisi' using errcode = '22023';
  end if;

  if p_physical_stock is null then
    raise exception 'Stok fisik wajib diisi' using errcode = '22023';
  end if;

  v_phys := round(p_physical_stock, 2);
  if v_phys < 0 then
    raise exception 'Stok fisik tidak boleh negatif' using errcode = '22023';
  end if;

  select * into v_item
    from public.finance_items
    where id = p_item_id and workspace_id = p_workspace_id
    for update;
  if not found then
    raise exception 'Barang tidak ditemukan di buku ini' using errcode = 'P0002';
  end if;

  if v_item.archived_at is not null then
    raise exception 'Barang sudah diarsipkan' using errcode = '22023';
  end if;

  v_delta := v_phys - v_item.stock;
  v_ledger_note := 'Stok opname (fisik ' || trim(to_char(v_phys, 'FM999999999990.##')) || ' ' || v_item.unit || ')';
  if v_clean_note is not null then
    v_ledger_note := v_ledger_note || ': ' || v_clean_note;
  end if;

  v_number := public.finance_next_stock_movement_number(p_workspace_id, 'OPN', p_date);
  v_actor := coalesce(auth.uid(), v_ws.owner_id);

  insert into public.finance_stock_movements (
    workspace_id, user_id, number, item_id, movement_type, reason_code,
    date, qty, delta, stock_before, stock_after, note
  ) values (
    p_workspace_id,
    v_actor,
    v_number,
    v_item.id,
    'opname',
    null,
    p_date,
    v_phys,
    v_delta,
    v_item.stock,
    v_phys,
    v_clean_note
  )
  returning id into v_id;

  update public.finance_items
    set stock = v_phys,
        updated_at = now()
    where id = v_item.id;

  insert into public.finance_stock_ledger (
    workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note
  ) values (
    p_workspace_id,
    v_item.id,
    p_date,
    v_delta,
    v_item.stock,
    v_phys,
    'stock_opname',
    v_number,
    v_ledger_note
  );

  return v_id;
end;
$$;

-- ------------------------------------------------------------
-- 7. RPC: Batalkan Mutasi Stok Manual (Riwayat Tidak Dihapus)
-- ------------------------------------------------------------
create or replace function public.finance_void_stock_movement(
  p_movement_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mov public.finance_stock_movements%rowtype;
  v_item public.finance_items%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
  v_reverse_delta numeric(14, 2);
  v_after numeric(14, 2);
  v_ref_type text;
begin
  if v_clean = '' then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_mov
    from public.finance_stock_movements
    where id = p_movement_id
    for update;
  if not found then
    raise exception 'Mutasi stok tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_mov.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_mov.voided_at is not null then
    return;
  end if;

  select * into v_item
    from public.finance_items
    where id = v_mov.item_id and workspace_id = v_mov.workspace_id
    for update;
  if not found then
    raise exception 'Barang tidak ditemukan di buku ini' using errcode = 'P0002';
  end if;

  v_reverse_delta := -v_mov.delta;
  v_after := v_item.stock + v_reverse_delta;
  if v_after < 0 then
    raise exception 'Tidak dapat membatalkan karena stok akan menjadi minus (% %)',
      v_after, v_item.unit
      using errcode = '22023';
  end if;

  update public.finance_stock_movements
    set voided_at = now(),
        void_reason = v_clean,
        updated_at = now()
    where id = v_mov.id;

  update public.finance_items
    set stock = v_after,
        updated_at = now()
    where id = v_item.id;

  v_ref_type := case
    when v_mov.movement_type = 'out' then 'stock_out_void'
    else 'stock_opname_void'
  end;

  insert into public.finance_stock_ledger (
    workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note
  ) values (
    v_mov.workspace_id,
    v_item.id,
    current_date,
    v_reverse_delta,
    v_item.stock,
    v_after,
    v_ref_type,
    v_mov.number,
    'Batal ' || v_mov.number || ': ' || v_clean
  );
end;
$$;

grant execute on function public.finance_set_item_min_stock(uuid, numeric) to authenticated;
grant execute on function public.finance_create_stock_out(uuid, uuid, date, numeric, text, text) to authenticated;
grant execute on function public.finance_create_stock_opname(uuid, uuid, date, numeric, text) to authenticated;
grant execute on function public.finance_void_stock_movement(uuid, text) to authenticated;

commit;
