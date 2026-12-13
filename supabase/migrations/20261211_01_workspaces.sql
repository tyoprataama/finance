-- ============================================================
-- Keuanganku · Migrasi 1/2: buku (workspace) Pribadi & Bisnis
-- Jalankan di Supabase Dashboard > SQL Editor, setelah supabase/schema.sql.
--
-- Aturan migrasi ini: HANYA menambah dan mengubah.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
--   Semua data lama tetap ada dan otomatis masuk ke buku "Pribadi".
--   (drop trigger if exists hanya untuk trigger buatan file ini sendiri, agar bisa dijalankan ulang.)
--
-- Aman dijalankan saat app versi sekarang masih dipakai:
--   - insert lama (tanpa workspace_id) otomatis diarahkan ke buku Pribadi oleh trigger;
--   - query lama tetap jalan karena kolom/kebijakan lama tidak disentuh.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. Tabel buku. Satu akun = satu buku Pribadi + nol/lebih buku Bisnis.
--    Profil usaha (yang tampil di nota) disimpan di baris buku bisnis itu sendiri.
-- ------------------------------------------------------------
create table if not exists public.finance_workspaces (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references auth.users (id) on delete cascade,
  kind            text not null check (kind in ('personal', 'business')),
  name            text not null,
  business_type   text,
  address         text,
  phone           text,
  receipt_footer  text,
  receipt_paper   smallint not null default 80 check (receipt_paper in (58, 80)),
  logo_url        text,
  -- untuk template Invoice (PT/CV): tampil di kop, info pembayaran, dan tanda tangan
  legal_name        text,
  tax_id            text,                -- NPWP
  bank_name         text,
  bank_account_no   text,
  bank_account_name text,
  signatory_name    text,
  signatory_title   text,
  default_doc_type  text not null default 'receipt' check (default_doc_type in ('receipt', 'invoice')),
  archived_at     timestamptz,           -- "Nonaktifkan mode bisnis" = isi kolom ini, data tetap utuh
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists finance_workspaces_one_personal
  on public.finance_workspaces (owner_id) where kind = 'personal';
create index if not exists finance_workspaces_owner_idx on public.finance_workspaces (owner_id);

alter table public.finance_workspaces enable row level security;
do $$ begin
  create policy "finance_workspaces_owner" on public.finance_workspaces
    for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
exception when duplicate_object then null; end $$;

-- Satu-satunya tempat aturan "boleh akses buku ini". Nanti multi-user cukup ubah fungsi ini.
create or replace function public.finance_is_member(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.finance_workspaces w where w.id = ws and w.owner_id = auth.uid());
$$;

-- Buku Pribadi milik seorang user; dibuat bila belum ada.
create or replace function public.finance_personal_workspace(uid uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  if auth.uid() is not null and auth.uid() <> uid then
    raise exception 'Tidak punya akses ke akun ini' using errcode = '42501';
  end if;
  insert into public.finance_workspaces (owner_id, kind, name) values (uid, 'personal', 'Pribadi')
    on conflict (owner_id) where kind = 'personal' do nothing;
  select id into ws from public.finance_workspaces where owner_id = uid and kind = 'personal';
  return ws;
end;
$$;

-- ------------------------------------------------------------
-- 2. Kolom baru (nullable dulu; dikunci NOT NULL di migrasi 2/2).
--    on delete restrict: buku yang masih punya data tidak bisa terhapus.
-- ------------------------------------------------------------
alter table public.finance_categories
  add column if not exists workspace_id uuid references public.finance_workspaces (id) on delete restrict;
alter table public.finance_transactions
  add column if not exists workspace_id uuid references public.finance_workspaces (id) on delete restrict,
  add column if not exists counterparty text,      -- pelanggan / pemasok (dipakai buku bisnis)
  add column if not exists payment_method text check (payment_method in ('cash', 'qris', 'transfer', 'other'));
alter table public.finance_monthly_balances
  add column if not exists workspace_id uuid references public.finance_workspaces (id) on delete restrict;

-- ------------------------------------------------------------
-- 3. Isi data lama ke buku Pribadi (hanya UPDATE kolom baru yang masih kosong).
-- ------------------------------------------------------------
select public.finance_personal_workspace(id) from auth.users;

update public.finance_categories c set workspace_id = w.id
  from public.finance_workspaces w
  where c.workspace_id is null and w.owner_id = c.user_id and w.kind = 'personal';
update public.finance_transactions t set workspace_id = w.id
  from public.finance_workspaces w
  where t.workspace_id is null and w.owner_id = t.user_id and w.kind = 'personal';
update public.finance_monthly_balances b set workspace_id = w.id
  from public.finance_workspaces w
  where b.workspace_id is null and w.owner_id = b.user_id and w.kind = 'personal';

create index if not exists finance_categories_ws_idx on public.finance_categories (workspace_id);
create index if not exists finance_transactions_ws_date_idx on public.finance_transactions (workspace_id, date desc);
create unique index if not exists finance_monthly_balances_ws_month on public.finance_monthly_balances (workspace_id, month);

-- ------------------------------------------------------------
-- 4. Trigger: insert tanpa workspace_id (app lama, seed kategori user baru) masuk ke buku Pribadi.
--    Transaksi juga dicek: kategorinya harus dari buku yang sama.
-- ------------------------------------------------------------
create or replace function public.finance_fill_workspace()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.workspace_id is null then
    new.workspace_id := public.finance_personal_workspace(new.user_id);
  end if;
  -- IF bersarang: PL/pgSQL tidak short-circuit, jadi new.category_id hanya boleh disentuh di tabel transaksi.
  if tg_table_name = 'finance_transactions' then
    if new.category_id is not null
       and not exists (select 1 from public.finance_categories c where c.id = new.category_id and c.workspace_id = new.workspace_id) then
      raise exception 'Kategori bukan milik buku ini' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists finance_categories_fill_ws on public.finance_categories;
create trigger finance_categories_fill_ws before insert on public.finance_categories
  for each row execute function public.finance_fill_workspace();
drop trigger if exists finance_transactions_fill_ws on public.finance_transactions;
create trigger finance_transactions_fill_ws before insert or update of workspace_id, category_id on public.finance_transactions
  for each row execute function public.finance_fill_workspace();
drop trigger if exists finance_monthly_balances_fill_ws on public.finance_monthly_balances;
create trigger finance_monthly_balances_fill_ws before insert on public.finance_monthly_balances
  for each row execute function public.finance_fill_workspace();

-- ------------------------------------------------------------
-- 5. RLS tambahan (RESTRICTIVE = wajib lolos selain kebijakan lama).
--    Kebijakan lama (user_id = auth.uid()) tidak diubah; ini hanya menambah syarat
--    bahwa baris harus berada di buku milik user. Data bisnis & pribadi tidak bisa tercampur.
-- ------------------------------------------------------------
do $$ begin
  create policy "finance_categories_ws" on public.finance_categories as restrictive
    for all using (public.finance_is_member(workspace_id)) with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "finance_transactions_ws" on public.finance_transactions as restrictive
    for all using (public.finance_is_member(workspace_id)) with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "finance_monthly_balances_ws" on public.finance_monthly_balances as restrictive
    for all using (public.finance_is_member(workspace_id)) with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 6. Nota / struk (khusus buku bisnis).
--    Nota tidak dihapus: pembatalan = isi voided_at. Total dihitung dari item (tidak disimpan ganda).
-- ------------------------------------------------------------
create table if not exists public.finance_receipts (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  doc_type        text not null default 'receipt' check (doc_type in ('receipt', 'invoice')),  -- struk thermal / invoice A4
  number          text not null,                       -- struk: NT-2607-010, invoice: INV/2026/07/003
  date            date not null default current_date,
  customer_name   text,
  payment_method  text not null default 'cash' check (payment_method in ('cash', 'qris', 'transfer', 'other')),
  status          text not null default 'paid' check (status in ('paid', 'unpaid')),
  discount        numeric(14, 2) not null default 0 check (discount >= 0),
  tax_rate        numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),  -- PPN %, dihitung dari subtotal - diskon
  due_date        date,                                -- jatuh tempo (invoice)
  customer_address text,
  customer_tax_id text,                                -- NPWP klien (invoice)
  note            text,
  transaction_id  uuid references public.finance_transactions (id) on delete set null,  -- pemasukan yang tercatat saat lunas
  paid_at         timestamptz,
  voided_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (workspace_id, number)
);
create index if not exists finance_receipts_ws_date_idx on public.finance_receipts (workspace_id, date desc);

create table if not exists public.finance_receipt_items (
  id          uuid primary key default gen_random_uuid(),
  receipt_id  uuid not null references public.finance_receipts (id) on delete cascade,
  position    smallint not null default 0,
  name        text not null,
  unit        text,                                    -- satuan (pcs, pax, jam...), dipakai invoice
  qty         numeric(10, 2) not null default 1 check (qty > 0),
  unit_price  numeric(14, 2) not null check (unit_price >= 0)
);
create index if not exists finance_receipt_items_receipt_idx on public.finance_receipt_items (receipt_id);

alter table public.finance_receipts enable row level security;
alter table public.finance_receipt_items enable row level security;
do $$ begin
  create policy "finance_receipts_ws" on public.finance_receipts
    for all using (public.finance_is_member(workspace_id)) with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "finance_receipt_items_ws" on public.finance_receipt_items
    for all using (exists (select 1 from public.finance_receipts r where r.id = receipt_id and public.finance_is_member(r.workspace_id)))
    with check (exists (select 1 from public.finance_receipts r where r.id = receipt_id and public.finance_is_member(r.workspace_id)));
exception when duplicate_object then null; end $$;

-- Nomor dokumen berikutnya per buku per bulan, aman dari dua kasir yang menyimpan bersamaan.
-- Struk dan invoice punya seri sendiri. Invoice dari app ini adalah tagihan, BUKAN faktur pajak (itu lewat sistem DJP).
create or replace function public.finance_next_receipt_number(ws uuid, d date default current_date, doc text default 'receipt')
returns text language plpgsql security definer set search_path = public as $$
declare
  prefix text := case when doc = 'invoice' then 'INV/' || to_char(d, 'YYYY/MM') || '/' else 'NT-' || to_char(d, 'YYMM') || '-' end;
  n int;
begin
  if not public.finance_is_member(ws) then raise exception 'Tidak punya akses ke buku ini' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext(ws::text || prefix));
  select coalesce(max(substring(number from length(prefix) + 1)::int), 0) + 1 into n
    from public.finance_receipts
    where workspace_id = ws and number like prefix || '%' and substring(number from length(prefix) + 1) ~ '^\d+$';
  return prefix || lpad(n::text, 3, '0');
end;
$$;

-- ------------------------------------------------------------
-- 7. Kategori awal untuk buku bisnis baru.
-- ------------------------------------------------------------
create or replace function public.finance_seed_business_categories()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'business' then
    insert into public.finance_categories (user_id, workspace_id, name, type, color) values
      (new.owner_id, new.id, 'Penjualan',     'income',  '#46A171'),
      (new.owner_id, new.id, 'Jasa',          'income',  '#4FB9C9'),
      (new.owner_id, new.id, 'Bahan baku',    'expense', '#DE9255'),
      (new.owner_id, new.id, 'Gaji karyawan', 'expense', '#5E9FE8'),
      (new.owner_id, new.id, 'Sewa tempat',   'expense', '#BF8EDA'),
      (new.owner_id, new.id, 'Operasional',   'expense', '#EAC26B'),
      (new.owner_id, new.id, 'Promosi',       'expense', '#DF84A8');
  end if;
  return new;
end;
$$;
drop trigger if exists finance_workspaces_seed_business on public.finance_workspaces;
create trigger finance_workspaces_seed_business after insert on public.finance_workspaces
  for each row execute function public.finance_seed_business_categories();

commit;
