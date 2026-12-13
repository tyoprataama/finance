-- ============================================================
-- Keuanganku · Migrasi 03: batal (void), arsip (archive), & RPC atomik nota
-- Jalankan di Supabase Dashboard > SQL Editor: jalankan setelah 01; 02 menyusul saat rilis.
--
-- Aturan migrasi ini: HANYA menambah dan mengubah.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Kolom tambahan untuk PKP usaha, arsip kategori, dan pembatalan
-- ------------------------------------------------------------
alter table public.finance_workspaces
  add column if not exists is_pkp boolean not null default false;

alter table public.finance_categories
  add column if not exists archived_at timestamptz;

alter table public.finance_transactions
  add column if not exists voided_at timestamptz,
  add column if not exists void_reason text;

alter table public.finance_receipts
  add column if not exists void_reason text;

-- Indeks parsial agar query baris aktif cepat tanpa membaca data arsip/batal
create index if not exists finance_transactions_ws_active_idx
  on public.finance_transactions (workspace_id, date desc)
  where voided_at is null;

create index if not exists finance_categories_ws_active_idx
  on public.finance_categories (workspace_id)
  where archived_at is null;

-- ------------------------------------------------------------
-- 2. RPC: Buat nota/invoice + item + transaksi pemasukan otomatis bila lunas
-- ------------------------------------------------------------
create or replace function public.finance_create_receipt(
  p_workspace_id uuid,
  p_doc_type text,
  p_date date,
  p_customer_name text,
  p_payment_method text,
  p_status text,
  p_discount numeric default 0,
  p_tax_rate numeric default 0,
  p_due_date date default null,
  p_customer_address text default null,
  p_customer_tax_id text default null,
  p_note text default null,
  p_items jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_number text;
  v_receipt_id uuid;
  v_tax_rate numeric(5, 2);
  v_discount numeric(14, 2);
  v_subtotal numeric(14, 2);
  v_dpp numeric(14, 2);
  v_total numeric(14, 2);
  v_cat_id uuid;
  v_tx_id uuid;
  v_actor uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Nota hanya bisa dibuat di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  if p_doc_type not in ('receipt', 'invoice') then
    raise exception 'Jenis dokumen tidak valid' using errcode = '22023';
  end if;

  if p_status not in ('paid', 'unpaid') then
    raise exception 'Status nota tidak valid' using errcode = '22023';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Minimal harus ada 1 item pada nota' using errcode = '22023';
  end if;

  if coalesce(p_discount, 0) < 0 then
    raise exception 'Diskon tidak boleh negatif' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) as t(item)
    where coalesce(nullif(trim(item->>'name'), ''), '') = ''
  ) then
    raise exception 'Nama setiap item wajib diisi' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) as t(item)
    where coalesce((item->>'qty')::numeric, 0) <= 0
  ) then
    raise exception 'Qty setiap item harus lebih dari 0' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) as t(item)
    where coalesce((item->>'unit_price')::numeric, 0) <= 0
  ) then
    raise exception 'Harga setiap item harus lebih dari 0' using errcode = '22023';
  end if;

  v_discount := round(coalesce(p_discount, 0), 2);
  v_tax_rate := case
    when p_doc_type = 'invoice' and v_ws.is_pkp then greatest(0, least(100, coalesce(p_tax_rate, 0)))
    else 0
  end;

  select coalesce(sum(round((item->>'qty')::numeric * (item->>'unit_price')::numeric, 0)), 0)
    into v_subtotal
    from jsonb_array_elements(p_items) as t(item);

  if v_discount > v_subtotal then
    raise exception 'Diskon tidak boleh melebihi subtotal' using errcode = '22023';
  end if;

  v_dpp := v_subtotal - v_discount;
  v_total := v_dpp + round(v_dpp * v_tax_rate / 100.0, 0);

  if v_total <= 0 then
    raise exception 'Total nota harus lebih dari 0' using errcode = '22023';
  end if;

  v_number := public.finance_next_receipt_number(p_workspace_id, coalesce(p_date, current_date), p_doc_type);
  v_actor := coalesce(auth.uid(), v_ws.owner_id);

  insert into public.finance_receipts (
    workspace_id, user_id, doc_type, number, date, customer_name,
    payment_method, status, discount, tax_rate, due_date,
    customer_address, customer_tax_id, note, paid_at
  ) values (
    p_workspace_id,
    v_actor,
    p_doc_type,
    v_number,
    coalesce(p_date, current_date),
    nullif(trim(coalesce(p_customer_name, '')), ''),
    coalesce(p_payment_method, 'cash'),
    p_status,
    v_discount,
    v_tax_rate,
    case when p_doc_type = 'invoice' then coalesce(p_due_date, coalesce(p_date, current_date) + 14) else null end,
    case when p_doc_type = 'invoice' then nullif(trim(coalesce(p_customer_address, '')), '') else null end,
    case when p_doc_type = 'invoice' then nullif(trim(coalesce(p_customer_tax_id, '')), '') else null end,
    nullif(trim(coalesce(p_note, '')), ''),
    case when p_status = 'paid' then now() else null end
  )
  returning id into v_receipt_id;

  insert into public.finance_receipt_items (receipt_id, position, name, unit, qty, unit_price)
  select
    v_receipt_id,
    (ord - 1)::smallint,
    trim(item->>'name'),
    nullif(trim(coalesce(item->>'unit', '')), ''),
    (item->>'qty')::numeric,
    round((item->>'unit_price')::numeric, 2)
  from jsonb_array_elements(p_items) with ordinality as t(item, ord);

  if p_status = 'paid' then

    select id
      into v_cat_id
      from public.finance_categories
      where workspace_id = p_workspace_id
        and type = 'income'
        and archived_at is null
      order by (name = 'Penjualan') desc, created_at asc
      limit 1;

    insert into public.finance_transactions (
      user_id, workspace_id, category_id, type, amount, note, date, counterparty, payment_method
    ) values (
      v_actor,
      p_workspace_id,
      v_cat_id,
      'income',
      v_total,
      (case when p_doc_type = 'invoice' then 'Pelunasan ' else 'Struk ' end) || v_number ||
        coalesce(' (' || nullif(trim(coalesce(p_customer_name, '')), '') || ')', ''),
      coalesce(p_date, current_date),
      nullif(trim(coalesce(p_customer_name, '')), ''),
      coalesce(p_payment_method, 'cash')
    )
    returning id into v_tx_id;

    update public.finance_receipts
      set transaction_id = v_tx_id
      where id = v_receipt_id;
  end if;

  return v_receipt_id;
