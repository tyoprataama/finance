-- ============================================================
-- Keuanganku · Migrasi 10: Vendor Luar Negeri, Tahap 1 (Mata Uang & Kurs)
-- Fitur: negara & mata uang vendor; harga asli + kurs di daftar harga,
--        penawaran, PO, dan tagihan; kurs saat bayar.
-- Jalankan di Supabase Dashboard > SQL Editor setelah 01..09.
--
-- Aturan migrasi ini: HANYA menambah kolom dan memperbarui fungsi.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
--   DROP FUNCTION di bagian 3 hanya membuang versi lama fungsi, bukan data.
-- Kolom harga lama tetap berisi rupiah; nilai asli ada di kolom *_fx.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

do $$ begin
  if to_regclass('public.finance_vendors') is null
     or to_regclass('public.finance_vendor_invoices') is null then
    raise exception 'Jalankan Migrasi 04 sampai 09 terlebih dahulu, lalu ulangi Migrasi 10';
  end if;
end $$;

-- ------------------------------------------------------------
-- 1. Kolom baru
-- ------------------------------------------------------------
alter table public.finance_vendors
  add column if not exists country text not null default 'Indonesia',
  add column if not exists currency text not null default 'IDR'
    check (currency in ('IDR', 'USD', 'CNY', 'SGD', 'EUR', 'JPY', 'MYR'));

alter table public.finance_vendor_prices
  add column if not exists currency text not null default 'IDR'
    check (currency in ('IDR', 'USD', 'CNY', 'SGD', 'EUR', 'JPY', 'MYR')),
  add column if not exists fx_rate numeric(14, 4) check (fx_rate > 0),
  add column if not exists unit_price_fx numeric(14, 2) check (unit_price_fx > 0),
  add column if not exists shipping_fx numeric(14, 2) check (shipping_fx >= 0);

alter table public.finance_quotes
  add column if not exists currency text not null default 'IDR'
    check (currency in ('IDR', 'USD', 'CNY', 'SGD', 'EUR', 'JPY', 'MYR')),
  add column if not exists fx_rate numeric(14, 4) check (fx_rate > 0),
  add column if not exists unit_price_fx numeric(14, 2) check (unit_price_fx > 0),
  add column if not exists shipping_fx numeric(14, 2) check (shipping_fx >= 0);

alter table public.finance_purchase_orders
  add column if not exists currency text not null default 'IDR'
    check (currency in ('IDR', 'USD', 'CNY', 'SGD', 'EUR', 'JPY', 'MYR')),
  add column if not exists fx_rate numeric(14, 4) check (fx_rate > 0),
  add column if not exists unit_price_fx numeric(14, 2) check (unit_price_fx > 0),
  add column if not exists shipping_fx numeric(14, 2) check (shipping_fx >= 0),
  add column if not exists total_fx numeric(14, 2) check (total_fx > 0);

-- Mata uang dan kurs tagihan mengikuti PO
alter table public.finance_vendor_invoices
  add column if not exists unit_price_fx numeric(14, 2) check (unit_price_fx > 0),
  add column if not exists shipping_fx numeric(14, 2) check (shipping_fx >= 0),
  add column if not exists total_fx numeric(14, 2) check (total_fx > 0);

alter table public.finance_vendor_payments
  add column if not exists fx_rate numeric(14, 4) check (fx_rate > 0);

-- ------------------------------------------------------------
-- 2. Satu rumus total (sama dengan calcOrderTotal di src/utils/procurement.ts)
-- ------------------------------------------------------------
create or replace function public.finance_currency_decimals(p_currency text)
returns integer
language sql
immutable
set search_path = public
as $$
  select case when p_currency in ('IDR', 'JPY') then 0 else 2 end;
$$;

