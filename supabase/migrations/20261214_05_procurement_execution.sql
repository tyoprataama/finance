-- ============================================================
-- Keuanganku · Migrasi 05: Eksekusi Pengadaan (Fase 4)
-- Fitur: Penerimaan (GRN) + Tutup Sisa PO + Stok Otomatis,
--        Tagihan Vendor + Pencocokan & Resolusi Selisih,
--        Pembayaran Vendor + Pengeluaran Otomatis & Batal Berantai.
-- Jalankan di Supabase Dashboard > SQL Editor setelah 01..04.
--
-- Aturan migrasi ini: HANYA menambah dan mengubah.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Kolom Tutup Sisa pada PO
-- ------------------------------------------------------------
alter table public.finance_purchase_orders
  add column if not exists closed_short boolean not null default false,
  add column if not exists close_reason text,
  add column if not exists closed_at timestamptz;

-- ------------------------------------------------------------
-- 2. Tabel Penerimaan Barang (GRN), Tagihan Vendor, Pembayaran Vendor
-- ------------------------------------------------------------
create table if not exists public.finance_goods_receipts (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number       text not null,
  po_id        uuid not null references public.finance_purchase_orders (id) on delete restrict,
  date         date not null default current_date,
  qty_received numeric(10, 2) not null default 0 check (qty_received >= 0),
  qty_rejected numeric(10, 2) not null default 0 check (qty_rejected >= 0),
  note         text,
  voided_at    timestamptz,
  void_reason  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (qty_received > 0 or qty_rejected > 0),
  unique (workspace_id, number)
);

create index if not exists finance_grn_ws_date_idx
  on public.finance_goods_receipts (workspace_id, date desc, created_at desc);

create index if not exists finance_grn_ws_po_active_idx
  on public.finance_goods_receipts (workspace_id, po_id)
  where voided_at is null;

create table if not exists public.finance_vendor_invoices (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  po_id             uuid not null references public.finance_purchase_orders (id) on delete restrict,
  invoice_number    text not null,
  date              date not null default current_date,
  qty_billed        numeric(10, 2) not null check (qty_billed > 0),
  unit_price        numeric(14, 2) not null check (unit_price > 0),
  shipping          numeric(14, 2) not null default 0 check (shipping >= 0),
  total_amount      numeric(14, 2) not null check (total_amount > 0),
  resolution        text not null default 'none' check (resolution in ('none', 'revision_requested', 'approved_variance')),
  resolution_reason text,
  resolved_at       timestamptz,
  voided_at         timestamptz,
  void_reason       text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists finance_vinv_ws_date_idx
  on public.finance_vendor_invoices (workspace_id, date desc, created_at desc);

create unique index if not exists finance_vendor_invoices_one_active_per_po
  on public.finance_vendor_invoices (po_id)
  where voided_at is null;

create table if not exists public.finance_vendor_payments (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number            text not null,
  po_id             uuid not null references public.finance_purchase_orders (id) on delete restrict,
  vendor_invoice_id uuid not null references public.finance_vendor_invoices (id) on delete restrict,
  transaction_id    uuid references public.finance_transactions (id) on delete set null,
  date              date not null default current_date,
  amount            numeric(14, 2) not null check (amount > 0),
  payment_method    text not null default 'transfer' check (payment_method in ('cash', 'qris', 'transfer', 'other')),
  note              text,
  voided_at         timestamptz,
  void_reason       text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (workspace_id, number)
);

create index if not exists finance_vpay_ws_date_idx
  on public.finance_vendor_payments (workspace_id, date desc, created_at desc);

create unique index if not exists finance_vendor_payments_one_active_per_po
  on public.finance_vendor_payments (po_id)
  where voided_at is null;

create index if not exists finance_vpay_tx_idx
  on public.finance_vendor_payments (transaction_id)
  where transaction_id is not null;

-- ------------------------------------------------------------
-- 3. RLS untuk seluruh tabel baru Fase 4
-- ------------------------------------------------------------
alter table public.finance_goods_receipts enable row level security;
alter table public.finance_vendor_invoices enable row level security;
alter table public.finance_vendor_payments enable row level security;

do $$ begin
  create policy "finance_goods_receipts_ws" on public.finance_goods_receipts
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_vendor_invoices_ws" on public.finance_vendor_invoices
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "finance_vendor_payments_ws" on public.finance_vendor_payments
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 4. Update Helper Penomoran Server: dukung GRN & PAY (PR/PO tetap persis)
-- ------------------------------------------------------------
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
  if p_prefix not in ('PR', 'PO', 'GRN', 'PAY') then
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

  if p_prefix = 'GRN' then
    perform pg_advisory_xact_lock(hashtext(p_workspace_id::text || v_full_prefix));
    select coalesce(max(substring(number from length(v_full_prefix) + 1)::int), 0)
      into v_max
      from public.finance_goods_receipts
      where workspace_id = p_workspace_id
        and number like v_full_prefix || '%'
        and substring(number from length(v_full_prefix) + 1) ~ '^\d+$';
    return v_full_prefix || lpad((v_max + 1)::text, 3, '0');
  end if;

  if p_prefix = 'PAY' then
    perform pg_advisory_xact_lock(hashtext(p_workspace_id::text || v_full_prefix));
    select coalesce(max(substring(number from length(v_full_prefix) + 1)::int), 0)
      into v_max
      from public.finance_vendor_payments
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
-- 5. Update finance_void_po: tolak bila ada GRN/tagihan/pembayaran aktif
-- ------------------------------------------------------------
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

  if exists (
    select 1 from public.finance_goods_receipts g
    where g.po_id = p_po_id and g.voided_at is null
  ) then
    raise exception 'Batalkan penerimaan barang terlebih dahulu sebelum membatalkan PO' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_vendor_invoices vi
    where vi.po_id = p_po_id and vi.voided_at is null
  ) then
    raise exception 'PO sudah memiliki tagihan aktif' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_vendor_payments vp
    where vp.po_id = p_po_id and vp.voided_at is null
  ) then
    raise exception 'Batalkan pembayaran terlebih dahulu sebelum membatalkan PO' using errcode = '22023';
  end if;

  update public.finance_purchase_orders
    set voided_at = now(),
        void_reason = v_clean,
        updated_at = now()
    where id = p_po_id;