end;
$$;

-- ------------------------------------------------------------
-- 3. RPC: Tandai nota belum lunas menjadi lunas (idempoten, tepat 1 tx)
-- ------------------------------------------------------------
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

  -- Idempoten: bila sudah lunas & transaksi pasangannya masih aktif, jangan buat ganda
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
        transaction_id = v_tx_id,
        updated_at = now()
    where id = v_r.id;

  return v_tx_id;
end;
$$;

-- ------------------------------------------------------------
-- 4. RPC: Batalkan nota -> ikut membatalkan transaksi pasangannya
-- ------------------------------------------------------------
create or replace function public.finance_void_receipt(p_receipt_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.finance_receipts%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then
    raise exception 'Alasan pembatalan wajib diisi' using errcode = '22023';
  end if;

  select * into v_r from public.finance_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Nota tidak ditemukan' using errcode = 'P0002';
  end if;

  if not public.finance_is_member(v_r.workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  if v_r.voided_at is not null then
    return;
  end if;

  update public.finance_receipts
    set voided_at = now(),
        void_reason = v_reason,
        updated_at = now()
    where id = v_r.id;

  if v_r.transaction_id is not null then
    update public.finance_transactions
      set voided_at = now(),
          void_reason = 'Nota ' || v_r.number || ' dibatalkan: ' || v_reason
      where id = v_r.transaction_id
        and voided_at is null;
  end if;
end;
$$;

-- ------------------------------------------------------------
-- 5. RPC: Batalkan transaksi -> bila dari nota lunas, nota kembali belum lunas
-- ------------------------------------------------------------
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
end;
$$;

grant execute on function public.finance_create_receipt(uuid, text, date, text, text, text, numeric, numeric, date, text, text, text, jsonb) to authenticated;
grant execute on function public.finance_mark_receipt_paid(uuid) to authenticated;
grant execute on function public.finance_void_receipt(uuid, text) to authenticated;
grant execute on function public.finance_void_transaction(uuid, text) to authenticated;

commit;
