-- ============================================================
-- Keuanganku · Migrasi 06: Pagu Anggaran Pengadaan (Fase 5)
-- Tabel: finance_procurement_budgets
-- RPC: finance_upsert_procurement_budget
-- Jalankan di Supabase Dashboard > SQL Editor setelah 01..05.
--
-- Aturan migrasi ini: HANYA menambah dan mengubah.
--   Tidak ada DELETE, TRUNCATE, DROP TABLE, atau DROP COLUMN.
-- Boleh dijalankan ulang (idempoten).
-- ============================================================

begin;

create table if not exists public.finance_procurement_budgets (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.finance_workspaces (id) on delete restrict,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_name text not null,
  budget_amount numeric(14, 2) not null default 0 check (budget_amount >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (workspace_id, category_name)
);

create index if not exists finance_proc_budgets_ws_idx
  on public.finance_procurement_budgets (workspace_id, category_name);

alter table public.finance_procurement_budgets enable row level security;

do $$ begin
  create policy "finance_procurement_budgets_ws" on public.finance_procurement_budgets
    for all using (public.finance_is_member(workspace_id))
    with check (public.finance_is_member(workspace_id));
exception when duplicate_object then null; end $$;

create or replace function public.finance_upsert_procurement_budget(
  p_workspace_id uuid,
  p_category_name text,
  p_budget_amount numeric
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws public.finance_workspaces%rowtype;
  v_cat text := trim(coalesce(p_category_name, ''));
  v_amount numeric(14, 2);
  v_actor uuid;
  v_id uuid;
begin
  if not public.finance_is_member(p_workspace_id) then
    raise exception 'Tidak punya akses ke buku ini' using errcode = '42501';
  end if;

  select * into v_ws from public.finance_workspaces where id = p_workspace_id;
  if not found or v_ws.kind <> 'business' or v_ws.archived_at is not null then
    raise exception 'Pagu pengadaan hanya berlaku di buku Bisnis yang aktif' using errcode = '22023';
  end if;

  if v_cat = '' then
    raise exception 'Nama kategori anggaran wajib diisi' using errcode = '22023';
  end if;

  v_amount := round(coalesce(p_budget_amount, 0), 0);
  if v_amount < 0 then
    raise exception 'Pagu anggaran tidak boleh negatif' using errcode = '22023';
  end if;

  v_actor := coalesce(auth.uid(), v_ws.owner_id);

  insert into public.finance_procurement_budgets (
    workspace_id, user_id, category_name, budget_amount
  ) values (
    p_workspace_id,
    v_actor,
    v_cat,
    v_amount
  )
  on conflict (workspace_id, category_name) do update
    set budget_amount = excluded.budget_amount,
        updated_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

grant execute on function public.finance_upsert_procurement_budget(uuid, text, numeric) to authenticated;

commit;