end;
$$;

-- ------------------------------------------------------------
-- 6. RPC: Catat Penerimaan (GRN) -> naikkan stok & catat buku stok (Aturan 6.5)
-- ------------------------------------------------------------
create or replace function public.finance_create_grn(
  p_po_id uuid,
  p_date date,
  p_qty_received numeric,
  p_qty_rejected numeric default 0,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.finance_purchase_orders%rowtype;
  v_item public.finance_items%rowtype;
  v_recv numeric(10, 2);
  v_rej numeric(10, 2);
  v_already numeric(10, 2);
  v_remaining numeric(10, 2);
  v_number text;
  v_grn_id uuid;
  v_actor uuid;
  v_after numeric(14, 2);
begin
  select * into v_po from public.finance_purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Pesanan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_po.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_po.voided_at is not null then
    raise exception 'Pesanan sudah dibatalkan' using errcode = '22023';
  end if;

  if v_po.closed_short then
    raise exception 'Sisa pesanan ini sudah ditutup' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_vendor_payments vp
    where vp.po_id = p_po_id and vp.voided_at is null
  ) then
    raise exception 'Pesanan sudah dibayar' using errcode = '22023';
  end if;

  if p_date is null then
    raise exception 'Tanggal terima wajib diisi' using errcode = '22023';
  end if;

  v_recv := round(coalesce(p_qty_received, 0), 2);
  v_rej := round(coalesce(p_qty_rejected, 0), 2);
  if v_recv < 0 or v_rej < 0 or (v_recv = 0 and v_rej = 0) then
    raise exception 'Jumlah diterima atau ditolak harus lebih dari 0' using errcode = '22023';
  end if;

  select coalesce(sum(qty_received), 0)
    into v_already
    from public.finance_goods_receipts
    where po_id = p_po_id and voided_at is null;

  v_remaining := v_po.qty_ordered - v_already;
  if v_remaining <= 0 then
    raise exception 'Pesanan ini sudah diterima lengkap' using errcode = '22023';
  end if;

  if v_recv > v_remaining then
    raise exception 'Jumlah diterima melebihi sisa pesanan' using errcode = '22023';
  end if;

  v_number := public.finance_next_proc_number(v_po.workspace_id, 'GRN', p_date);
  v_actor := coalesce(auth.uid(), v_po.user_id);

  insert into public.finance_goods_receipts (
    workspace_id, user_id, number, po_id, date, qty_received, qty_rejected, note
  ) values (
    v_po.workspace_id,
    v_actor,
    v_number,
    v_po.id,
    p_date,
    v_recv,
    v_rej,
    nullif(trim(coalesce(p_note, '')), '')
  )
  returning id into v_grn_id;

  if v_recv > 0 then
    select * into v_item
      from public.finance_items
      where id = v_po.item_id and workspace_id = v_po.workspace_id
      for update;
    if not found then
      raise exception 'Barang tidak ditemukan di buku ini' using errcode = 'P0002';
    end if;

    v_after := v_item.stock + v_recv;
    update public.finance_items
      set stock = v_after,
          updated_at = now()
      where id = v_item.id;

    insert into public.finance_stock_ledger (
      workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note
    ) values (
      v_po.workspace_id,
      v_item.id,
      p_date,
      v_recv,
      v_item.stock,
      v_after,
      'grn',
      v_number,
      'Penerimaan ' || v_po.number
    );
  end if;

  return v_grn_id;
