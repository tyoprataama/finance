-- ============================================================
-- Keuanganku · Migrasi 11: Gudang Tahap 1 (Stok Akurat dan Bernilai)
-- Fitur: baris Nota bisa memilih Barang dan memotong stok; harga rata-rata
--        bergerak per barang; harga pokok tersimpan di baris Nota.
-- Jalankan di Supabase Dashboard > SQL Editor setelah 01..10.
--
-- Aturan migrasi ini: HANYA menambah kolom dan memperbarui fungsi.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
-- Nota lama tidak diubah dan tidak memotong stok secara surut.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

do $$ begin
  if to_regclass('public.finance_stock_movements') is null
     or to_regprocedure('public.finance_calc_total_idr(numeric, numeric, numeric, text, numeric, numeric, numeric)') is null then
    raise exception 'Jalankan Migrasi 04 sampai 10 terlebih dahulu, lalu ulangi Migrasi 11';
  end if;
end $$;

-- ------------------------------------------------------------
-- 1. Kolom baru. Harga disimpan 4 angka desimal; dibulatkan hanya saat ditampilkan.
-- ------------------------------------------------------------
alter table public.finance_items
  add column if not exists avg_cost numeric(18, 4) check (avg_cost >= 0),
  add column if not exists avg_cost_is_estimate boolean not null default false;

alter table public.finance_receipt_items
  add column if not exists item_id uuid references public.finance_items (id) on delete restrict,
  add column if not exists unit_cost numeric(18, 4) check (unit_cost >= 0),
  add column if not exists cost_is_estimate boolean not null default false;

create index if not exists finance_receipt_items_item_idx
  on public.finance_receipt_items (item_id)
  where item_id is not null;

-- unit_cost hanya terisi pada barang masuk yang harganya diketahui
alter table public.finance_stock_ledger
  add column if not exists unit_cost numeric(18, 4) check (unit_cost >= 0),
  add column if not exists cost_is_estimate boolean not null default false;

-- Urutan pencatatan dipakai untuk menghitung ulang harga rata-rata, jadi waktunya harus
-- waktu baris ditulis (setelah barang dikunci), bukan waktu transaksi database dimulai.
alter table public.finance_stock_ledger
  alter column created_at set default clock_timestamp();

create index if not exists finance_stock_ledger_item_idx
  on public.finance_stock_ledger (item_id, created_at);

-- Catatan "Nilai awal" maksimal satu per barang
create unique index if not exists finance_stock_ledger_one_cost_opening
  on public.finance_stock_ledger (item_id)
  where ref_type = 'cost_opening';

-- ------------------------------------------------------------
-- 2. Barang masuk pertama tanpa harga beli (stok awal, opname) memakai harga acuan.
--    Disimpan di riwayat supaya tidak berubah bila harga acuan diubah nanti.
-- ------------------------------------------------------------
create or replace function public.finance_stamp_ledger_cost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref numeric;
begin
  if new.delta > 0 and new.unit_cost is null then
    select ref_price into v_ref
      from public.finance_items
      where id = new.item_id and avg_cost is null;
    if found then
      new.unit_cost := v_ref;
      new.cost_is_estimate := true;
    end if;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------
-- 3. Satu-satunya hitungan harga rata-rata: ulang dari riwayat stok
--    (sama dengan replayAvgCost di src/utils/stock.ts).
--    Dimulai dari "Nilai awal"; riwayat sebelumnya sudah termasuk di sana.
--    Dokumen yang dibatalkan dianggap tidak pernah ada, kecuali Nota: barangnya
--    kembali pada harga pokok yang tersimpan di baris Nota.
--    Pembatalan dokumen dari sebelum "Nilai awal" = barang keluar biasa.
-- ------------------------------------------------------------
create or replace function public.finance_recalc_avg_cost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_ref numeric;
  v_cost numeric;
  v_cost_est boolean;
  v_stock numeric := 0;
  v_avg numeric;
  v_est boolean := false;
