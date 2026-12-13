// ============================================================
// Mode Demo — melihat & mencoba UI TANPA login / tanpa Supabase.
// Data buku Pribadi memakai demo-seed.json; buku Bisnis memakai data contoh
// CV Tani Makmur Sejahtera (khusus Mode Demo).
// Semua perubahan hanya di memori tab ini dan kembali ke data awal saat refresh.
// ============================================================
import type {
  Category,
  CategoryInput,
  DocType,
  PaymentMethod,
  Receipt,
  ReceiptInput,
  Transaction,
  TransactionInput,
  Workspace,
  WorkspaceKind,
  WorkspaceUpdateInput,
} from '@/types'
import { todayISO } from '@/utils/format'
import { calculateReceiptTotals, nextDemoReceiptNumber } from '@/utils/receipt'
import seed from '@/data/demo-seed.json'

const DEMO_KEY = 'keuanganku-demo'
export const DEMO_PERSONAL_WS_ID = 'demo-personal'
export const DEMO_BUSINESS_WS_ID = 'demo-business'

interface SeedCategory {
  id: string
  name: string
  type: 'income' | 'expense'
  color: string
}
interface SeedTransaction {
  id: string
  category_id: string | null
  type: 'income' | 'expense'
  amount: number
  note: string | null
  date: string
  created_at: string
}
interface SeedFile {
  categories: SeedCategory[]
  transactions: SeedTransaction[]
  openings: Record<string, number>
}

const data = seed as SeedFile

export function isDemoMode(): boolean {
  try {
    return localStorage.getItem(DEMO_KEY) === '1'
  } catch {
    return false
  }
}

export function setDemoFlag(on: boolean): void {
  try {
    if (on) localStorage.setItem(DEMO_KEY, '1')
    else localStorage.removeItem(DEMO_KEY)
  } catch {
    /* ignore */
  }
}

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `id-${Math.random().toString(36).slice(2)}-${Date.now()}`
}

function initialWorkspaces(): Workspace[] {
  const nowIso = '2026-01-01T00:00:00.000Z'
  return [
    {
      id: DEMO_PERSONAL_WS_ID,
      owner_id: 'demo-user',
      kind: 'personal',
      name: 'Pribadi',
      business_type: null,
      address: null,
      phone: null,
      receipt_footer: null,
      receipt_paper: 80,
      logo_url: null,
      legal_name: null,
      tax_id: null,
      bank_name: null,
      bank_account_no: null,
      bank_account_name: null,
      signatory_name: null,
      signatory_title: null,
      default_doc_type: 'receipt',
      is_pkp: false,
      archived_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: DEMO_BUSINESS_WS_ID,
      owner_id: 'demo-user',
      kind: 'business',
      name: 'CV Tani Makmur Sejahtera',
      business_type: 'Usaha Tani & Sarana Pertanian',
      address: 'Jl. Raya Persawahan No. 18, Kec. Sukamaju, Kab. Subang',
      phone: '0812-0000-4821',
      receipt_footer:
        'Terima kasih telah berbelanja. Simpan nota sebagai bukti transaksi.',
      receipt_paper: 80,
      logo_url: null,
      legal_name: 'CV Tani Makmur Sejahtera',
      tax_id: '01.234.567.8-439.000',
      bank_name: 'Bank BRI',
      bank_account_no: '0123-01-009876-53-1',
      bank_account_name: 'CV Tani Makmur Sejahtera',
      signatory_name: 'Budi Santoso',
      signatory_title: 'Direktur Operasional',
      default_doc_type: 'invoice',
      is_pkp: false,
      archived_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ]
}

function initialCategories(): Category[] {
  const personal: Category[] = data.categories.map((c) => ({
    id: c.id,
    user_id: 'demo-user',
    workspace_id: DEMO_PERSONAL_WS_ID,
    name: c.name,
    type: c.type,
    color: c.color,
    icon: null,
    archived_at: null,
    created_at: '2022-01-01T00:00:00.000Z',
  }))

  const bizSpecs: Array<[string, string, 'income' | 'expense', string]> = [
    ['b-hasil', 'Penjualan Hasil Tani', 'income', '#0f6b59'],
    ['b-sarana', 'Penjualan Sarana Tani', 'income', '#0068c7'],
    ['b-jasa', 'Jasa Olah Lahan', 'income', '#1a7a8c'],
    ['b-pupuk', 'Pupuk & Bibit', 'expense', '#a83825'],
    ['b-pest', 'Pestisida & Obat', 'expense', '#9e5a04'],
    ['b-alat', 'Alat Pertanian', 'expense', '#6846c6'],
    ['b-gaji', 'Gaji Karyawan', 'expense', '#a8396e'],
    ['b-ops', 'Operasional & Solar', 'expense', '#5c5854'],
  ]
  const business: Category[] = bizSpecs.map(([id, name, type, color], idx) => ({
    id,
    user_id: 'demo-user',
    workspace_id: DEMO_BUSINESS_WS_ID,
    name,
    type,
    color,
    icon: null,
    archived_at: null,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, idx)).toISOString(),
  }))

  return [...personal, ...business]
}

