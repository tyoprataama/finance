-- ============================================================
-- Keuanganku · Migrasi 08: Kontrol Tambahan Pengadaan & Vendor
-- Aturan:
--   1. Peminta dan penyetuju PR tidak boleh orang yang sama
--      (abaikan huruf besar/kecil dan spasi).
--   2. Penawaran < 2 vendor boleh disetujui, wajib isi alasan.
--   3. Nomor tagihan sama dari vendor yang sama ditolak
--      (kecuali yang sudah dibatalkan).
--   4. Nama vendor sama ditolak; telepon hanya angka, spasi, +, -,
--      minimal 8 digit, boleh kosong.
--
-- Aturan migrasi ini: HANYA menambah/memperbarui fungsi & trigger.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
--   Data lama yang sudah ada tidak ditolak oleh migrasi ini.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Trigger & RPC PR: Peminta dan Penyetuju Tidak Boleh Sama
-- ------------------------------------------------------------
create or replace function public.finance_validate_pr_people()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_req text;
  v_app text;
begin
  if tg_op = 'INSERT'
     or (new.requester is distinct from old.requester)
     or (new.approver is distinct from old.approver) then
    v_req := regexp_replace(lower(coalesce(new.requester, '')), '\s+', '', 'g');
    v_app := regexp_replace(lower(coalesce(new.approver, '')), '\s+', '', 'g');
    if v_req <> '' and v_req = v_app then
      raise exception 'Peminta dan penyetuju tidak boleh orang yang sama' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

do $$ begin
  create trigger finance_pr_validate_people_trg
    before insert or update on public.finance_purchase_requests
    for each row
    execute function public.finance_validate_pr_people();
exception when duplicate_object then null; end $$;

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

  if regexp_replace(lower(p_requester), '\s+', '', 'g')
     = regexp_replace(lower(p_approver), '\s+', '', 'g') then
    raise exception 'Peminta dan penyetuju tidak boleh orang yang sama' using errcode = '22023';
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

grant execute on function public.finance_create_pr(uuid, uuid, numeric, date, date, text, text, text) to authenticated;

-- ------------------------------------------------------------
-- 2. RPC Persetujuan PR: < 2 Vendor Wajib Isi Alasan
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
  v_active_quotes integer;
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

  select count(*)::integer
    into v_active_quotes
    from public.finance_quotes q
    where q.pr_id = p_pr_id and q.is_active = true;

  if p_decision = 'approved'
     and v_active_quotes < 2
     and nullif(trim(coalesce(p_note, '')), '') is null then
    raise exception 'Alasan wajib diisi bila menyetujui penawaran kurang dari 2 vendor' using errcode = '22023';
  end if;

  update public.finance_purchase_requests
    set approval_status = p_decision,
        approval_note = nullif(trim(coalesce(p_note, '')), ''),
        approved_at = now(),
        updated_at = now()
    where id = p_pr_id;
end;
$$;

grant execute on function public.finance_decide_pr(uuid, text, text) to authenticated;

-- ------------------------------------------------------------
-- 3. Trigger & RPC Tagihan Vendor: Tolak Nomor Tagihan Duplikat per Vendor
-- ------------------------------------------------------------
create or replace function public.finance_validate_vendor_invoice_dup()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_vendor_id uuid;
  v_norm_new text;
  v_norm_old text;
begin
  if new.voided_at is not null then
    return new;
  end if;

  v_norm_new := lower(trim(coalesce(new.invoice_number, '')));
  if tg_op = 'UPDATE' then
    v_norm_old := lower(trim(coalesce(old.invoice_number, '')));
  end if;

  if tg_op = 'INSERT'
     or (v_norm_new is distinct from v_norm_old)
     or (old.voided_at is not null and new.voided_at is null) then
    select po.vendor_id
      into v_vendor_id
      from public.finance_purchase_orders po
      where po.id = new.po_id;

    if v_vendor_id is not null and exists (
      select 1
      from public.finance_vendor_invoices vi
      join public.finance_purchase_orders po on po.id = vi.po_id
      where vi.workspace_id = new.workspace_id
        and po.vendor_id = v_vendor_id
        and vi.voided_at is null
        and vi.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
        and lower(trim(vi.invoice_number)) = v_norm_new
    ) then
      raise exception 'Nomor tagihan ini sudah dipakai untuk vendor yang sama' using errcode = '23505';
    end if;
  end if;

  return new;
end;
$$;

do $$ begin
  create trigger finance_vinv_validate_dup_trg
    before insert or update on public.finance_vendor_invoices
    for each row
    execute function public.finance_validate_vendor_invoice_dup();
exception when duplicate_object then null; end $$;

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

grant execute on function public.finance_save_vendor_invoice(uuid, text, date, numeric, numeric, numeric) to authenticated;

-- ------------------------------------------------------------
-- 4. Trigger Vendor: Tolak Nama Duplikat & Validasi Format Telepon
-- ------------------------------------------------------------
create or replace function public.finance_validate_vendor_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_new_name text;
  v_old_name text;
  v_phone text;
  v_digits text;
begin
  if trim(coalesce(new.name, '')) = '' then
    raise exception 'Nama vendor wajib diisi' using errcode = '22023';
  end if;

  v_new_name := regexp_replace(lower(trim(new.name)), '\s+', ' ', 'g');
  if tg_op = 'UPDATE' then
    v_old_name := regexp_replace(lower(trim(coalesce(old.name, ''))), '\s+', ' ', 'g');
  end if;

  if tg_op = 'INSERT' or (v_new_name is distinct from v_old_name) then
    if exists (
      select 1
      from public.finance_vendors v
      where v.workspace_id = new.workspace_id
        and v.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
        and regexp_replace(lower(trim(v.name)), '\s+', ' ', 'g') = v_new_name
    ) then
      raise exception 'Nama vendor sudah ada di buku ini' using errcode = '23505';
    end if;
  end if;

  if tg_op = 'INSERT' or (new.phone is distinct from old.phone) then
    v_phone := nullif(trim(coalesce(new.phone, '')), '');
    if v_phone is not null then
      if v_phone !~ '^[0-9+ -]+$' then
        raise exception 'Telepon hanya boleh berisi angka, spasi, +, atau -' using errcode = '22023';
      end if;
      v_digits := regexp_replace(v_phone, '[^0-9]', '', 'g');
      if length(v_digits) < 8 then
        raise exception 'Nomor telepon minimal 8 digit' using errcode = '22023';
      end if;
    end if;
    new.phone := v_phone;
  end if;

  return new;
end;
$$;

do $$ begin
  create trigger finance_vendors_validate_trg
    before insert or update on public.finance_vendors
    for each row
    execute function public.finance_validate_vendor_write();
exception when duplicate_object then null; end $$;

commit;