end;
$$;

-- ------------------------------------------------------------
-- 7. RPC: Batalkan Penerimaan (GRN) -> kembalikan stok & catat buku stok (Aturan 6.5 & 6.11)
-- ------------------------------------------------------------
create or replace function public.finance_void_grn(p_grn_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grn public.finance_goods_receipts%rowtype;
  v_po public.finance_purchase_orders%rowtype;
  v_item public.finance_items%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
  v_after numeric(14, 2);
begin
  if v_clean = '' then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_grn from public.finance_goods_receipts where id = p_grn_id for update;
  if not found then
    raise exception 'Penerimaan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_grn.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_grn.voided_at is not null then
    return;
  end if;

  select * into v_po from public.finance_purchase_orders where id = v_grn.po_id for update;
  if v_po.closed_short then
    raise exception 'Penerimaan tidak dapat dibatalkan setelah sisa PO ditutup' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_vendor_payments vp
    where vp.po_id = v_po.id and vp.voided_at is null
  ) then
    raise exception 'Penerimaan tidak dapat dibatalkan setelah PO dibayar' using errcode = '22023';
  end if;

  update public.finance_goods_receipts
    set voided_at = now(),
        void_reason = v_clean,
        updated_at = now()
    where id = p_grn_id;

  if v_grn.qty_received > 0 then
    select * into v_item
      from public.finance_items
      where id = v_po.item_id and workspace_id = v_po.workspace_id
      for update;
    if found then
      v_after := greatest(0, v_item.stock - v_grn.qty_received);
      update public.finance_items
        set stock = v_after,
            updated_at = now()
        where id = v_item.id;

      insert into public.finance_stock_ledger (
        workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note
      ) values (
        v_po.workspace_id,
        v_item.id,
        current_date,
        v_after - v_item.stock,
        v_item.stock,
        v_after,
        'grn_void',
        v_grn.number,
        'Batal ' || v_grn.number || ': ' || v_clean
      );
    end if;
  end if;
end;
$$;