function initialTransactions(): Transaction[] {
  const personal: Transaction[] = data.transactions.map((t) => ({
    id: t.id,
    user_id: 'demo-user',
    workspace_id: DEMO_PERSONAL_WS_ID,
    category_id: t.category_id,
    type: t.type,
    amount: Number(t.amount),
    note: t.note ?? null,
    date: t.date,
    counterparty: null,
    payment_method: null,
    voided_at: null,
    void_reason: null,
    created_at: t.created_at,
  }))

  const bizRows: Array<
    [string, string, 'income' | 'expense', string, number, string, string | null, PaymentMethod | null]
  > = [
    ['btx-1', '2026-12-11', 'income', 'b-hasil', 2450000, 'Penjualan gabah kering Blok Timur', 'Pembeli Lokal', 'transfer'],
    ['btx-2', '2026-12-10', 'expense', 'b-pupuk', 2565000, 'Pembayaran PO-2026-014 (9 sak Pupuk Urea)', 'Toko Pupuk Subur Jaya', 'transfer'],
    ['btx-3', '2026-12-09', 'income', 'b-sarana', 960000, 'Struk NT-2612-003 (Pak Hendra (Blok Barat))', 'Pak Hendra (Blok Barat)', 'cash'],
    ['btx-4', '2026-12-08', 'income', 'b-sarana', 1020000, 'Struk NT-2612-002 (Pelanggan Umum)', 'Pelanggan Umum', 'qris'],
    ['btx-5', '2026-12-07', 'expense', 'b-ops', 480000, 'Solar traktor & angkut hasil panen', 'SPBU Sukamaju', 'cash'],
    ['btx-6', '2026-12-06', 'income', 'b-jasa', 1650000, 'Jasa bajak sawah Kelompok Tani Mekar', 'Kelompok Tani Mekar', 'transfer'],
    ['btx-7', '2026-12-05', 'income', 'b-hasil', 4200000, 'Pelunasan INV/2026/12/001 (Koperasi Agribisnis Karya Tani)', 'Koperasi Agribisnis Karya Tani', 'transfer'],
    ['btx-8', '2026-12-04', 'expense', 'b-gaji', 3200000, 'Upah tenaga harian & operator gudang', 'Karyawan Gudang', 'transfer'],
    ['btx-9', '2026-11-26', 'income', 'b-hasil', 6800000, 'Panen padi musim gadu', 'Pembeli Gabah', 'transfer'],
    ['btx-10', '2026-11-19', 'expense', 'b-pupuk', 2900000, 'Stok pupuk NPK & kompos', 'CV Agro Mandiri Nusantara', 'transfer'],
    ['btx-11', '2026-11-12', 'income', 'b-jasa', 1900000, 'Jasa panen combine harvester', 'Gapoktan Makmur', 'transfer'],
    ['btx-12', '2026-11-05', 'expense', 'b-gaji', 3200000, 'Gaji karyawan gudang', 'Karyawan Gudang', 'transfer'],
  ]

  const business: Transaction[] = bizRows.map(
    ([id, date, type, category_id, amount, note, counterparty, payment_method]) => ({
      id,
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id,
      type,
      amount,
      note,
      date,
      counterparty,
      payment_method,
      voided_at: null,
      void_reason: null,
      created_at: `${date}T10:00:00.000Z`,
    }),
  )

  return [...personal, ...business]
}

