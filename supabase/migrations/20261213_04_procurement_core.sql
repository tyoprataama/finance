-- ============================================================
-- Keuanganku · Migrasi 04: Pengadaan Inti (Fase 3)
-- Tabel: finance_vendors, finance_items, finance_vendor_prices,
--        finance_stock_ledger, finance_purchase_requests,
--        finance_quotes, finance_purchase_orders
-- Jalankan di Supabase Dashboard > SQL Editor setelah 01, 02, dan 03
-- sebelum memakai menu Pengadaan, Vendor, dan Barang.
--
-- Aturan migrasi ini: HANYA menambah dan mengubah.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Vendor & Daftar Harga Vendor
-- ------------------------------------------------------------
create table if not exists public.finance_vendors (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name         text not null,
  specialty    text,
  city         text,
  phone        text,
  payment_term text not null default 'Net 14',
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists finance_vendors_ws_idx
  on public.finance_vendors (workspace_id, name);

create table if not exists public.finance_items (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name                text not null,
  category_name       text not null default 'Operasional',
  expense_category_id uuid references public.finance_categories (id) on delete set null,
  unit                text not null default 'unit',
  ref_price           numeric(14, 2) not null check (ref_price > 0),
  stock               numeric(14, 2) not null default 0 check (stock >= 0),
  archived_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists finance_items_ws_idx
  on public.finance_items (workspace_id, name);

create table if not exists public.finance_vendor_prices (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.finance_workspaces (id) on delete restrict,
  vendor_id      uuid not null references public.finance_vendors (id) on delete restrict,
  item_id        uuid not null references public.finance_items (id) on delete restrict,
  unit_price     numeric(14, 2) not null check (unit_price > 0),
  shipping       numeric(14, 2) not null default 0 check (shipping >= 0),
  lead_days      integer not null default 2 check (lead_days >= 1),
  effective_date date not null default current_date,
  history        jsonb not null default '[]'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (workspace_id, vendor_id, item_id)
);
create index if not exists finance_vendor_prices_ws_idx
  on public.finance_vendor_prices (workspace_id, vendor_id, item_id);

create table if not exists public.finance_stock_ledger (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.finance_workspaces (id) on delete restrict,
  item_id      uuid not null references public.finance_items (id) on delete restrict,
  date         date not null default current_date,
  delta        numeric(14, 2) not null,
  stock_before numeric(14, 2) not null,
  stock_after  numeric(14, 2) not null check (stock_after >= 0),
  ref_type     text not null default 'opening',
  ref_code     text not null,
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists finance_stock_ledger_ws_idx
  on public.finance_stock_ledger (workspace_id, date desc, created_at desc);

-- ------------------------------------------------------------
-- 2. Permintaan (PR), Penawaran, Pesanan (PO)
-- ------------------------------------------------------------
create table if not exists public.finance_purchase_requests (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number              text not null,
  date                date not null default current_date,
  item_id             uuid not null references public.finance_items (id) on delete restrict,
  item_name           text not null,
  unit                text not null,
  qty                 numeric(10, 2) not null check (qty > 0),
  ref_price           numeric(14, 2) not null default 0 check (ref_price >= 0),
  need_date           date not null,
  requester           text not null,
  approver            text not null,
  note                text,
  approval_status     text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  approval_note       text,
  approved_at         timestamptz,
  reason_non_cheapest text,
  voided_at           timestamptz,
  void_reason         text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (workspace_id, number)
);
create index if not exists finance_pr_ws_date_idx
  on public.finance_purchase_requests (workspace_id, date desc, created_at desc);

create table if not exists public.finance_quotes (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.finance_workspaces (id) on delete restrict,
  pr_id        uuid not null references public.finance_purchase_requests (id) on delete restrict,
  vendor_id    uuid not null references public.finance_vendors (id) on delete restrict,
  vendor_name  text not null,
  unit_price   numeric(14, 2) not null check (unit_price > 0),
  shipping     numeric(14, 2) not null default 0 check (shipping >= 0),
  lead_days    integer not null default 2 check (lead_days >= 1),
  payment_term text not null default 'Net 14',
  source_date  date,
  is_modified  boolean not null default false,
  is_chosen    boolean not null default false,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (pr_id, vendor_id)
);
create index if not exists finance_quotes_ws_pr_idx
  on public.finance_quotes (workspace_id, pr_id)
  where is_active = true;
create unique index if not exists finance_quotes_one_chosen
  on public.finance_quotes (pr_id)
  where is_chosen = true and is_active = true;

create table if not exists public.finance_purchase_orders (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number        text not null,
  pr_id         uuid not null references public.finance_purchase_requests (id) on delete restrict,
  quote_id      uuid not null references public.finance_quotes (id) on delete restrict,
  vendor_id     uuid not null references public.finance_vendors (id) on delete restrict,
  vendor_name   text not null,
  item_id       uuid not null references public.finance_items (id) on delete restrict,
  item_name     text not null,
  unit          text not null,
  qty_ordered   numeric(10, 2) not null check (qty_ordered > 0),
  unit_price    numeric(14, 2) not null check (unit_price > 0),
  shipping      numeric(14, 2) not null default 0 check (shipping >= 0),
  total_amount  numeric(14, 2) not null check (total_amount > 0),
  payment_term  text not null default 'Net 14',
  date          date not null default current_date,
  eta_date      date not null,
  ship_to       text,
  receive_terms text,
  voided_at     timestamptz,
  void_reason   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (workspace_id, number)
);
create index if not exists finance_po_ws_date_idx
  on public.finance_purchase_orders (workspace_id, date desc, created_at desc);
create unique index if not exists finance_po_one_active_per_pr
  on public.finance_purchase_orders (pr_id)
  where voided_at is null;

-- ------------------------------------------------------------
-- 3. RLS untuk seluruh tabel baru
-- ------------------------------------------------------------
alter table public.finance_vendors enable row level security;
alter table public.finance_items enable row level security;
alter table public.finance_vendor_prices enable row level security;
alter table public.finance_stock_ledger enable row level security;
alter table public.finance_purchase_requests enable row level security;
alter table public.finance_quotes enable row level security;
alter table public.finance_purchase_orders enable row level security;

do $$ begin
  create policy "finance_vendors_ws" on public.finance_vendors
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_items_ws" on public.finance_items
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_vendor_prices_ws" on public.finance_vendor_prices
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_stock_ledger_ws" on public.finance_stock_ledger
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_purchase_requests_ws" on public.finance_purchase_requests
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_quotes_ws" on public.finance_quotes
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_purchase_orders_ws" on public.finance_purchase_orders
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 4. Format Nomor PO di Buku & Helper Penomoran Server (PR-YYYY-001, format PO kustom per buku)
-- ------------------------------------------------------------
alter table public.finance_workspaces
  add column if not exists po_number_format text not null default 'PO-{TAHUN}-{NOMOR}'
  check (
    position('{NOMOR}' in po_number_format) > 0
    and position('{TAHUN}' in po_number_format) > 0
  );

create or replace function public.finance_next_proc_number(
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
  v_year integer := extract(year from v_date)::int;
  v_mm text := to_char(v_date, 'MM');
  v_romawi text := (array['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'])[extract(month from v_date)::int];
  v_full_prefix text := p_prefix || '-' || v_yyyy || '-';
  v_max integer := 0;
  v_format text;
  v_seq integer;
  v_nomor text;
  v_candidate text;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;
  if p_prefix not in ('PR', 'PO') then
    raise exception 'Prefix dokumen pengadaan tidak valid' using errcode = '22023';
  end if;

  if p_prefix = 'PR' then
    perform pg_advisory_xact_lock(hashtext(p_workspace_id::text || v_full_prefix));
    select coalesce(max(substring(number from length(v_full_prefix) + 1)::int), 0)
      into v_max
      from public.finance_purchase_requests
      where workspace_id = p_workspace_id
        and number like v_full_prefix || '%'
        and substring(number from length(v_full_prefix) + 1) ~ '^\d+$';
    return v_full_prefix || lpad((v_max + 1)::text, 3, '0');
  end if;

  perform pg_advisory_xact_lock(hashtext(p_workspace_id::text || 'PO-' || v_yyyy));

  select po_number_format
    into v_format
    from public.finance_workspaces
    where id = p_workspace_id;

  if v_format is null
     or trim(v_format) = ''
     or position('{NOMOR}' in v_format) = 0
     or position('{TAHUN}' in v_format) = 0 then
    v_format := 'PO-{TAHUN}-{NOMOR}';
  end if;

  select count(*)::int + 1
    into v_seq
    from public.finance_purchase_orders
    where workspace_id = p_workspace_id
      and extract(year from date)::int = v_year;

  loop
    v_nomor := case when v_seq < 1000 then lpad(v_seq::text, 3, '0') else v_seq::text end;
    v_candidate := replace(v_format, '{NOMOR}', v_nomor);
    v_candidate := replace(v_candidate, '{TAHUN}', v_yyyy);
    v_candidate := replace(v_candidate, '{BULAN}', v_mm);
    v_candidate := replace(v_candidate, '{ROMAWI}', v_romawi);
    exit when not exists (
      select 1
      from public.finance_purchase_orders
      where workspace_id = p_workspace_id
        and number = v_candidate
    );
    v_seq := v_seq + 1;
  end loop;

  return v_candidate;
end;
$$;

-- ------------------------------------------------------------
-- 5. RPC: Buat Barang + Catatan Stok Awal di Buku Stok
-- ------------------------------------------------------------
create or replace function public.finance_create_item(
  p_workspace_id uuid,
  p_name text,
  p_category_name text,
  p_expense_category_id uuid default null,
  p_unit text default 'unit',
  p_ref_price numeric default 0,
  p_stock numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_item_id uuid;
  v_stock numeric(14, 2);
  v_price numeric(14, 2);
  v_actor uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Barang hanya bisa dibuat di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  if nullif(trim(coalesce(p_name, '')), '') is null then
    raise exception 'Nama barang wajib diisi' using errcode = '22023';
  end if;

  v_price := round(coalesce(p_ref_price, 0), 0);
  if v_price <= 0 then
    raise exception 'Harga acuan harus lebih dari 0' using errcode = '22023';
  end if;

  v_stock := round(coalesce(p_stock, 0), 2);
  if v_stock < 0 then
    raise exception 'Stok awal tidak boleh negatif' using errcode = '22023';
  end if;

  if p_expense_category_id is not null and not exists (
    select 1 from public.finance_categories c
    where c.id = p_expense_category_id and c.workspace_id = p_workspace_id
  ) then
    raise exception 'Kategori pengeluaran bukan milik buku ini' using errcode = '22023';
  end if;

  v_actor := coalesce(auth.uid(), v_ws.owner_id);

  insert into public.finance_items (
    workspace_id, user_id, name, category_name, expense_category_id, unit, ref_price, stock
  ) values (
    p_workspace_id,
    v_actor,
    trim(p_name),
    coalesce(nullif(trim(coalesce(p_category_name, '')), ''), 'Operasional'),
    p_expense_category_id,
    coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'unit'),
    v_price,
    v_stock
  )
  returning id into v_item_id;

  if v_stock > 0 then
    insert into public.finance_stock_ledger (
      workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note
    ) values (
      p_workspace_id, v_item_id, current_date, v_stock, 0, v_stock, 'opening', 'STOK-AWAL', 'Stok awal barang'
    );
  end if;

  return v_item_id;
end;
$$;

-- ------------------------------------------------------------
-- 6. RPC: Upsert Harga Vendor + Simpan Riwayat Harga Lama
-- ------------------------------------------------------------
create or replace function public.finance_upsert_vendor_price(
  p_workspace_id uuid,
  p_vendor_id uuid,
  p_item_id uuid,
  p_unit_price numeric,
  p_shipping numeric default 0,
  p_lead_days integer default 2,
  p_effective_date date default current_date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_existing public.finance_vendor_prices%rowtype;
  v_price numeric(14, 2);
  v_ship numeric(14, 2);
  v_days integer;
  v_hist jsonb;
  v_id uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Daftar harga hanya berlaku di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.finance_vendors v
    where v.id = p_vendor_id and v.workspace_id = p_workspace_id
  ) then
    raise exception 'Vendor tidak ditemukan di buku ini' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.finance_items it
    where it.id = p_item_id and it.workspace_id = p_workspace_id
  ) then
    raise exception 'Barang tidak ditemukan di buku ini' using errcode = '22023';
  end if;

  v_price := round(coalesce(p_unit_price, 0), 0);
  if v_price <= 0 then
    raise exception 'Harga satuan harus lebih dari 0' using errcode = '22023';
  end if;

  v_ship := round(coalesce(p_shipping, 0), 0);
  if v_ship < 0 then
    raise exception 'Ongkir tidak boleh negatif' using errcode = '22023';
  end if;

  v_days := coalesce(p_lead_days, 2);
  if v_days < 1 then
    raise exception 'Lama kirim minimal 1 hari' using errcode = '22023';
  end if;

  if p_effective_date is null then
    raise exception 'Tanggal berlaku wajib diisi' using errcode = '22023';
  end if;

  select * into v_existing
    from public.finance_vendor_prices
    where workspace_id = p_workspace_id and vendor_id = p_vendor_id and item_id = p_item_id
    for update;

  if found then
    v_hist := coalesce(v_existing.history, '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'unit_price', v_existing.unit_price,
        'shipping', v_existing.shipping,
        'lead_days', v_existing.lead_days,
        'effective_date', v_existing.effective_date
      )
    );
    update public.finance_vendor_prices
      set unit_price = v_price,
          shipping = v_ship,
          lead_days = v_days,
          effective_date = p_effective_date,
          history = v_hist,
          updated_at = now()
      where id = v_existing.id
      returning id into v_id;
    return v_id;
  end if;

  insert into public.finance_vendor_prices (
    workspace_id, vendor_id, item_id, unit_price, shipping, lead_days, effective_date, history
  ) values (
    p_workspace_id, p_vendor_id, p_item_id, v_price, v_ship, v_days, p_effective_date, '[]'::jsonb
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- ------------------------------------------------------------
-- 7. RPC: Buat Permintaan Pembelian (PR) — Nomor Dibuat di Server
-- ------------------------------------------------------------
create or replace function public.finance_create_pr(
  p_workspace_id uuid,
  p_item_id uuid,
  p_qty numeric,
  p_date date,
  p_need_date date,
  p_requester text,
  p_approver text,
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
  v_qty numeric(10, 2);
  v_number text;
  v_pr_id uuid;
  v_actor uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Permintaan hanya bisa dibuat di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  select * into v_item from public.finance_items where id = p_item_id and workspace_id = p_workspace_id;
  if not found or v_item.archived_at is not null then
    raise exception 'Barang aktif tidak ditemukan di buku ini' using errcode = '22023';
  end if;

  v_qty := round(coalesce(p_qty, 0), 2);
  if v_qty <= 0 then
    raise exception 'Jumlah permintaan harus lebih dari 0' using errcode = '22023';
  end if;

  if p_date is null or p_need_date is null then
    raise exception 'Tanggal permintaan dan tanggal butuh wajib diisi' using errcode = '22023';
  end if;

  if p_need_date < p_date then
    raise exception 'Tanggal butuh tidak boleh sebelum tanggal permintaan' using errcode = '22023';
  end if;

  if nullif(trim(coalesce(p_requester, '')), '') is null
     or nullif(trim(coalesce(p_approver, '')), '') is null then
    raise exception 'Peminta dan penyetuju wajib diisi' using errcode = '22023';
  end if;

  v_number := public.finance_next_proc_number(p_workspace_id, 'PR', p_date);
  v_actor := coalesce(auth.uid(), v_ws.owner_id);

  insert into public.finance_purchase_requests (
    workspace_id, user_id, number, date, item_id, item_name, unit,
    qty, ref_price, need_date, requester, approver, note
  ) values (
    p_workspace_id,
    v_actor,
    v_number,
    p_date,
    v_item.id,
    v_item.name,
    v_item.unit,
    v_qty,
    v_item.ref_price,
    p_need_date,
    trim(p_requester),
    trim(p_approver),
    nullif(trim(coalesce(p_note, '')), '')
  )
  returning id into v_pr_id;

  return v_pr_id;
end;
$$;

-- ------------------------------------------------------------
-- 8. RPC: Simpan Pembanding Penawaran (Terkunci setelah PO, Wajib Alasan Non-Termurah)
-- ------------------------------------------------------------
create or replace function public.finance_save_quotes(
  p_pr_id uuid,
  p_quotes jsonb,
  p_reason_non_cheapest text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pr public.finance_purchase_requests%rowtype;
  v_min_total numeric(14, 2);
  v_chosen_total numeric(14, 2);
  v_chosen_vendor_id uuid;
  v_chosen_price numeric(14, 2);
  v_chosen_ship numeric(14, 2);
  v_prev_vendor_id uuid;
  v_prev_price numeric(14, 2);
  v_prev_ship numeric(14, 2);
  v_has_prev_chosen boolean := false;
  v_chosen_changed boolean := false;
  v_chosen_count integer := 0;
  v_elem jsonb;
  v_vendor public.finance_vendors%rowtype;
  v_price numeric(14, 2);
  v_ship numeric(14, 2);
  v_days integer;
  v_row_total numeric(14, 2);
  v_chosen boolean;
  v_src_date date;
  v_seen_vendors uuid[] := array[]::uuid[];
begin
  select * into v_pr from public.finance_purchase_requests where id = p_pr_id for update;
  if not found then
    raise exception 'Permintaan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_pr.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_pr.voided_at is not null then
    raise exception 'Permintaan sudah dibatalkan' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_purchase_orders po
    where po.pr_id = p_pr_id and po.voided_at is null
  ) then
    raise exception 'Penawaran terkunci karena PO sudah terbit' using errcode = '22023';
  end if;

  if p_quotes is null or jsonb_typeof(p_quotes) <> 'array' or jsonb_array_length(p_quotes) = 0 then
    raise exception 'Minimal satu vendor harus punya harga penawaran' using errcode = '22023';
  end if;

  for v_elem in select value from jsonb_array_elements(p_quotes)
  loop
    if nullif(coalesce(v_elem->>'vendor_id', ''), '') is null then
      raise exception 'Vendor penawaran tidak valid' using errcode = '22023';
    end if;

    select * into v_vendor
      from public.finance_vendors
      where id = (v_elem->>'vendor_id')::uuid
        and workspace_id = v_pr.workspace_id;
    if not found then
      raise exception 'Vendor bukan milik buku ini' using errcode = '22023';
    end if;

    if v_vendor.id = any(v_seen_vendors) then
      raise exception 'Vendor tidak boleh duplikat dalam penawaran' using errcode = '22023';
    end if;
    v_seen_vendors := array_append(v_seen_vendors, v_vendor.id);

    v_price := round(coalesce((v_elem->>'unit_price')::numeric, 0), 0);
    if v_price <= 0 then
      raise exception 'Harga satuan penawaran harus lebih dari 0' using errcode = '22023';
    end if;

    v_ship := round(coalesce((v_elem->>'shipping')::numeric, 0), 0);
    if v_ship < 0 then
      raise exception 'Ongkir penawaran tidak boleh negatif' using errcode = '22023';
    end if;

    v_days := greatest(1, coalesce((v_elem->>'lead_days')::integer, 2));
    v_chosen := coalesce((v_elem->>'is_chosen')::boolean, false);
    v_row_total := round(v_pr.qty * v_price, 0) + v_ship;

    if v_min_total is null or v_row_total < v_min_total then
      v_min_total := v_row_total;
    end if;

    if v_chosen then
      v_chosen_count := v_chosen_count + 1;
      v_chosen_total := v_row_total;
      v_chosen_vendor_id := v_vendor.id;
      v_chosen_price := v_price;
      v_chosen_ship := v_ship;
    end if;
  end loop;

  if v_chosen_count <> 1 then
    raise exception 'Pilih tepat satu vendor pemenang' using errcode = '22023';
  end if;

  if v_chosen_total > v_min_total
     and nullif(trim(coalesce(p_reason_non_cheapest, '')), '') is null then
    raise exception 'Alasan wajib diisi bila tidak memilih total termurah' using errcode = '22023';
  end if;

  select vendor_id, unit_price, shipping
    into v_prev_vendor_id, v_prev_price, v_prev_ship
    from public.finance_quotes
    where pr_id = p_pr_id and is_active = true and is_chosen = true
    limit 1;
  v_has_prev_chosen := found;

  v_chosen_changed := (not v_has_prev_chosen)
    or (v_prev_vendor_id <> v_chosen_vendor_id)
    or (v_prev_price <> v_chosen_price)
    or (coalesce(v_prev_ship, 0) <> v_chosen_ship)
    or ((round(v_pr.qty * v_prev_price, 0) + coalesce(v_prev_ship, 0)) <> v_chosen_total);

  -- Nonaktifkan penawaran lama (tanpa DELETE) lalu upsert penawaran baru
  update public.finance_quotes
    set is_active = false,
        is_chosen = false,
        updated_at = now()
    where pr_id = p_pr_id;

  for v_elem in select value from jsonb_array_elements(p_quotes)
  loop
    select * into v_vendor
      from public.finance_vendors
      where id = (v_elem->>'vendor_id')::uuid
        and workspace_id = v_pr.workspace_id;
    v_price := round((v_elem->>'unit_price')::numeric, 0);
    v_ship := round(coalesce((v_elem->>'shipping')::numeric, 0), 0);
    v_days := greatest(1, coalesce((v_elem->>'lead_days')::integer, 2));
    v_chosen := coalesce((v_elem->>'is_chosen')::boolean, false);
    v_src_date := nullif(coalesce(v_elem->>'source_date', ''), '')::date;

    insert into public.finance_quotes (
      workspace_id, pr_id, vendor_id, vendor_name, unit_price, shipping, lead_days,
      payment_term, source_date, is_modified, is_chosen, is_active
    ) values (
      v_pr.workspace_id,
      p_pr_id,
      v_vendor.id,
      v_vendor.name,
      v_price,
      v_ship,
      v_days,
      coalesce(nullif(trim(coalesce(v_elem->>'payment_term', '')), ''), v_vendor.payment_term),
      v_src_date,
      coalesce((v_elem->>'is_modified')::boolean, false),
      v_chosen,
      true
    )
    on conflict (pr_id, vendor_id) do update
      set vendor_name = excluded.vendor_name,
          unit_price = excluded.unit_price,
          shipping = excluded.shipping,
          lead_days = excluded.lead_days,
          payment_term = excluded.payment_term,
          source_date = excluded.source_date,
          is_modified = excluded.is_modified,
          is_chosen = excluded.is_chosen,
          is_active = true,
          updated_at = now();
  end loop;

  update public.finance_purchase_requests
    set reason_non_cheapest = case
          when v_chosen_total > v_min_total then trim(p_reason_non_cheapest)
          else null
        end,
        approval_status = case
          when v_chosen_changed and approval_status in ('approved', 'rejected') then 'pending'
          else approval_status
        end,
        approved_at = case
          when v_chosen_changed and approval_status in ('approved', 'rejected') then null
          else approved_at
        end,
        approval_note = case
          when v_chosen_changed and approval_status in ('approved', 'rejected') then null
          else approval_note
        end,
        updated_at = now()
    where id = p_pr_id;
end;
$$;

-- ------------------------------------------------------------
-- 9. RPC: Persetujuan / Penolakan Permintaan (PR)
-- ------------------------------------------------------------
create or replace function public.finance_decide_pr(
  p_pr_id uuid,
  p_decision text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pr public.finance_purchase_requests%rowtype;
begin
  select * into v_pr from public.finance_purchase_requests where id = p_pr_id for update;
  if not found then
    raise exception 'Permintaan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_pr.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_pr.voided_at is not null then
    raise exception 'Permintaan sudah dibatalkan' using errcode = '22023';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Keputusan persetujuan tidak valid' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_purchase_orders po
    where po.pr_id = p_pr_id and po.voided_at is null
  ) then
    raise exception 'Status persetujuan terkunci karena PO sudah terbit' using errcode = '22023';
  end if;

  if p_decision = 'approved' and not exists (
    select 1 from public.finance_quotes q
    where q.pr_id = p_pr_id and q.is_active = true and q.is_chosen = true
  ) then
    raise exception 'Pilih vendor di tahap Penawaran sebelum menyetujui' using errcode = '22023';
  end if;

  update public.finance_purchase_requests
    set approval_status = p_decision,
        approval_note = nullif(trim(coalesce(p_note, '')), ''),
        approved_at = now(),
        updated_at = now()
    where id = p_pr_id;
end;
$$;

-- ------------------------------------------------------------
-- 10. RPC: Terbitkan PO dari PR & Penawaran Terpilih (Idempoten!)
-- ------------------------------------------------------------
create or replace function public.finance_issue_po(
  p_pr_id uuid,
  p_date date,
  p_eta_date date,
  p_ship_to text default null,
  p_receive_terms text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pr public.finance_purchase_requests%rowtype;
  v_q public.finance_quotes%rowtype;
  v_existing_po uuid;
  v_po_id uuid;
  v_number text;
  v_total numeric(14, 2);
  v_actor uuid;
begin
  select * into v_pr from public.finance_purchase_requests where id = p_pr_id for update;
  if not found then
    raise exception 'Permintaan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_pr.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_pr.voided_at is not null then
    raise exception 'Permintaan sudah dibatalkan' using errcode = '22023';
  end if;

  -- Idempoten: klik dua kali tidak membuat PO ganda
  select id into v_existing_po
    from public.finance_purchase_orders
    where pr_id = p_pr_id and voided_at is null
    limit 1;
  if found then
    return v_existing_po;
  end if;

  if v_pr.approval_status <> 'approved' then
    raise exception 'Permintaan harus disetujui sebelum menerbitkan PO' using errcode = '22023';
  end if;

  if p_date is null or p_eta_date is null then
    raise exception 'Tanggal PO dan target tiba wajib diisi' using errcode = '22023';
  end if;

  if p_eta_date < p_date then
    raise exception 'Target tiba tidak boleh sebelum tanggal PO' using errcode = '22023';
  end if;

  select * into v_q
    from public.finance_quotes
    where pr_id = p_pr_id
      and workspace_id = v_pr.workspace_id
      and is_active = true
      and is_chosen = true
    limit 1;
  if not found then
    raise exception 'Belum ada vendor terpilih pada penawaran PR ini' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.finance_vendors v
    where v.id = v_q.vendor_id and v.workspace_id = v_pr.workspace_id
  ) or not exists (
    select 1 from public.finance_items it
    where it.id = v_pr.item_id and it.workspace_id = v_pr.workspace_id
  ) then
    raise exception 'Referensi vendor atau barang tidak sesuai buku' using errcode = '22023';
  end if;

  -- Pembulatan per baris ke rupiah bulat + ongkir sekali per PO
  v_total := round(v_pr.qty * v_q.unit_price, 0) + round(coalesce(v_q.shipping, 0), 0);
  if v_total <= 0 then
    raise exception 'Total PO harus lebih dari 0' using errcode = '22023';
  end if;

  v_number := public.finance_next_proc_number(v_pr.workspace_id, 'PO', p_date);
  v_actor := coalesce(auth.uid(), v_pr.user_id);

  insert into public.finance_purchase_orders (
    workspace_id, user_id, number, pr_id, quote_id, vendor_id, vendor_name,
    item_id, item_name, unit, qty_ordered, unit_price, shipping, total_amount,
    payment_term, date, eta_date, ship_to, receive_terms
  ) values (
    v_pr.workspace_id,
    v_actor,
    v_number,
    v_pr.id,
    v_q.id,
    v_q.vendor_id,
    v_q.vendor_name,
    v_pr.item_id,
    v_pr.item_name,
    v_pr.unit,
    v_pr.qty,
    v_q.unit_price,
    v_q.shipping,
    v_total,
    v_q.payment_term,
    p_date,
    p_eta_date,
    nullif(trim(coalesce(p_ship_to, '')), ''),
    nullif(trim(coalesce(p_receive_terms, '')), '')
  )
  returning id into v_po_id;

  return v_po_id;
end;
$$;

-- ------------------------------------------------------------
-- 11. RPC: Batalkan PR / Batalkan PO (wajib alasan, tidak menghapus)
-- ------------------------------------------------------------
create or replace function public.finance_void_pr(p_pr_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pr public.finance_purchase_requests%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
begin
  if v_clean = '' then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_pr from public.finance_purchase_requests where id = p_pr_id for update;
  if not found then
    raise exception 'Permintaan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_pr.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_pr.voided_at is not null then
    return;
  end if;

  if exists (
    select 1 from public.finance_purchase_orders po
    where po.pr_id = p_pr_id and po.voided_at is null
  ) then
    raise exception 'Batalkan PO terlebih dahulu sebelum membatalkan permintaan' using errcode = '22023';
  end if;

  update public.finance_purchase_requests
    set voided_at = now(),
        void_reason = v_clean,
        updated_at = now()
    where id = p_pr_id;
end;
$$;

create or replace function public.finance_void_po(p_po_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.finance_purchase_orders%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
begin
  if v_clean = '' then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_po from public.finance_purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Pesanan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_po.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_po.voided_at is not null then
    return;
  end if;

  update public.finance_purchase_orders
    set voided_at = now(),
        void_reason = v_clean,
        updated_at = now()
    where id = p_po_id;
end;
$$;

grant execute on function public.finance_next_proc_number(uuid, text, date) to authenticated;
grant execute on function public.finance_create_item(uuid, text, text, uuid, text, numeric, numeric) to authenticated;
grant execute on function public.finance_upsert_vendor_price(uuid, uuid, uuid, numeric, numeric, integer, date) to authenticated;
grant execute on function public.finance_create_pr(uuid, uuid, numeric, date, date, text, text, text) to authenticated;
grant execute on function public.finance_save_quotes(uuid, jsonb, text) to authenticated;
grant execute on function public.finance_decide_pr(uuid, text, text) to authenticated;
grant execute on function public.finance_issue_po(uuid, date, date, text, text) to authenticated;
grant execute on function public.finance_void_pr(uuid, text) to authenticated;
grant execute on function public.finance_void_po(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- 12. Nota Tunai: kolom cash_received + RPC (tanpa overload finance_create_receipt)
-- ------------------------------------------------------------
alter table public.finance_receipts
  add column if not exists cash_received numeric(14, 2)
  check (cash_received is null or cash_received >= 0);

create or replace function public.finance_set_receipt_cash_received(
  p_receipt_id uuid,
  p_cash_received numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.finance_receipts%rowtype;
  v_cash numeric(14, 2);
  v_subtotal numeric(14, 2);
  v_dpp numeric(14, 2);
  v_tax_rate numeric(5, 2);
  v_total numeric(14, 2);
begin
  select * into v_r from public.finance_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Nota tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_r.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_r.voided_at is not null then
    raise exception 'Nota sudah dibatalkan' using errcode = '22023';
  end if;

  if p_cash_received is null then
    update public.finance_receipts
      set cash_received = null,
          updated_at = now()
      where id = p_receipt_id;
    return;
  end if;

  if v_r.payment_method <> 'cash' then
    raise exception 'Uang diterima hanya berlaku untuk metode Tunai' using errcode = '22023';
  end if;

  v_cash := round(p_cash_received, 0);
  if v_cash < 0 then
    raise exception 'Uang diterima tidak boleh negatif' using errcode = '22023';
  end if;

  select coalesce(sum(round(qty * unit_price, 0)), 0)
    into v_subtotal
    from public.finance_receipt_items
    where receipt_id = p_receipt_id;

  v_dpp := greatest(0, v_subtotal - coalesce(v_r.discount, 0));
  v_tax_rate := case when v_r.doc_type = 'invoice' then coalesce(v_r.tax_rate, 0) else 0 end;
  v_total := v_dpp + round(v_dpp * (v_tax_rate / 100.0), 0);

  if v_r.status = 'paid' and v_cash < v_total then
    raise exception 'Uang diterima kurang dari total nota' using errcode = '22023';
  end if;

  update public.finance_receipts
    set cash_received = v_cash,
        updated_at = now()
    where id = p_receipt_id;
end;
$$;

grant execute on function public.finance_set_receipt_cash_received(uuid, numeric) to authenticated;

-- Perbarui finance_mark_receipt_paid: kosongkan cash_received jika < total (dianggap uang pas)
create or replace function public.finance_mark_receipt_paid(p_receipt_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.finance_receipts%rowtype;
  v_tx_active boolean;
  v_subtotal numeric(14, 2);
  v_dpp numeric(14, 2);
  v_tax numeric(14, 2);
  v_total numeric(14, 2);
  v_cat_id uuid;
  v_tx_id uuid;
  v_actor uuid;
begin
  select * into v_r from public.finance_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Nota tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_r.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_r.voided_at is not null then
    raise exception 'Nota yang sudah dibatalkan tidak dapat dilunasi' using errcode = '22023';
  end if;

  if v_r.status = 'paid' and v_r.transaction_id is not null then
    select exists (
      select 1 from public.finance_transactions
      where id = v_r.transaction_id and voided_at is null
    ) into v_tx_active;
    if v_tx_active then
      return v_r.transaction_id;
    end if;
  end if;

  select coalesce(sum(round(qty * unit_price, 0)), 0)
    into v_subtotal
    from public.finance_receipt_items
    where receipt_id = v_r.id;

  v_dpp := greatest(0, v_subtotal - coalesce(v_r.discount, 0));
  v_tax := case
    when v_r.doc_type = 'invoice' then round(v_dpp * coalesce(v_r.tax_rate, 0) / 100.0, 0)
    else 0
  end;
  v_total := v_dpp + v_tax;

  select id
    into v_cat_id
    from public.finance_categories
    where workspace_id = v_r.workspace_id
      and type = 'income'
      and archived_at is null
    order by (name = 'Penjualan') desc, created_at asc
    limit 1;

  v_actor := coalesce(auth.uid(), v_r.user_id);

  insert into public.finance_transactions (
    user_id, workspace_id, category_id, type, amount, note, date, counterparty, payment_method
  ) values (
    v_actor,
    v_r.workspace_id,
    v_cat_id,
    'income',
    v_total,
    (case when v_r.doc_type = 'invoice' then 'Pelunasan ' else 'Struk ' end) || v_r.number ||
      coalesce(' (' || nullif(trim(coalesce(v_r.customer_name, '')), '') || ')', ''),
    current_date,
    v_r.customer_name,
    v_r.payment_method
  )
  returning id into v_tx_id;

  update public.finance_receipts
    set status = 'paid',
        paid_at = now(),
        cash_received = case
          when cash_received is not null and cash_received < v_total then null
          else cash_received
        end,
        transaction_id = v_tx_id,
        updated_at = now()
    where id = v_r.id;

  return v_tx_id;
end;
$$;

grant execute on function public.finance_mark_receipt_paid(uuid) to authenticated;

commit;