begin
  select ref_price into v_ref from public.finance_items where id = new.item_id;

  for r in
    with w as (
      select l.ref_type, l.ref_code, l.delta, l.stock_after, l.unit_cost, l.cost_is_estimate, l.created_at
      from public.finance_stock_ledger l
      where l.item_id = new.item_id
        and l.created_at >= coalesce(
          (select b.created_at from public.finance_stock_ledger b
            where b.item_id = new.item_id and b.ref_type = 'cost_opening'),
          '-infinity'::timestamptz)
    )
    select w.* from w
    where not (
      w.ref_type in ('grn', 'stock_out', 'stock_opname', 'grn_void', 'stock_out_void', 'stock_opname_void')
      and exists (
        select 1 from w o
        where o.ref_code = w.ref_code
          and (o.ref_type = w.ref_type || '_void' or w.ref_type = o.ref_type || '_void')
      )
    )
    order by w.created_at
  loop
    if r.ref_type = 'cost_opening' then
      v_stock := r.stock_after;
      v_avg := r.unit_cost;
      v_est := r.cost_is_estimate;
      continue;
    end if;

    if r.delta > 0 then
      v_cost := r.unit_cost;
      v_cost_est := r.cost_is_estimate;
      if v_cost is null and v_avg is null then
        v_cost := v_ref;
        v_cost_est := true;
      end if;
      if v_cost is not null then
        -- Stok 0 atau minus: tidak ada sisa lama untuk dicampur
        if v_stock <= 0 or v_avg is null then
          v_avg := round(v_cost, 4);
          v_est := v_cost_est;
        else
          v_avg := round((v_stock * v_avg + r.delta * v_cost) / (v_stock + r.delta), 4);
          v_est := v_est or v_cost_est;
        end if;
      end if;
    end if;
    v_stock := v_stock + r.delta;
  end loop;

  update public.finance_items
    set avg_cost = v_avg,
        avg_cost_is_estimate = v_est
    where id = new.item_id
      and (avg_cost, avg_cost_is_estimate) is distinct from (v_avg, v_est);

  return null;
end;
$$;

drop trigger if exists finance_stock_ledger_stamp_cost_trg on public.finance_stock_ledger;
create trigger finance_stock_ledger_stamp_cost_trg
  before insert on public.finance_stock_ledger
  for each row execute function public.finance_stamp_ledger_cost();

drop trigger if exists finance_stock_ledger_recalc_avg_trg on public.finance_stock_ledger;
create trigger finance_stock_ledger_recalc_avg_trg
  after insert on public.finance_stock_ledger
  for each row execute function public.finance_recalc_avg_cost();

-- "Nilai awal" stok lama dari harga acuan. Jumlah stok tidak berubah (delta 0).
-- Barang yang sudah punya harga rata-rata dilewati, jadi aman dijalankan ulang.
insert into public.finance_stock_ledger (
  workspace_id, item_id, date, delta, stock_before, stock_after,
  ref_type, ref_code, note, unit_cost, cost_is_estimate
)
select
  i.workspace_id, i.id, current_date, 0, i.stock, i.stock,
  'cost_opening', 'NILAI-AWAL', 'Nilai awal dari harga acuan (perkiraan)', i.ref_price, true
from public.finance_items i
where i.avg_cost is null
on conflict (item_id) where ref_type = 'cost_opening' do nothing;