function initialOpenings(): Record<string, Record<string, number>> {
  return {
    [DEMO_PERSONAL_WS_ID]: { ...data.openings },
    [DEMO_BUSINESS_WS_ID]: { '2026-11': 12500000 },
  }
}

function initialReceipts(): Receipt[] {
  const mkItem = (
    receipt_id: string,
    idx: number,
    name: string,
    unit: string,
    qty: number,
    unit_price: number,
  ) => ({
    id: `${receipt_id}-i${idx + 1}`,
    receipt_id,
    position: idx,
    name,
    unit,
    qty,
    unit_price,
  })

  return [
    {
      id: 'rec-2',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'invoice',
      number: 'INV/2026/12/002',
      date: '2026-12-10',
      customer_name: 'Kelompok Tani Harapan Baru',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 100000,
      tax_rate: 0,
      due_date: '2026-12-25',
      customer_address: 'Desa Sukasari RT 03/02, Kab. Subang',
      customer_tax_id: '02.555.111.2-439.000',
      note: null,
      transaction_id: null,
      paid_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-10T09:00:00.000Z',
      updated_at: '2026-12-10T09:00:00.000Z',
      items: [
        mkItem('rec-2', 0, 'Sprayer Elektrik 16 L', 'unit', 2, 540000),
        mkItem('rec-2', 1, 'Cangkul Baja Gagang Kayu', 'unit', 10, 85000),
      ],
    },
    {
      id: 'rec-3',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: 'NT-2612-003',
      date: '2026-12-09',
      customer_name: 'Pak Hendra (Blok Barat)',
      payment_method: 'cash',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: null,
      transaction_id: 'btx-3',
      paid_at: '2026-12-09T10:00:00.000Z',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-09T10:00:00.000Z',
      updated_at: '2026-12-09T10:00:00.000Z',
      items: [
        mkItem('rec-3', 0, 'Bibit Padi Inpari 32 (5 kg)', 'pack', 8, 75000),
        mkItem('rec-3', 1, 'Pestisida Organik 1 L', 'botol', 3, 120000),
      ],
    },
    {
      id: 'rec-4',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: 'NT-2612-002',
      date: '2026-12-08',
      customer_name: 'Pelanggan Umum',
      payment_method: 'qris',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: null,
      transaction_id: 'btx-4',
      paid_at: '2026-12-08T10:00:00.000Z',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-08T10:00:00.000Z',
      updated_at: '2026-12-08T10:00:00.000Z',
      items: [mkItem('rec-4', 0, 'Pupuk NPK Phonska 50 kg', 'sak', 3, 340000)],
    },
    {
      id: 'rec-5',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: 'NT-2612-001',
      date: '2026-12-06',
      customer_name: 'Bu Wati (Tani Jaya)',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 0,
      tax_rate: 0,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: null,
      transaction_id: null,
      paid_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-06T10:00:00.000Z',
      updated_at: '2026-12-06T10:00:00.000Z',
      items: [mkItem('rec-5', 0, 'Cangkul Baja Gagang Kayu', 'unit', 5, 85000)],
    },
    {
      id: 'rec-1',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'invoice',
      number: 'INV/2026/12/001',
      date: '2026-12-05',
      customer_name: 'Koperasi Agribisnis Karya Tani',
      payment_method: 'transfer',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      due_date: '2026-12-19',
      customer_address: 'Jl. Padi Raya No. 4, Karawang',
      customer_tax_id: '03.412.888.1-408.000',
      note: null,
      transaction_id: 'btx-7',
      paid_at: '2026-12-05T10:00:00.000Z',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-05T10:00:00.000Z',
      updated_at: '2026-12-05T10:00:00.000Z',
      items: [
        mkItem('rec-1', 0, 'Beras Medium Hasil Panen (50 kg)', 'karung', 7, 600000),
      ],
    },
  ]
}