-- Total dalam mata uang asli; null bila tidak ada harga asli (rupiah)
create or replace function public.finance_calc_total_fx(
  p_qty numeric,
  p_unit_price_fx numeric,
  p_shipping_fx numeric,
  p_currency text
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select round(p_qty * p_unit_price_fx, public.finance_currency_decimals(p_currency))
    + coalesce(p_shipping_fx, 0);
$$;

-- Total rupiah: mata uang asing dikali kurs dan dibulatkan sekali di akhir
create or replace function public.finance_calc_total_idr(
  p_qty numeric,
  p_unit_price numeric,
  p_shipping numeric,
  p_currency text,
  p_fx_rate numeric,
  p_unit_price_fx numeric,
  p_shipping_fx numeric
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_currency = 'IDR' then
      round(p_qty * p_unit_price, 0) + round(coalesce(p_shipping, 0), 0)
    else
      round(public.finance_calc_total_fx(p_qty, p_unit_price_fx, p_shipping_fx, p_currency) * p_fx_rate, 0)
  end;
$$;

-- Angka gaya Indonesia untuk catatan transaksi, mis. 1.250,50
create or replace function public.finance_format_id(p_value numeric, p_decimals integer)
returns text
language sql
immutable
set search_path = public
as $$
  select translate(
    to_char(p_value, 'FM999,999,999,999,990' || case when p_decimals > 0 then '.' || repeat('0', p_decimals) else '' end),
    ',.', '.,'
  );
$$;

-- ------------------------------------------------------------
-- 3. Fungsi yang mendapat isian kurs: buang versi lama agar tidak kembar
-- ------------------------------------------------------------
drop function if exists public.finance_upsert_vendor_price(uuid, uuid, uuid, numeric, numeric, integer, date);
drop function if exists public.finance_pay_vendor_invoice(uuid, date, text, text);

create or replace function public.finance_upsert_vendor_price(
  p_workspace_id uuid,
  p_vendor_id uuid,
  p_item_id uuid,
  p_unit_price numeric,
  p_shipping numeric default 0,
  p_lead_days integer default 2,
  p_effective_date date default current_date,
  p_fx_rate numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_existing public.finance_vendor_prices%rowtype;
  v_cur text;
  v_dec integer;
  v_rate numeric(14, 4);
  v_price_fx numeric(14, 2);
  v_ship_fx numeric(14, 2);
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

  select v.currency into v_cur
    from public.finance_vendors v
    where v.id = p_vendor_id and v.workspace_id = p_workspace_id;
  if not found then
    raise exception 'Vendor tidak ditemukan di buku ini' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.finance_items it
    where it.id = p_item_id and it.workspace_id = p_workspace_id
  ) then
    raise exception 'Barang tidak ditemukan di buku ini' using errcode = '22023';
  end if;

  -- p_unit_price dan p_shipping dalam mata uang vendor
  v_dec := public.finance_currency_decimals(v_cur);
  v_price := round(coalesce(p_unit_price, 0), v_dec);
  v_ship := round(coalesce(p_shipping, 0), v_dec);

  if v_price <= 0 then
    raise exception 'Harga satuan harus lebih dari 0' using errcode = '22023';
  end if;

  if v_ship < 0 then
    raise exception 'Ongkir tidak boleh negatif' using errcode = '22023';
  end if;

  if v_cur <> 'IDR' then
    v_rate := round(p_fx_rate, 4);
    if v_rate is null or v_rate <= 0 then
      raise exception 'Kurs % ke rupiah wajib diisi', v_cur using errcode = '22023';
    end if;
    v_price_fx := v_price;
    v_ship_fx := v_ship;
    v_price := round(v_price_fx * v_rate, 0);
    v_ship := round(v_ship_fx * v_rate, 0);
    if v_price <= 0 then
      raise exception 'Harga satuan terlalu kecil untuk dicatat dalam rupiah' using errcode = '22023';
    end if;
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
        'effective_date', v_existing.effective_date,
        'currency', v_existing.currency,
        'fx_rate', v_existing.fx_rate,
        'unit_price_fx', v_existing.unit_price_fx,
        'shipping_fx', v_existing.shipping_fx
      )
    );
    update public.finance_vendor_prices
      set unit_price = v_price,
          shipping = v_ship,
          currency = v_cur,
          fx_rate = v_rate,
          unit_price_fx = v_price_fx,
          shipping_fx = v_ship_fx,
          lead_days = v_days,
          effective_date = p_effective_date,
          history = v_hist,
          updated_at = now()
      where id = v_existing.id
      returning id into v_id;
    return v_id;
  end if;

  insert into public.finance_vendor_prices (
    workspace_id, vendor_id, item_id, unit_price, shipping, lead_days, effective_date, history,
    currency, fx_rate, unit_price_fx, shipping_fx
  ) values (
    p_workspace_id, p_vendor_id, p_item_id, v_price, v_ship, v_days, p_effective_date, '[]'::jsonb,
    v_cur, v_rate, v_price_fx, v_ship_fx
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.finance_pay_vendor_invoice(
  p_po_id uuid,
  p_date date,
  p_payment_method text default 'transfer',
  p_note text default null,
  p_fx_rate numeric default null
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
  v_rate numeric(14, 4);
  v_amount numeric(14, 2);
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

  -- 3-way match dalam mata uang PO
  if v_po.currency = 'IDR' then
    v_expected := public.finance_calc_total_idr(
      v_received, v_po.unit_price, v_po.shipping, v_po.currency, null, null, null
    );
    v_diff := v_inv.total_amount - v_expected;
  else
    v_expected := public.finance_calc_total_fx(v_received, v_po.unit_price_fx, v_po.shipping_fx, v_po.currency);
    v_diff := v_inv.total_fx - v_expected;
  end if;
  v_match_ok := (v_inv.resolution <> 'revision_requested')
    and ((v_inv.qty_billed = v_received and v_diff = 0) or v_inv.resolution = 'approved_variance');

  if not v_match_ok then
    raise exception 'Tagihan belum cocok atau masih menunggu revisi' using errcode = '22023';
  end if;

  -- PO asing wajib kurs saat bayar; kurs PO tidak pernah dipakai diam-diam
  if v_po.currency = 'IDR' then
    v_amount := v_inv.total_amount;
  else
    v_rate := round(p_fx_rate, 4);
    if v_rate is null or v_rate <= 0 then
      raise exception 'Kurs % saat bayar wajib diisi', v_po.currency using errcode = '22023';
    end if;
    v_amount := round(v_inv.total_fx * v_rate, 0);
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
  if v_rate is not null then
    v_tx_note := v_tx_note || ' · ' || v_po.currency || ' '
      || public.finance_format_id(v_inv.total_fx, public.finance_currency_decimals(v_po.currency))
      || ' x kurs ' || trim(trailing ',' from trim(trailing '0' from public.finance_format_id(v_rate, 4)));
  end if;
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
    v_amount,
    v_tx_note,
    p_date,
    v_po.vendor_name,
    v_method
  )
  returning id into v_tx_id;

  insert into public.finance_vendor_payments (
    workspace_id, user_id, number, po_id, vendor_invoice_id, transaction_id,
    date, amount, payment_method, note, fx_rate
  ) values (
    v_po.workspace_id,
    v_actor,
    v_number,
    v_po.id,
    v_inv.id,
    v_tx_id,
    p_date,
    v_amount,
    v_method,
    v_extra_note,
    v_rate
  )
  returning id into v_pay_id;

  return v_pay_id;
end;
$$;

-- ------------------------------------------------------------
-- 4. Fungsi yang isiannya tetap (ganti isi saja)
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
  v_rate numeric(14, 4);
  v_price_fx numeric(14, 2);
  v_ship_fx numeric(14, 2);
  v_chosen_cur text;
  v_chosen_rate numeric(14, 4);
  v_chosen_price_fx numeric(14, 2);
  v_chosen_ship_fx numeric(14, 2);
  v_prev_cur text;
  v_prev_rate numeric(14, 4);
  v_prev_price_fx numeric(14, 2);
  v_prev_ship_fx numeric(14, 2);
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

    if coalesce(v_elem->>'currency', 'IDR') <> v_vendor.currency then
      raise exception 'Mata uang % sudah berubah. Buka ulang penawaran', v_vendor.name using errcode = '22023';
    end if;

    if v_vendor.currency = 'IDR' then
      v_rate := null;
      v_price_fx := null;
      v_ship_fx := null;
      v_price := round(coalesce((v_elem->>'unit_price')::numeric, 0), 0);
      v_ship := round(coalesce((v_elem->>'shipping')::numeric, 0), 0);
    else
      v_rate := round((v_elem->>'fx_rate')::numeric, 4);
      if v_rate is null or v_rate <= 0 then
        raise exception 'Kurs % ke rupiah wajib diisi untuk %', v_vendor.currency, v_vendor.name using errcode = '22023';
      end if;
      v_price_fx := round(coalesce((v_elem->>'unit_price_fx')::numeric, 0), public.finance_currency_decimals(v_vendor.currency));
      v_ship_fx := round(coalesce((v_elem->>'shipping_fx')::numeric, 0), public.finance_currency_decimals(v_vendor.currency));
      v_price := round(v_price_fx * v_rate, 0);
      v_ship := round(v_ship_fx * v_rate, 0);
    end if;

    if v_price <= 0 then
      raise exception 'Harga satuan penawaran harus lebih dari 0' using errcode = '22023';
    end if;

    if v_ship < 0 then
      raise exception 'Ongkir penawaran tidak boleh negatif' using errcode = '22023';
    end if;

    v_days := greatest(1, coalesce((v_elem->>'lead_days')::integer, 2));
    v_chosen := coalesce((v_elem->>'is_chosen')::boolean, false);
    v_row_total := public.finance_calc_total_idr(
      v_pr.qty, v_price, v_ship, v_vendor.currency, v_rate, v_price_fx, v_ship_fx
    );

    if v_min_total is null or v_row_total < v_min_total then
      v_min_total := v_row_total;
    end if;

    if v_chosen then
      v_chosen_count := v_chosen_count + 1;
      v_chosen_total := v_row_total;
      v_chosen_vendor_id := v_vendor.id;
      v_chosen_price := v_price;
      v_chosen_ship := v_ship;
      v_chosen_cur := v_vendor.currency;
      v_chosen_rate := v_rate;
      v_chosen_price_fx := v_price_fx;
      v_chosen_ship_fx := v_ship_fx;
    end if;
  end loop;

  if v_chosen_count <> 1 then
    raise exception 'Pilih tepat satu vendor pemenang' using errcode = '22023';
  end if;

  if v_chosen_total > v_min_total
     and nullif(trim(coalesce(p_reason_non_cheapest, '')), '') is null then
    raise exception 'Alasan wajib diisi bila tidak memilih total termurah' using errcode = '22023';
  end if;

  select vendor_id, unit_price, shipping, currency, fx_rate, unit_price_fx, shipping_fx
    into v_prev_vendor_id, v_prev_price, v_prev_ship,
         v_prev_cur, v_prev_rate, v_prev_price_fx, v_prev_ship_fx
    from public.finance_quotes
    where pr_id = p_pr_id and is_active = true and is_chosen = true
    limit 1;
  v_has_prev_chosen := found;

  v_chosen_changed := (not v_has_prev_chosen)
    or (v_prev_vendor_id <> v_chosen_vendor_id)
    or (v_prev_price <> v_chosen_price)
    or (coalesce(v_prev_ship, 0) <> v_chosen_ship)
    or (v_prev_cur <> v_chosen_cur)
    or (v_prev_rate is distinct from v_chosen_rate)
    or (v_prev_price_fx is distinct from v_chosen_price_fx)
    or (v_prev_ship_fx is distinct from v_chosen_ship_fx);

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
    if v_vendor.currency = 'IDR' then
      v_rate := null;
      v_price_fx := null;
      v_ship_fx := null;
      v_price := round(coalesce((v_elem->>'unit_price')::numeric, 0), 0);
      v_ship := round(coalesce((v_elem->>'shipping')::numeric, 0), 0);
    else
      v_rate := round((v_elem->>'fx_rate')::numeric, 4);
      v_price_fx := round(coalesce((v_elem->>'unit_price_fx')::numeric, 0), public.finance_currency_decimals(v_vendor.currency));
      v_ship_fx := round(coalesce((v_elem->>'shipping_fx')::numeric, 0), public.finance_currency_decimals(v_vendor.currency));
      v_price := round(v_price_fx * v_rate, 0);
      v_ship := round(v_ship_fx * v_rate, 0);
    end if;
    v_days := greatest(1, coalesce((v_elem->>'lead_days')::integer, 2));
    v_chosen := coalesce((v_elem->>'is_chosen')::boolean, false);
    v_src_date := nullif(coalesce(v_elem->>'source_date', ''), '')::date;

    insert into public.finance_quotes (
      workspace_id, pr_id, vendor_id, vendor_name, unit_price, shipping, lead_days,
      payment_term, source_date, is_modified, is_chosen, is_active,
      currency, fx_rate, unit_price_fx, shipping_fx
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
      true,
      v_vendor.currency,
      v_rate,
      v_price_fx,
      v_ship_fx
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
          currency = excluded.currency,
          fx_rate = excluded.fx_rate,
          unit_price_fx = excluded.unit_price_fx,
          shipping_fx = excluded.shipping_fx,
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

  if v_q.currency <> 'IDR' and coalesce(v_q.fx_rate, 0) <= 0 then
    raise exception 'Kurs % ke rupiah belum diisi di penawaran', v_q.currency using errcode = '22023';
  end if;

  -- Mata uang dan kurs dikunci dari penawaran yang disetujui
  v_total := public.finance_calc_total_idr(
    v_pr.qty, v_q.unit_price, v_q.shipping, v_q.currency, v_q.fx_rate, v_q.unit_price_fx, v_q.shipping_fx
  );
  if v_total <= 0 then
    raise exception 'Total PO harus lebih dari 0' using errcode = '22023';
  end if;

  v_number := public.finance_next_proc_number(v_pr.workspace_id, 'PO', p_date);
  v_actor := coalesce(auth.uid(), v_pr.user_id);

  insert into public.finance_purchase_orders (
    workspace_id, user_id, number, pr_id, quote_id, vendor_id, vendor_name,
    item_id, item_name, unit, qty_ordered, unit_price, shipping, total_amount,
    payment_term, date, eta_date, ship_to, receive_terms,
    currency, fx_rate, unit_price_fx, shipping_fx, total_fx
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
    nullif(trim(coalesce(p_receive_terms, '')), ''),
    v_q.currency,
    v_q.fx_rate,
    v_q.unit_price_fx,
    v_q.shipping_fx,
    public.finance_calc_total_fx(v_pr.qty, v_q.unit_price_fx, v_q.shipping_fx, v_q.currency)
  )
  returning id into v_po_id;

  return v_po_id;
end;
$$;

-- Disalin dari Migrasi 08 (termasuk penolakan nomor tagihan ganda)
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
  v_has_existing boolean := false;
  v_received numeric(10, 2);
  v_inv_no text := trim(coalesce(p_invoice_number, ''));
  v_qty numeric(10, 2);
  v_price numeric(14, 2);
  v_ship numeric(14, 2);
  v_total numeric(14, 2);
  v_dec integer;
  v_price_fx numeric(14, 2);
  v_ship_fx numeric(14, 2);
  v_total_fx numeric(14, 2);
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

  -- p_unit_price dan p_shipping dalam mata uang PO
  v_dec := public.finance_currency_decimals(v_po.currency);
  v_price := round(coalesce(p_unit_price, 0), v_dec);
  if v_price <= 0 then
    raise exception 'Harga satuan tagihan harus lebih dari 0' using errcode = '22023';
  end if;

  v_ship := round(coalesce(p_shipping, 0), v_dec);
  if v_ship < 0 then
    raise exception 'Ongkir tagihan tidak boleh negatif' using errcode = '22023';
  end if;

  -- Kolom rupiah memakai kurs PO, supaya kurs yang berubah tidak menjadi selisih
  if v_po.currency <> 'IDR' then
    v_price_fx := v_price;
    v_ship_fx := v_ship;
    v_total_fx := public.finance_calc_total_fx(v_qty, v_price_fx, v_ship_fx, v_po.currency);
    v_price := round(v_price_fx * v_po.fx_rate, 0);
    v_ship := round(v_ship_fx * v_po.fx_rate, 0);
  end if;

  v_total := public.finance_calc_total_idr(
    v_qty, v_price, v_ship, v_po.currency, v_po.fx_rate, v_price_fx, v_ship_fx
  );
  if v_total <= 0 then
    raise exception 'Total tagihan harus lebih dari 0' using errcode = '22023';
  end if;

  select * into v_existing
    from public.finance_vendor_invoices
    where po_id = p_po_id and voided_at is null
    for update;
  v_has_existing := found;

  perform pg_advisory_xact_lock(hashtext(v_po.workspace_id::text || ':' || v_po.vendor_id::text || ':' || lower(v_inv_no)));

  if (not v_has_existing or lower(trim(v_existing.invoice_number)) <> lower(v_inv_no))
     and exists (
       select 1
       from public.finance_vendor_invoices vi
       join public.finance_purchase_orders po on po.id = vi.po_id
       where vi.workspace_id = v_po.workspace_id
         and po.vendor_id = v_po.vendor_id
         and vi.voided_at is null
         and vi.po_id <> p_po_id
         and lower(trim(vi.invoice_number)) = lower(v_inv_no)
     ) then
    raise exception 'Nomor tagihan ini sudah dipakai untuk vendor yang sama' using errcode = '23505';
  end if;

  if v_has_existing then
    update public.finance_vendor_invoices
      set invoice_number = v_inv_no,
          date = p_date,
          qty_billed = v_qty,
          unit_price = v_price,
          shipping = v_ship,
          total_amount = v_total,
          unit_price_fx = v_price_fx,
          shipping_fx = v_ship_fx,
          total_fx = v_total_fx,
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
    qty_billed, unit_price, shipping, total_amount,
    unit_price_fx, shipping_fx, total_fx
  ) values (
    v_po.workspace_id,
    v_actor,
    v_po.id,
    v_inv_no,
    p_date,
    v_qty,
    v_price,
    v_ship,
    v_total,
    v_price_fx,
    v_ship_fx,
    v_total_fx
  )
  returning id into v_inv_id;

  return v_inv_id;
end;
$$;

-- ------------------------------------------------------------
-- 5. Hak akses
-- ------------------------------------------------------------
grant execute on function public.finance_upsert_vendor_price(uuid, uuid, uuid, numeric, numeric, integer, date, numeric) to authenticated;
grant execute on function public.finance_pay_vendor_invoice(uuid, date, text, text, numeric) to authenticated;
grant execute on function public.finance_save_quotes(uuid, jsonb, text) to authenticated;
grant execute on function public.finance_issue_po(uuid, date, date, text, text) to authenticated;
grant execute on function public.finance_save_vendor_invoice(uuid, text, date, numeric, numeric, numeric) to authenticated;

commit;

-- Minta PostgREST memuat ulang skema agar kolom dan fungsi baru langsung terbaca app.
notify pgrst, 'reload schema';
