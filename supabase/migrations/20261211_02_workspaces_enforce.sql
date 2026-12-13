-- ============================================================
-- Keuanganku · Migrasi 2/2: kunci buku (jalankan BERSAMAAN dengan deploy app versi mode bisnis)
-- Syarat: 20261211_01_workspaces.sql sudah dijalankan.
--
-- Tidak menghapus data. Yang berubah hanya aturan:
--   - workspace_id wajib diisi (semua baris lama sudah terisi oleh migrasi 1);
--   - saldo awal unik per (buku, bulan), bukan lagi per (user, bulan),
--     supaya buku Pribadi dan Bisnis bisa punya saldo awal di bulan yang sama.
-- Setelah ini app versi lama tidak bisa lagi menyimpan saldo awal (upsert-nya memakai user_id,month),
-- karena itu jalankan tepat saat app baru dirilis.
-- ============================================================

begin;

-- Berhenti bila masih ada baris tanpa buku (seharusnya nol).
do $$ begin
  if exists (select 1 from public.finance_categories where workspace_id is null)
     or exists (select 1 from public.finance_transactions where workspace_id is null)
     or exists (select 1 from public.finance_monthly_balances where workspace_id is null) then
    raise exception 'Masih ada baris tanpa workspace_id. Jalankan ulang migrasi 1 dulu.';
  end if;
end $$;

alter table public.finance_categories       alter column workspace_id set not null;
alter table public.finance_transactions     alter column workspace_id set not null;
alter table public.finance_monthly_balances alter column workspace_id set not null;

-- Ganti kunci saldo awal: (user_id, month) -> (workspace_id, month). Baris tidak berubah.
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'finance_monthly_balances_pkey'
             and conrelid = 'public.finance_monthly_balances'::regclass
             and pg_get_constraintdef(oid) like '%user_id%') then
    alter table public.finance_monthly_balances drop constraint finance_monthly_balances_pkey;
    alter table public.finance_monthly_balances
      add constraint finance_monthly_balances_pkey primary key using index finance_monthly_balances_ws_month;
  end if;
end $$;

commit;