// ---------- In-memory reactive store ----------
type Listener = () => void
let workspaces: Workspace[] = initialWorkspaces()
let categories: Category[] = initialCategories()
let transactions: Transaction[] = initialTransactions()
let openings: Record<string, Record<string, number>> = initialOpenings()
let receipts: Receipt[] = initialReceipts()
const listeners = new Set<Listener>()

function emit(): void {
  listeners.forEach((l) => l())
}

export function resetDemoStore(): void {
  workspaces = initialWorkspaces()
  categories = initialCategories()
  transactions = initialTransactions()
  openings = initialOpenings()
  receipts = initialReceipts()
  emit()
}

export function subscribeDemo(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// ---------- Workspaces ----------
export function getDemoWorkspaces(): Workspace[] {
  return [...workspaces]
}

export function demoUpdateWorkspace(
  id: string,
  patch: WorkspaceUpdateInput,
): void {
  const nowIso = new Date().toISOString()
  workspaces = workspaces.map((w) =>
    w.id === id ? { ...w, ...patch, updated_at: nowIso } : w,
  )
  emit()
}

export function demoActivateBusiness(input: {
  name: string
  business_type?: string | null
}): Workspace {
  const existing = workspaces.find((w) => w.kind === 'business')
  const nowIso = new Date().toISOString()
  if (existing) {
    const updated: Workspace = {
      ...existing,
      name: input.name.trim() || existing.name,
      business_type: input.business_type ?? existing.business_type,
      archived_at: null,
      updated_at: nowIso,
    }
    workspaces = workspaces.map((w) => (w.id === existing.id ? updated : w))
    emit()
    return updated
  }
  const created: Workspace = {
    ...initialWorkspaces()[1],
    id: uid(),
    name: input.name.trim() || 'Usaha Baru',
    business_type: input.business_type ?? null,
    legal_name: input.name.trim() || 'Usaha Baru',
    archived_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  workspaces = [...workspaces, created]
  emit()
  return created
}

export function demoArchiveWorkspace(id: string): void {
  const nowIso = new Date().toISOString()
  workspaces = workspaces.map((w) =>
    w.id === id && w.kind === 'business'
      ? { ...w, archived_at: nowIso, updated_at: nowIso }
      : w,
  )
  emit()
}

// ---------- Categories ----------
export function getDemoCategories(
  workspaceId: string = DEMO_PERSONAL_WS_ID,
): Category[] {
  return categories
    .filter((c) => (c.workspace_id ?? DEMO_PERSONAL_WS_ID) === workspaceId)
    .sort((a, b) => {
      if (a.type !== b.type) return a.type < b.type ? -1 : 1
      return a.name < b.name ? -1 : 1
    })
}

export function demoAddCategory(
  input: CategoryInput,
  workspaceId: string = DEMO_PERSONAL_WS_ID,
): string {
  const id = uid()
  categories = [
    ...categories,
    {
      id,
      user_id: 'demo-user',
      workspace_id: workspaceId,
      name: input.name,
      type: input.type,
      color: input.color,
      icon: input.icon ?? null,
      archived_at: null,
      created_at: new Date().toISOString(),
    },
  ]
  emit()
  return id
}

export function demoUpdateCategory(
  id: string,
  patch: Partial<CategoryInput>,
): void {
  categories = categories.map((c) => (c.id === id ? { ...c, ...patch } : c))
  emit()
}

export function demoArchiveCategory(id: string): void {
  const nowIso = new Date().toISOString()
  categories = categories.map((c) =>
    c.id === id ? { ...c, archived_at: nowIso } : c,
  )
  emit()
}

export function demoRestoreCategory(id: string): void {
  categories = categories.map((c) =>
    c.id === id ? { ...c, archived_at: null } : c,
  )
  emit()
}

// ---------- Transactions ----------
export function getDemoTransactions(
  workspaceId: string = DEMO_PERSONAL_WS_ID,
): Transaction[] {
  return transactions
    .filter((t) => (t.workspace_id ?? DEMO_PERSONAL_WS_ID) === workspaceId)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1
      return a.created_at < b.created_at ? 1 : -1
    })
}