-- ------------------------------------------------------------
-- 4. Potong / kembalikan stok seluruh Barang pada satu Nota.
--    Hanya dipanggil dari fungsi Nota, tidak bisa dipanggil dari app.
-- ------------------------------------------------------------
create or replace function public.finance_apply_receipt_stock(
  p_receipt_id uuid,
  p_is_void boolean,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.finance_receipts%rowtype;
  v_line record;
  v_before numeric(14, 2);
  v_delta numeric(14, 2);
begin
  select * into v_r from public.finance_receipts where id = p_receipt_id;

  for v_line in
    select item_id, sum(qty) as qty, max(unit_cost) as unit_cost, bool_or(cost_is_estimate) as cost_is_estimate
    from public.finance_receipt_items
    where receipt_id = p_receipt_id and item_id is not null
    group by item_id
    order by item_id
  loop
    select stock into v_before from public.finance_items where id = v_line.item_id for update;
    v_delta := case when p_is_void then v_line.qty else -v_line.qty end;

    update public.finance_items
      set stock = v_before + v_delta,
          updated_at = now()
      where id = v_line.item_id;

    insert into public.finance_stock_ledger (
      workspace_id, item_id, date, delta, stock_before, stock_after,
      ref_type, ref_code, note, unit_cost, cost_is_estimate
    ) values (
      v_r.workspace_id,
      v_line.item_id,
      case when p_is_void then current_date else v_r.date end,
      v_delta,
      v_before,
      v_before + v_delta,
      case when p_is_void then 'receipt_void' else 'receipt' end,
      v_r.number,
      case when p_is_void then 'Batal ' || v_r.number || ': ' || p_reason
        else 'Nota ' || v_r.number || coalesce(' (' || v_r.customer_name || ')', '') end,
      case when p_is_void then v_line.unit_cost end,
      p_is_void and v_line.cost_is_estimate
    );
  end loop;
end;
$$;

revoke execute on function public.finance_apply_receipt_stock(uuid, boolean, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 5. RPC: Buat Nota. Dasar: Migrasi 03; baris yang memilih Barang memotong stok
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
  v_short text;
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

  -- Baris yang memilih Barang: kunci barangnya (urut id agar tidak saling tunggu), lalu cek stok
  perform 1
    from public.finance_items i
    where i.workspace_id = p_workspace_id
      and i.id in (
        select nullif(item->>'item_id', '')::uuid from jsonb_array_elements(p_items) as t(item)
      )
    order by i.id
    for update;

  if exists (
    select 1 from jsonb_array_elements(p_items) as t(item)
    where nullif(item->>'item_id', '') is not null
      and not exists (
        select 1 from public.finance_items i
        where i.id = (item->>'item_id')::uuid
          and i.workspace_id = p_workspace_id
          and i.archived_at is null
      )
  ) then
    raise exception 'Barang pada nota tidak ditemukan atau sudah diarsipkan' using errcode = '22023';
  end if;

  -- Barang yang sama di beberapa baris dijumlahkan dulu
  select string_agg(
      format('%s (tersedia %s %s, diminta %s %s)',
        i.name, trim_scale(i.stock), i.unit, trim_scale(n.qty), i.unit),
      ', ' order by i.name)
    into v_short
    from (
      select (item->>'item_id')::uuid as item_id, sum(round((item->>'qty')::numeric, 2)) as qty
      from jsonb_array_elements(p_items) as t(item)
      where nullif(item->>'item_id', '') is not null
      group by 1
    ) n
    join public.finance_items i on i.id = n.item_id
    where n.qty > i.stock;
  if v_short is not null then
    raise exception 'Stok tidak mencukupi: %', v_short using errcode = '22023';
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

  -- Harga rata-rata saat terjual disalin ke baris nota dan tidak berubah lagi
  insert into public.finance_receipt_items (
    receipt_id, position, name, unit, qty, unit_price, item_id, unit_cost, cost_is_estimate
  )
  select
    v_receipt_id,
    (ord - 1)::smallint,
    trim(item->>'name'),
    coalesce(i.unit, nullif(trim(coalesce(item->>'unit', '')), '')),
    (item->>'qty')::numeric,
    round((item->>'unit_price')::numeric, 2),
    i.id,
    i.avg_cost,
    i.id is not null and i.avg_cost_is_estimate
  from jsonb_array_elements(p_items) with ordinality as t(item, ord)
  left join public.finance_items i on i.id = nullif(item->>'item_id', '')::uuid;

  perform public.finance_apply_receipt_stock(v_receipt_id, false, null);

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
-- 6. RPC: Batalkan Nota. Dasar: Migrasi 03; stok kembali tepat satu kali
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

  -- Tepat satu kali: nota yang sudah batal berhenti di pengecekan voided_at di atas
  perform public.finance_apply_receipt_stock(v_r.id, true, v_reason);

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
-- 7. RPC: Catat Penerimaan. Dasar: Migrasi 05; harga beli ikut dicatat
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
      workspace_id, item_id, date, delta, stock_before, stock_after, ref_type, ref_code, note, unit_cost
    ) values (
      v_po.workspace_id,
      v_item.id,
      p_date,
      v_recv,
      v_item.stock,
      v_after,
      'grn',
      v_number,
      'Penerimaan ' || v_po.number,
      -- Harga beli per satuan sudah termasuk ongkir, pada kurs PO
      round(public.finance_calc_total_idr(
        v_po.qty_ordered, v_po.unit_price, v_po.shipping, v_po.currency,
        v_po.fx_rate, v_po.unit_price_fx, v_po.shipping_fx
      ) / v_po.qty_ordered, 4)
    );
  end if;

  return v_grn_id;
end;
$$;

-- ------------------------------------------------------------
-- 8. RPC: Batalkan Penerimaan. Dasar: Migrasi 05; ditolak bila barang sudah terpakai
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
      v_after := v_item.stock - v_grn.qty_received;
      if v_after < 0 then
        raise exception 'Penerimaan tidak dapat dibatalkan karena barangnya sudah terpakai (stok % %, diterima % %)',
          trim_scale(v_item.stock), v_item.unit, trim_scale(v_grn.qty_received), v_item.unit
          using errcode = '22023';
      end if;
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

commit;
