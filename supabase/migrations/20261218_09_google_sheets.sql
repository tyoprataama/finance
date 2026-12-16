-- ============================================================
-- Keuanganku · Migrasi 09: Sinkron ke Google Sheets
-- Menyimpan ID Google Sheet per saku (satu Sheet per saku).
-- Token Google TIDAK disimpan di database.
--
-- Aturan migrasi ini: HANYA menambah kolom.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

alter table public.finance_workspaces
  add column if not exists google_sheet_id text;

-- Minta PostgREST memuat ulang skema agar kolom baru langsung terbaca app.
notify pgrst, 'reload schema';