export function demoAddTransaction(
  input: TransactionInput,
  workspaceId: string = DEMO_PERSONAL_WS_ID,
): string {
  const id = uid()
  transactions = [
    ...transactions,
    {
      id,
      user_id: 'demo-user',
      workspace_id: workspaceId,
      category_id: input.category_id,
      type: input.type,
      amount: input.amount,
      note: input.note ?? null,
      date: input.date,
      counterparty: input.counterparty ?? null,
      payment_method: input.payment_method ?? null,
      voided_at: null,
      void_reason: null,
      created_at: new Date().toISOString(),
    },
  ]
  emit()
  return id
}

export function demoUpdateTransaction(
  id: string,
  patch: Partial<TransactionInput>,
): void {
  transactions = transactions.map((t) => (t.id === id ? { ...t, ...patch } : t))
  emit()
}

export function demoVoidTransaction(id: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  const nowIso = new Date().toISOString()
  const target = transactions.find((t) => t.id === id)
  if (!target || target.voided_at) return

  transactions = transactions.map((t) =>
    t.id === id ? { ...t, voided_at: nowIso, void_reason: clean } : t,
  )
  // Aturan 6.10: batal transaksi dari nota membuat nota kembali belum lunas
  receipts = receipts.map((r) =>
    r.transaction_id === id && !r.voided_at
      ? {
          ...r,
          status: 'unpaid',
          paid_at: null,
          transaction_id: null,
          updated_at: nowIso,
        }
      : r,
  )
  emit()
}

// ---------- Openings ----------
export function getDemoOpenings(
  workspaceId: string = DEMO_PERSONAL_WS_ID,
): Record<string, number> {
  return { ...(openings[workspaceId] ?? {}) }
}

export function demoSetOpening(
  month: string,
  amount: number | null,
  workspaceId: string = DEMO_PERSONAL_WS_ID,
): void {
  const cur = { ...(openings[workspaceId] ?? {}) }
  if (amount == null) delete cur[month]
  else cur[month] = amount
  openings = { ...openings, [workspaceId]: cur }
  emit()
}

// ---------- Receipts ----------
export function getDemoReceipts(
  workspaceId: string = DEMO_BUSINESS_WS_ID,
): Receipt[] {
  return receipts
    .filter((r) => r.workspace_id === workspaceId)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1
      return a.created_at < b.created_at ? 1 : -1
    })
}

function findIncomeCategoryId(workspaceId: string): string | null {
  const activeIncome = categories.filter(
    (c) =>
      (c.workspace_id ?? DEMO_PERSONAL_WS_ID) === workspaceId &&
      c.type === 'income' &&
      !c.archived_at,
  )
  const preferred = activeIncome.find((c) => c.name === 'Penjualan' || c.name === 'Penjualan Sarana Tani')
  return preferred?.id ?? activeIncome[0]?.id ?? null
}