-- ------------------------------------------------------------
-- 8. RPC: Tutup Sisa PO (Aturan 6.6)
-- ------------------------------------------------------------
create or replace function public.finance_close_po_short(p_po_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.finance_purchase_orders%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
  v_received numeric(10, 2);
begin
  if v_clean = '' then
    raise exception 'Alasan tutup sisa wajib diisi' using errcode = '22023';
  end if;

  select * into v_po from public.finance_purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Pesanan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_po.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_po.voided_at is not null then
    raise exception 'Pesanan sudah dibatalkan' using errcode = '22023';
  end if;

  if v_po.closed_short then
    return;
  end if;

  select coalesce(sum(qty_received), 0)
    into v_received
    from public.finance_goods_receipts
    where po_id = p_po_id and voided_at is null;

  if v_received <= 0 then
    raise exception 'Belum ada barang yang diterima pada pesanan ini' using errcode = '22023';
  end if;

  if v_received >= v_po.qty_ordered then
    raise exception 'Pesanan sudah diterima lengkap' using errcode = '22023';
  end if;

  update public.finance_purchase_orders
    set closed_short = true,
        close_reason = v_clean,
        closed_at = now(),
        updated_at = now()
    where id = p_po_id;
end;
$$;

-- ------------------------------------------------------------
-- 9. RPC: Simpan Tagihan Vendor (Aturan 6.7)
-- ------------------------------------------------------------
create or replace function public.finance_save_vendor_invoice(
  p_po_id uuid,
  p_invoice_number text,
  p_date date,
  p_qty_billed numeric,
  p_unit_price numeric,
  p_shipping numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.finance_purchase_orders%rowtype;
  v_existing public.finance_vendor_invoices%rowtype;
  v_received numeric(10, 2);
  v_inv_no text := trim(coalesce(p_invoice_number, ''));
  v_qty numeric(10, 2);
  v_price numeric(14, 2);
  v_ship numeric(14, 2);
  v_total numeric(14, 2);
  v_inv_id uuid;
  v_actor uuid;
begin
  select * into v_po from public.finance_purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Pesanan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_po.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_po.voided_at is not null then
    raise exception 'Pesanan sudah dibatalkan' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_vendor_payments vp
    where vp.po_id = p_po_id and vp.voided_at is null
  ) then
    raise exception 'Tagihan terkunci karena PO sudah dibayar' using errcode = '22023';
  end if;

  select coalesce(sum(qty_received), 0)
    into v_received
    from public.finance_goods_receipts
    where po_id = p_po_id and voided_at is null;

  if v_received <= 0 then
    raise exception 'Catat penerimaan barang terlebih dahulu' using errcode = '22023';
  end if;

  if not v_po.closed_short and v_received < v_po.qty_ordered then
    raise exception 'Terima sisa pesanan atau tutup sisa PO sebelum mencatat tagihan' using errcode = '22023';
  end if;

  if v_inv_no = '' then
    raise exception 'Nomor tagihan vendor wajib diisi' using errcode = '22023';
  end if;

  if p_date is null then
    raise exception 'Tanggal tagihan wajib diisi' using errcode = '22023';
  end if;

  v_qty := round(coalesce(p_qty_billed, 0), 2);
  if v_qty <= 0 then
    raise exception 'Jumlah ditagih harus lebih dari 0' using errcode = '22023';
  end if;

  v_price := round(coalesce(p_unit_price, 0), 0);
  if v_price <= 0 then
    raise exception 'Harga satuan tagihan harus lebih dari 0' using errcode = '22023';
  end if;

  v_ship := round(coalesce(p_shipping, 0), 0);
  if v_ship < 0 then
    raise exception 'Ongkir tagihan tidak boleh negatif' using errcode = '22023';
  end if;

  v_total := round(v_qty * v_price, 0) + v_ship;
  if v_total <= 0 then
    raise exception 'Total tagihan harus lebih dari 0' using errcode = '22023';
  end if;

  select * into v_existing
    from public.finance_vendor_invoices
    where po_id = p_po_id and voided_at is null
    for update;

  if found then
    update public.finance_vendor_invoices
      set invoice_number = v_inv_no,
          date = p_date,
          qty_billed = v_qty,
          unit_price = v_price,
          shipping = v_ship,
          total_amount = v_total,
          resolution = 'none',
          resolution_reason = null,
          resolved_at = null,
          updated_at = now()
      where id = v_existing.id
      returning id into v_inv_id;
    return v_inv_id;
  end if;

  v_actor := coalesce(auth.uid(), v_po.user_id);

  insert into public.finance_vendor_invoices (
    workspace_id, user_id, po_id, invoice_number, date,
    qty_billed, unit_price, shipping, total_amount
  ) values (
    v_po.workspace_id,
    v_actor,
    v_po.id,
    v_inv_no,
    p_date,
    v_qty,
    v_price,
    v_ship,
    v_total
  )
  returning id into v_inv_id;

  return v_inv_id;
end;
$$;

-- ------------------------------------------------------------
-- 10. RPC: Resolusi Selisih Tagihan Vendor (Minta Revisi / Setujui Selisih)
-- ------------------------------------------------------------
create or replace function public.finance_resolve_vendor_invoice(
  p_invoice_id uuid,
  p_resolution text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.finance_vendor_invoices%rowtype;
  v_po public.finance_purchase_orders%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
begin
  if p_resolution not in ('revision_requested', 'approved_variance') then
    raise exception 'Keputusan selisih tagihan tidak valid' using errcode = '22023';
  end if;

  if v_clean = '' then
    raise exception 'Alasan keputusan selisih wajib diisi' using errcode = '22023';
  end if;

  select * into v_inv from public.finance_vendor_invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Tagihan vendor tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_inv.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_inv.voided_at is not null then
    raise exception 'Tagihan sudah dibatalkan' using errcode = '22023';
  end if;

  select * into v_po from public.finance_purchase_orders where id = v_inv.po_id for update;
  if v_po.voided_at is not null then
    raise exception 'Pesanan sudah dibatalkan' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.finance_vendor_payments vp
    where vp.po_id = v_po.id and vp.voided_at is null
  ) then
    raise exception 'Tagihan sudah dibayar' using errcode = '22023';
  end if;

  update public.finance_vendor_invoices
    set resolution = p_resolution,
        resolution_reason = v_clean,
        resolved_at = now(),
        updated_at = now()
    where id = p_invoice_id;
end;
$$;

-- ------------------------------------------------------------
-- 11. RPC: Bayar Tagihan Vendor -> tepat 1 pengeluaran di buku Bisnis (Idempoten, Aturan 6.8)
-- ------------------------------------------------------------
create or replace function public.finance_pay_vendor_invoice(
  p_po_id uuid,
  p_date date,
  p_payment_method text default 'transfer',
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_po public.finance_purchase_orders%rowtype;
  v_inv public.finance_vendor_invoices%rowtype;
  v_existing_pay public.finance_vendor_payments%rowtype;
  v_tx_active boolean;
  v_received numeric(10, 2);
  v_expected numeric(14, 2);
  v_diff numeric(14, 2);
  v_match_ok boolean;
  v_method text := coalesce(nullif(trim(coalesce(p_payment_method, '')), ''), 'transfer');
  v_cat_id uuid;
  v_number text;
  v_tx_id uuid;
  v_pay_id uuid;
  v_actor uuid;
  v_qty_lbl text;
  v_extra_note text := nullif(trim(coalesce(p_note, '')), '');
  v_tx_note text;
begin
  select * into v_po from public.finance_purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Pesanan tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_po.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_po.voided_at is not null then
    raise exception 'Pesanan sudah dibatalkan' using errcode = '22023';
  end if;

  -- Idempoten: klik dua kali tidak menghasilkan pembayaran/transaksi kedua
  select * into v_existing_pay
    from public.finance_vendor_payments
    where po_id = p_po_id and voided_at is null
    limit 1;
  if found then
    if v_existing_pay.transaction_id is null then
      return v_existing_pay.id;
    end if;
    select exists (
      select 1 from public.finance_transactions t
      where t.id = v_existing_pay.transaction_id and t.voided_at is null
    ) into v_tx_active;
    if v_tx_active then
      return v_existing_pay.id;
    end if;
  end if;

  if p_date is null then
    raise exception 'Tanggal pembayaran wajib diisi' using errcode = '22023';
  end if;

  if v_method not in ('cash', 'qris', 'transfer', 'other') then
    raise exception 'Metode pembayaran tidak valid' using errcode = '22023';
  end if;

  select coalesce(sum(qty_received), 0)
    into v_received
    from public.finance_goods_receipts
    where po_id = p_po_id and voided_at is null;

  if v_received <= 0 or (not v_po.closed_short and v_received < v_po.qty_ordered) then
    raise exception 'Penerimaan barang belum selesai' using errcode = '22023';
  end if;

  select * into v_inv
    from public.finance_vendor_invoices
    where po_id = p_po_id and voided_at is null
    for update;
  if not found then
    raise exception 'Tagihan vendor belum dicatat' using errcode = '22023';
  end if;

  v_expected := round(v_received * v_po.unit_price, 0) + round(coalesce(v_po.shipping, 0), 0);
  v_diff := v_inv.total_amount - v_expected;
  v_match_ok := (v_inv.resolution <> 'revision_requested')
    and ((v_inv.qty_billed = v_received and v_diff = 0) or v_inv.resolution = 'approved_variance');

  if not v_match_ok then
    raise exception 'Tagihan belum cocok atau masih menunggu revisi' using errcode = '22023';
  end if;

  select c.id
    into v_cat_id
    from public.finance_items it
    join public.finance_categories c on c.id = it.expense_category_id
    where it.id = v_po.item_id
      and c.workspace_id = v_po.workspace_id
      and c.type = 'expense'
      and c.archived_at is null
    limit 1;

  if v_cat_id is null then
    select id
      into v_cat_id
      from public.finance_categories
      where workspace_id = v_po.workspace_id
        and type = 'expense'
        and archived_at is null
      order by created_at asc
      limit 1;
  end if;

  v_number := public.finance_next_proc_number(v_po.workspace_id, 'PAY', p_date);
  v_actor := coalesce(auth.uid(), v_po.user_id);
  v_qty_lbl := trim(to_char(v_inv.qty_billed, 'FM999999990.##'));
  v_tx_note := 'Pembayaran ' || v_po.number || ' (' || v_qty_lbl || ' ' || v_po.unit || ' ' || v_po.item_name || ')';
  if v_extra_note is not null then
    v_tx_note := v_tx_note || ' · ' || v_extra_note;
  end if;

  insert into public.finance_transactions (
    user_id, workspace_id, category_id, type, amount, note, date, counterparty, payment_method
  ) values (
    v_actor,
    v_po.workspace_id,
    v_cat_id,
    'expense',
    v_inv.total_amount,
    v_tx_note,
    p_date,
    v_po.vendor_name,
    v_method
  )
  returning id into v_tx_id;

  insert into public.finance_vendor_payments (
    workspace_id, user_id, number, po_id, vendor_invoice_id, transaction_id,
    date, amount, payment_method, note
  ) values (
    v_po.workspace_id,
    v_actor,
    v_number,
    v_po.id,
    v_inv.id,
    v_tx_id,
    p_date,
    v_inv.total_amount,
    v_method,
    v_extra_note
  )
  returning id into v_pay_id;

  return v_pay_id;
end;
$$;

-- ------------------------------------------------------------
-- 12. RPC: Batalkan Pembayaran PO & Pembatalan Berantai dari Transaksi (Aturan 6.10)
-- ------------------------------------------------------------
create or replace function public.finance_void_vendor_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.finance_vendor_payments%rowtype;
  v_clean text := trim(coalesce(p_reason, ''));
begin
  if v_clean = '' then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_pay from public.finance_vendor_payments where id = p_payment_id for update;
  if not found then
    raise exception 'Pembayaran tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_pay.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_pay.voided_at is not null then
    return;
  end if;

  update public.finance_vendor_payments
    set voided_at = now(),
        void_reason = v_clean,
        updated_at = now()
    where id = p_payment_id;

  if v_pay.transaction_id is not null then
    update public.finance_transactions
      set voided_at = now(),
          void_reason = 'Pembayaran ' || v_pay.number || ' dibatalkan: ' || v_clean
      where id = v_pay.transaction_id
        and voided_at is null;
  end if;
end;
$$;

-- Perbarui finance_void_transaction: pertahankan reset nota + batalkan pembayaran PO tertaut
create or replace function public.finance_void_transaction(p_tx_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.finance_transactions%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_tx from public.finance_transactions where id = p_tx_id for update;
  if not found then
    raise exception 'Transaksi tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_tx.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_tx.voided_at is not null then
    return;
  end if;

  update public.finance_transactions
    set voided_at = now(),
        void_reason = v_reason
    where id = v_tx.id;

  update public.finance_receipts
    set status = 'unpaid',
        paid_at = null,
        transaction_id = null,
        updated_at = now()
    where transaction_id = v_tx.id
      and voided_at is null;

  update public.finance_vendor_payments
    set voided_at = now(),
        void_reason = 'Transaksi dibatalkan: ' || v_reason,
        updated_at = now()
    where transaction_id = v_tx.id
      and voided_at is null;
end;
$$;

grant execute on function public.finance_next_proc_number(uuid, text, date) to authenticated;
grant execute on function public.finance_void_po(uuid, text) to authenticated;
grant execute on function public.finance_create_grn(uuid, date, numeric, numeric, text) to authenticated;
grant execute on function public.finance_void_grn(uuid, text) to authenticated;
grant execute on function public.finance_close_po_short(uuid, text) to authenticated;
grant execute on function public.finance_save_vendor_invoice(uuid, text, date, numeric, numeric, numeric) to authenticated;
grant execute on function public.finance_resolve_vendor_invoice(uuid, text, text) to authenticated;
grant execute on function public.finance_pay_vendor_invoice(uuid, date, text, text) to authenticated;
grant execute on function public.finance_void_vendor_payment(uuid, text) to authenticated;
grant execute on function public.finance_void_transaction(uuid, text) to authenticated;

commit;