export function demoCreateReceipt(
  workspaceId: string,
  input: ReceiptInput,
): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Nota hanya bisa dibuat di buku Bisnis.')
  }
  const cleanDate = input.date?.trim() || ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Tanggal nota wajib diisi.')
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('Minimal harus ada 1 item pada nota.')
  }
  const cleanItems = input.items.map((it) => {
    const name = it.name.trim()
    if (!name) throw new Error('Nama setiap item wajib diisi.')
    const qty = Number(it.qty)
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error('Qty setiap item harus lebih dari 0.')
    }
    const unitPrice = Math.round(Number(it.unit_price))
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw new Error('Harga setiap item harus lebih dari 0.')
    }
    return {
      name,
      unit: it.unit?.trim() || null,
      qty: Math.round(qty * 100) / 100,
      unit_price: unitPrice,
    }
  })

  const discount = Math.round(Number(input.discount) || 0)
  if (discount < 0) {
    throw new Error('Diskon tidak boleh negatif.')
  }

  const effectiveTaxRate =
    input.doc_type === 'invoice' && ws.is_pkp
      ? Math.max(0, Math.min(100, Number(input.tax_rate) || 0))
      : 0

  const totals = calculateReceiptTotals(
    cleanItems,
    discount,
    effectiveTaxRate,
    input.doc_type,
  )
  if (discount > totals.subtotal) {
    throw new Error('Diskon tidak boleh melebihi subtotal.')
  }
  if (totals.total <= 0) {
    throw new Error('Total nota harus lebih dari 0.')
  }

  const existingNumbers = receipts
    .filter((r) => r.workspace_id === workspaceId)
    .map((r) => r.number)
  const number = nextDemoReceiptNumber(existingNumbers, cleanDate, input.doc_type)
  const nowIso = new Date().toISOString()
  const recId = uid()

  let txId: string | null = null
  if (input.status === 'paid') {
    const cust = input.customer_name?.trim() || ''
    const note = `${input.doc_type === 'invoice' ? 'Pelunasan ' : 'Struk '}${number}${cust ? ` (${cust})` : ''}`
    txId = demoAddTransaction(
      {
        type: 'income',
        amount: totals.total,
        category_id: findIncomeCategoryId(workspaceId),
        note,
        date: cleanDate,
        counterparty: cust || 'Pelanggan Umum',
        payment_method: input.payment_method,
      },
      workspaceId,
    )
  }

  const created: Receipt = {
    id: recId,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    doc_type: input.doc_type,
    number,
    date: cleanDate,
    customer_name: input.customer_name?.trim() || null,
    payment_method: input.payment_method,
    status: input.status,
    discount: totals.discount,
    tax_rate: totals.taxRate,
    due_date: input.doc_type === 'invoice' ? input.due_date?.trim() || cleanDate : null,
    customer_address:
      input.doc_type === 'invoice'
        ? input.customer_address?.trim() || null
        : null,
    customer_tax_id:
      input.doc_type === 'invoice' ? input.customer_tax_id?.trim() || null : null,
    note: input.note?.trim() || null,
    transaction_id: txId,
    paid_at: input.status === 'paid' ? nowIso : null,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
    items: cleanItems.map((it, idx) => ({
      id: `${recId}-i${idx + 1}`,
      receipt_id: recId,
      position: idx,
      name: it.name,
      unit: it.unit,
      qty: it.qty,
      unit_price: it.unit_price,
    })),
  }
  receipts = [created, ...receipts]
  emit()
  return recId
}

export function demoMarkReceiptPaid(
  receiptId: string,
  paidDate?: string,
): string | null {
  const r = receipts.find((x) => x.id === receiptId)
  if (!r || r.voided_at) return null
  if (r.status === 'paid' && r.transaction_id) {
    const existingTx = transactions.find(
      (t) => t.id === r.transaction_id && !t.voided_at,
    )
    if (existingTx) return existingTx.id
  }
  const totals = calculateReceiptTotals(
    r.items,
    r.discount,
    r.tax_rate,
    r.doc_type,
  )
  const nowIso = new Date().toISOString()
  const cust = r.customer_name?.trim() || ''
  const note = `${r.doc_type === 'invoice' ? 'Pelunasan ' : 'Struk '}${r.number}${cust ? ` (${cust})` : ''}`
  const txId = demoAddTransaction(
    {
      type: 'income',
      amount: totals.total,
      category_id: findIncomeCategoryId(r.workspace_id),
      note,
      date: paidDate ?? todayISO(),
      counterparty: cust || 'Pelanggan Umum',
      payment_method: r.payment_method,
    },
    r.workspace_id,
  )
  receipts = receipts.map((x) =>
    x.id === receiptId
      ? {
          ...x,
          status: 'paid',
          paid_at: nowIso,
          transaction_id: txId,
          updated_at: nowIso,
        }
      : x,
  )
  emit()
  return txId
}

export function demoVoidReceipt(receiptId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  const nowIso = new Date().toISOString()
  const target = receipts.find((x) => x.id === receiptId)
  if (!target || target.voided_at) return

  receipts = receipts.map((x) =>
    x.id === receiptId
      ? { ...x, voided_at: nowIso, void_reason: clean, updated_at: nowIso }
      : x,
  )
  // Aturan 6.10: batal nota ikut membatalkan transaksinya
  if (target.transaction_id) {
    transactions = transactions.map((t) =>
      t.id === target.transaction_id && !t.voided_at
        ? {
            ...t,
            voided_at: nowIso,
            void_reason: `Nota ${target.number} dibatalkan: ${clean}`,
          }
        : t,
    )
  }
  emit()
}

export type { WorkspaceKind, DocType }
