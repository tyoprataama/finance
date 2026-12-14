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
  GoodsReceipt,
  GoodsReceiptInput,
  PaymentMethod,
  PrApprovalStatus,
  ProcurementBudget,
  ProcurementBudgetInput,
  ProcItem,
  ProcItemInput,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseRequest,
  PurchaseRequestInput,
  Quote,
  QuoteInput,
  Receipt,
  ReceiptInput,
  StockLedgerEntry,
  Transaction,
  TransactionInput,
  Vendor,
  VendorInput,
  VendorInvoice,
  VendorInvoiceInput,
  VendorInvoiceResolution,
  VendorPayment,
  VendorPaymentInput,
  VendorPrice,
  VendorPriceInput,
  Workspace,
  WorkspaceKind,
  WorkspaceUpdateInput,
} from '@/types'
import { todayISO } from '@/utils/format'
import { calculateReceiptTotals, nextDemoReceiptNumber } from '@/utils/receipt'
import {
  DEFAULT_PO_NUMBER_FORMAT,
  calcQuoteTotal,
  canClosePoShort,
  canRecordVendorInvoice,
  canVoidGrn,
  evaluateVendorInvoiceMatch,
  getPoReceivedQty,
  hasChosenQuoteChanged,
  isPoReceiveDone,
  nextDemoProcNumber,
  nextPoNumber,
  validateGrnInput,
  validatePoNumberFormat,
} from '@/utils/procurement'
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
      po_number_format: DEFAULT_PO_NUMBER_FORMAT,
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
      po_number_format: DEFAULT_PO_NUMBER_FORMAT,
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

interface DemoProcurementState {
  vendors: Vendor[]
  items: ProcItem[]
  vendorPrices: VendorPrice[]
  stockLedger: StockLedgerEntry[]
  prs: PurchaseRequest[]
  quotes: Quote[]
  pos: PurchaseOrder[]
  grns: GoodsReceipt[]
  vendorInvoices: VendorInvoice[]
  vendorPayments: VendorPayment[]
  budgets: ProcurementBudget[]
}

function initialDemoProcurement(): DemoProcurementState {
  const ts = '2026-12-01T08:00:00.000Z'
  const ws = DEMO_BUSINESS_WS_ID
  const vendors: Vendor[] = [
    {
      id: 'V-01',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'CV Agro Mandiri Nusantara',
      specialty: 'Pupuk & Bibit',
      city: 'Bandung',
      phone: '022-000-8812',
      payment_term: 'Net 14',
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'V-02',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Toko Pupuk Subur Jaya',
      specialty: 'Pupuk & Pestisida',
      city: 'Subang',
      phone: '0260-000-4410',
      payment_term: 'Net 7',
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'V-03',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'PT Tani Lestari Makmur',
      specialty: 'Pupuk, Bibit & Alat',
      city: 'Karawang',
      phone: '0267-000-9901',
      payment_term: 'Net 30',
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'V-04',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'UD Benih Sejahtera',
      specialty: 'Bibit & Alat',
      city: 'Indramayu',
      phone: '0234-000-2219',
      payment_term: 'Net 7',
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
  ]

  const items: ProcItem[] = [
    {
      id: 'BRG-01',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Pupuk Urea 50 kg',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'sak',
      ref_price: 295000,
      stock: 14,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BRG-02',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Pupuk NPK Phonska 50 kg',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'sak',
      ref_price: 340000,
      stock: 9,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BRG-03',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Bibit Padi Inpari 32 (5 kg)',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'pack',
      ref_price: 75000,
      stock: 22,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BRG-04',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Pestisida Organik 1 L',
      category_name: 'Pestisida & Obat',
      expense_category_id: 'b-pest',
      unit: 'botol',
      ref_price: 115000,
      stock: 11,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BRG-05',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Sprayer Elektrik 16 L',
      category_name: 'Alat Pertanian',
      expense_category_id: 'b-alat',
      unit: 'unit',
      ref_price: 540000,
      stock: 3,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BRG-06',
      workspace_id: ws,
      user_id: 'demo-user',
      name: 'Cangkul Baja Gagang Kayu',
      category_name: 'Alat Pertanian',
      expense_category_id: 'b-alat',
      unit: 'unit',
      ref_price: 85000,
      stock: 8,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    },
  ]

  const mkVp = (
    id: string,
    vendor_id: string,
    item_id: string,
    unit_price: number,
    shipping: number,
    lead_days: number,
    effective_date: string,
  ): VendorPrice => ({
    id,
    workspace_id: ws,
    vendor_id,
    item_id,
    unit_price,
    shipping,
    lead_days,
    effective_date,
    history: [],
    created_at: ts,
    updated_at: ts,
  })

  // V-03 sengaja belum punya harga untuk BRG-02 (NPK) sesuai mockup
  const vendorPrices: VendorPrice[] = [
    mkVp('VP-1', 'V-01', 'BRG-01', 285000, 0, 2, '2026-12-01'),
    mkVp('VP-2', 'V-01', 'BRG-02', 335000, 0, 2, '2026-12-01'),
    mkVp('VP-3', 'V-01', 'BRG-03', 72000, 15000, 2, '2026-12-02'),
    mkVp('VP-4', 'V-01', 'BRG-04', 115000, 0, 3, '2026-11-25'),
    mkVp('VP-5', 'V-02', 'BRG-01', 295000, 50000, 3, '2026-12-01'),
    mkVp('VP-6', 'V-02', 'BRG-02', 340000, 0, 3, '2026-12-01'),
    mkVp('VP-7', 'V-02', 'BRG-04', 110000, 0, 2, '2026-11-27'),
    mkVp('VP-8', 'V-02', 'BRG-06', 84000, 10000, 2, '2026-12-01'),
    mkVp('VP-9', 'V-03', 'BRG-01', 310000, 0, 4, '2026-11-28'),
    mkVp('VP-10', 'V-03', 'BRG-05', 545000, 25000, 5, '2026-12-01'),
    mkVp('VP-11', 'V-03', 'BRG-06', 82000, 25000, 4, '2026-12-01'),
    mkVp('VP-12', 'V-04', 'BRG-03', 70000, 20000, 3, '2026-12-04'),
    mkVp('VP-13', 'V-04', 'BRG-05', 520000, 0, 2, '2026-12-04'),
    mkVp('VP-14', 'V-04', 'BRG-06', 85000, 0, 2, '2026-12-04'),
  ]

  const stockLedger: StockLedgerEntry[] = [
    {
      id: 'STK-1',
      workspace_id: ws,
      item_id: 'BRG-04',
      date: '2026-12-01',
      delta: 8,
      stock_before: 3,
      stock_after: 11,
      ref_type: 'grn',
      ref_code: 'GRN-2026-013',
      note: 'Penerimaan PO-2026-013',
      created_at: ts,
    },
    {
      id: 'STK-2',
      workspace_id: ws,
      item_id: 'BRG-01',
      date: '2026-12-07',
      delta: 9,
      stock_before: 5,
      stock_after: 14,
      ref_type: 'grn',
      ref_code: 'GRN-2026-014',
      note: 'Penerimaan sebagian PO-2026-014',
      created_at: ts,
    },
    {
      id: 'STK-3',
      workspace_id: ws,
      item_id: 'BRG-05',
      date: '2026-12-08',
      delta: 3,
      stock_before: 0,
      stock_after: 3,
      ref_type: 'grn',
      ref_code: 'GRN-2026-015',
      note: 'Penerimaan PO-2026-015',
      created_at: ts,
    },
  ]

  const prs: PurchaseRequest[] = [
    {
      id: 'PR-2026-016',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PR-2026-016',
      date: '2026-12-10',
      item_id: 'BRG-03',
      item_name: 'Bibit Padi Inpari 32 (5 kg)',
      unit: 'pack',
      qty: 15,
      ref_price: 75000,
      need_date: '2026-12-18',
      requester: 'Pak Agus',
      approver: 'Budi Santoso (Pemilik)',
      note: 'Tanam Blok Selatan',
      approval_status: 'pending',
      approval_note: null,
      approved_at: null,
      reason_non_cheapest: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-10T08:00:00.000Z',
      updated_at: '2026-12-10T08:00:00.000Z',
    },
    {
      id: 'PR-2026-015',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PR-2026-015',
      date: '2026-12-05',
      item_id: 'BRG-05',
      item_name: 'Sprayer Elektrik 16 L',
      unit: 'unit',
      qty: 4,
      ref_price: 540000,
      need_date: '2026-12-10',
      requester: 'Rina',
      approver: 'Budi Santoso (Pemilik)',
      note: 'Ganti unit rusak',
      approval_status: 'approved',
      approval_note: null,
      approved_at: '2026-12-05T10:00:00.000Z',
      reason_non_cheapest: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-05T08:00:00.000Z',
      updated_at: '2026-12-05T10:00:00.000Z',
    },
    {
      id: 'PR-2026-014',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PR-2026-014',
      date: '2026-12-03',
      item_id: 'BRG-01',
      item_name: 'Pupuk Urea 50 kg',
      unit: 'sak',
      qty: 10,
      ref_price: 295000,
      need_date: '2026-12-08',
      requester: 'Pak Agus',
      approver: 'Budi Santoso (Pemilik)',
      note: 'Pemupukan Blok Utara',
      approval_status: 'approved',
      approval_note: null,
      approved_at: '2026-12-04T08:00:00.000Z',
      reason_non_cheapest: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-03T08:00:00.000Z',
      updated_at: '2026-12-04T08:00:00.000Z',
    },
    {
      id: 'PR-2026-013',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PR-2026-013',
      date: '2026-11-28',
      item_id: 'BRG-04',
      item_name: 'Pestisida Organik 1 L',
      unit: 'botol',
      qty: 8,
      ref_price: 115000,
      need_date: '2026-12-02',
      requester: 'Pak Agus',
      approver: 'Rina Kartika (Kepala Operasional)',
      note: 'Pengendalian hama',
      approval_status: 'approved',
      approval_note: null,
      approved_at: '2026-11-28T10:00:00.000Z',
      reason_non_cheapest: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-11-28T08:00:00.000Z',
      updated_at: '2026-11-28T10:00:00.000Z',
    },
  ]

  const mkQ = (
    id: string,
    pr_id: string,
    vendor_id: string,
    vendor_name: string,
    unit_price: number,
    shipping: number,
    lead_days: number,
    payment_term: string,
    source_date: string,
    is_chosen: boolean,
  ): Quote => ({
    id,
    workspace_id: ws,
    pr_id,
    vendor_id,
    vendor_name,
    unit_price,
    shipping,
    lead_days,
    payment_term,
    source_date,
    is_modified: false,
    is_chosen,
    is_active: true,
    created_at: ts,
    updated_at: ts,
  })

  const quotes: Quote[] = [
    mkQ('Q-14-1', 'PR-2026-014', 'V-01', 'CV Agro Mandiri Nusantara', 285000, 0, 2, 'Net 14', '2026-12-01', true),
    mkQ('Q-14-2', 'PR-2026-014', 'V-02', 'Toko Pupuk Subur Jaya', 295000, 50000, 3, 'Net 7', '2026-12-01', false),
    mkQ('Q-14-3', 'PR-2026-014', 'V-03', 'PT Tani Lestari Makmur', 310000, 0, 4, 'Net 30', '2026-11-28', false),
    mkQ('Q-15-1', 'PR-2026-015', 'V-04', 'UD Benih Sejahtera', 520000, 0, 2, 'Net 7', '2026-12-04', true),
    mkQ('Q-15-2', 'PR-2026-015', 'V-03', 'PT Tani Lestari Makmur', 545000, 25000, 5, 'Net 30', '2026-12-01', false),
    mkQ('Q-13-1', 'PR-2026-013', 'V-02', 'Toko Pupuk Subur Jaya', 110000, 0, 2, 'Net 7', '2026-11-27', true),
    mkQ('Q-13-2', 'PR-2026-013', 'V-01', 'CV Agro Mandiri Nusantara', 115000, 0, 3, 'Net 14', '2026-11-25', false),
  ]

  const pos: PurchaseOrder[] = [
    {
      id: 'PO-2026-015',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PO-2026-015',
      pr_id: 'PR-2026-015',
      quote_id: 'Q-15-1',
      vendor_id: 'V-04',
      vendor_name: 'UD Benih Sejahtera',
      item_id: 'BRG-05',
      item_name: 'Sprayer Elektrik 16 L',
      unit: 'unit',
      qty_ordered: 4,
      unit_price: 520000,
      shipping: 0,
      total_amount: 2080000,
      payment_term: 'Net 7',
      date: '2026-12-06',
      eta_date: '2026-12-09',
      ship_to: 'Gudang Utama CV Tani Makmur, Jl. Raya Persawahan No. 18, Subang',
      receive_terms: 'Uji nyala pompa & baterai saat serah terima',
      closed_short: false,
      close_reason: null,
      closed_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-06T08:00:00.000Z',
      updated_at: '2026-12-06T08:00:00.000Z',
    },
    {
      id: 'PO-2026-014',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PO-2026-014',
      pr_id: 'PR-2026-014',
      quote_id: 'Q-14-1',
      vendor_id: 'V-01',
      vendor_name: 'CV Agro Mandiri Nusantara',
      item_id: 'BRG-01',
      item_name: 'Pupuk Urea 50 kg',
      unit: 'sak',
      qty_ordered: 10,
      unit_price: 285000,
      shipping: 0,
      total_amount: 2850000,
      payment_term: 'Net 14',
      date: '2026-12-05',
      eta_date: '2026-12-08',
      ship_to: 'Gudang Utama CV Tani Makmur, Jl. Raya Persawahan No. 18, Subang',
      receive_terms: 'Periksa keutuhan karung saat bongkar; kemasan rusak dikembalikan',
      closed_short: true,
      close_reason: '1 sak robek dikembalikan dan tidak dikirim ulang',
      closed_at: '2026-12-08T10:00:00.000Z',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-05T08:00:00.000Z',
      updated_at: '2026-12-05T08:00:00.000Z',
    },
    {
      id: 'PO-2026-013',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PO-2026-013',
      pr_id: 'PR-2026-013',
      quote_id: 'Q-13-1',
      vendor_id: 'V-02',
      vendor_name: 'Toko Pupuk Subur Jaya',
      item_id: 'BRG-04',
      item_name: 'Pestisida Organik 1 L',
      unit: 'botol',
      qty_ordered: 8,
      unit_price: 110000,
      shipping: 0,
      total_amount: 880000,
      payment_term: 'Net 7',
      date: '2026-11-29',
      eta_date: '2026-12-02',
      ship_to: 'Gudang Utama CV Tani Makmur, Jl. Raya Persawahan No. 18, Subang',
      receive_terms: 'Segel tutup botol harus utuh',
      closed_short: false,
      close_reason: null,
      closed_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-11-29T08:00:00.000Z',
      updated_at: '2026-11-29T08:00:00.000Z',
    },
  ]

  const grns: GoodsReceipt[] = [
    {
      id: 'GRN-2026-015',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'GRN-2026-015',
      po_id: 'PO-2026-015',
      date: '2026-12-08',
      qty_received: 4,
      qty_rejected: 0,
      note: 'Lengkap normal',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-08T09:00:00.000Z',
      updated_at: '2026-12-08T09:00:00.000Z',
    },
    {
      id: 'GRN-2026-014',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'GRN-2026-014',
      po_id: 'PO-2026-014',
      date: '2026-12-07',
      qty_received: 9,
      qty_rejected: 1,
      note: '1 sak robek dikembalikan',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-07T09:00:00.000Z',
      updated_at: '2026-12-07T09:00:00.000Z',
    },
    {
      id: 'GRN-2026-013',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'GRN-2026-013',
      po_id: 'PO-2026-013',
      date: '2026-12-01',
      qty_received: 8,
      qty_rejected: 0,
      note: 'Segel utuh',
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T09:00:00.000Z',
    },
  ]

  const vendorInvoices: VendorInvoice[] = [
    {
      id: 'VINV-2026-015',
      workspace_id: ws,
      user_id: 'demo-user',
      po_id: 'PO-2026-015',
      invoice_number: 'INV-BS/26/12/041',
      date: '2026-12-10',
      qty_billed: 4,
      unit_price: 520000,
      shipping: 0,
      total_amount: 2080000,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-10T09:00:00.000Z',
      updated_at: '2026-12-10T09:00:00.000Z',
    },
    {
      id: 'VINV-2026-014',
      workspace_id: ws,
      user_id: 'demo-user',
      po_id: 'PO-2026-014',
      invoice_number: 'INV-AMN/26/12/088',
      date: '2026-12-09',
      qty_billed: 9,
      unit_price: 285000,
      shipping: 0,
      total_amount: 2565000,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-09T09:00:00.000Z',
      updated_at: '2026-12-09T09:00:00.000Z',
    },
    {
      id: 'VINV-2026-013',
      workspace_id: ws,
      user_id: 'demo-user',
      po_id: 'PO-2026-013',
      invoice_number: 'INV-SJ/26/12/019',
      date: '2026-12-03',
      qty_billed: 8,
      unit_price: 115000,
      shipping: 0,
      total_amount: 920000,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-03T09:00:00.000Z',
      updated_at: '2026-12-03T09:00:00.000Z',
    },
  ]

  const vendorPayments: VendorPayment[] = [
    {
      id: 'PAY-2026-014',
      workspace_id: ws,
      user_id: 'demo-user',
      number: 'PAY-2026-014',
      po_id: 'PO-2026-014',
      vendor_invoice_id: 'VINV-2026-014',
      transaction_id: 'btx-2',
      date: '2026-12-10',
      amount: 2565000,
      payment_method: 'transfer',
      note: null,
      voided_at: null,
      void_reason: null,
      created_at: '2026-12-10T10:00:00.000Z',
      updated_at: '2026-12-10T10:00:00.000Z',
    },
  ]

  const budgets: ProcurementBudget[] = [
    {
      id: 'BUD-1',
      workspace_id: ws,
      user_id: 'demo-user',
      category_name: 'Pupuk & Bibit',
      budget_amount: 6000000,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BUD-2',
      workspace_id: ws,
      user_id: 'demo-user',
      category_name: 'Alat Pertanian',
      budget_amount: 3000000,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'BUD-3',
      workspace_id: ws,
      user_id: 'demo-user',
      category_name: 'Pestisida & Obat',
      budget_amount: 1500000,
      created_at: ts,
      updated_at: ts,
    },
  ]

  return {
    vendors,
    items,
    vendorPrices,
    stockLedger,
    prs,
    quotes,
    pos,
    grns,
    vendorInvoices,
    vendorPayments,
    budgets,
  }
}

// ---------- In-memory reactive store ----------
type Listener = () => void
let workspaces: Workspace[] = initialWorkspaces()
let categories: Category[] = initialCategories()
let transactions: Transaction[] = initialTransactions()
let openings: Record<string, Record<string, number>> = initialOpenings()
let receipts: Receipt[] = initialReceipts()
let procurement: DemoProcurementState = initialDemoProcurement()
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
  procurement = initialDemoProcurement()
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
  let cleanPatch = patch
  if (patch.po_number_format !== undefined) {
    const check = validatePoNumberFormat(patch.po_number_format ?? '')
    if (!check.valid) {
      throw new Error(check.error ?? 'Format nomor PO tidak valid.')
    }
    cleanPatch = { ...patch, po_number_format: check.value }
  }
  const nowIso = new Date().toISOString()
  workspaces = workspaces.map((w) =>
    w.id === id ? { ...w, ...cleanPatch, updated_at: nowIso } : w,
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
  // Aturan 6.10: batal transaksi pembayaran PO membuat PO kembali siap dibayar
  procurement = {
    ...procurement,
    vendorPayments: procurement.vendorPayments.map((p) =>
      p.transaction_id === id && !p.voided_at
        ? {
            ...p,
            voided_at: nowIso,
            void_reason: `Transaksi dibatalkan: ${clean}`,
            updated_at: nowIso,
          }
        : p,
    ),
  }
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

  let cashReceived: number | null = null
  if (input.payment_method === 'cash' && input.cash_received != null) {
    const rounded = Math.round(Number(input.cash_received))
    if (!Number.isFinite(rounded) || rounded < 0) {
      throw new Error('Uang diterima tidak boleh negatif.')
    }
    if (input.status === 'paid' && rounded < totals.total) {
      throw new Error('Uang diterima kurang dari total nota.')
    }
    cashReceived = rounded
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
    cash_received: cashReceived,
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
          cash_received:
            x.cash_received != null && x.cash_received < totals.total
              ? null
              : (x.cash_received ?? null),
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

// ---------- Procurement (Fase 3 Demo) ----------
export function getDemoProcurement(workspaceId: string): DemoProcurementState {
  if (workspaceId !== DEMO_BUSINESS_WS_ID) {
    return {
      vendors: [],
      items: [],
      vendorPrices: [],
      stockLedger: [],
      prs: [],
      quotes: [],
      pos: [],
      grns: [],
      vendorInvoices: [],
      vendorPayments: [],
      budgets: [],
    }
  }
  return {
    vendors: procurement.vendors.map((v) => ({ ...v })),
    items: procurement.items.map((it) => ({ ...it })),
    vendorPrices: procurement.vendorPrices.map((vp) => ({
      ...vp,
      history: [...vp.history],
    })),
    stockLedger: procurement.stockLedger.map((s) => ({ ...s })),
    prs: [...procurement.prs],
    quotes: [...procurement.quotes],
    pos: [...procurement.pos],
    grns: [...procurement.grns],
    vendorInvoices: [...procurement.vendorInvoices],
    vendorPayments: [...procurement.vendorPayments],
    budgets: procurement.budgets.map((b) => ({ ...b })),
  }
}

export function demoCreateVendor(workspaceId: string, input: VendorInput): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Vendor hanya bisa dibuat di buku Bisnis.')
  }
  const name = input.name.trim()
  if (!name) throw new Error('Nama vendor wajib diisi.')
  const nowIso = new Date().toISOString()
  const id = uid()
  const created: Vendor = {
    id,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    name,
    specialty: input.specialty?.trim() || null,
    city: input.city?.trim() || null,
    phone: input.phone?.trim() || null,
    payment_term: input.payment_term.trim() || 'Net 14',
    archived_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = { ...procurement, vendors: [created, ...procurement.vendors] }
  emit()
  return id
}

export function demoUpdateVendor(vendorId: string, input: VendorInput): void {
  const name = input.name.trim()
  if (!name) throw new Error('Nama vendor wajib diisi.')
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    vendors: procurement.vendors.map((v) =>
      v.id === vendorId
        ? {
            ...v,
            name,
            specialty: input.specialty?.trim() || null,
            city: input.city?.trim() || null,
            phone: input.phone?.trim() || null,
            payment_term: input.payment_term.trim() || 'Net 14',
            updated_at: nowIso,
          }
        : v,
    ),
  }
  emit()
}

export function demoArchiveVendor(vendorId: string): void {
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    vendors: procurement.vendors.map((v) =>
      v.id === vendorId ? { ...v, archived_at: nowIso, updated_at: nowIso } : v,
    ),
  }
  emit()
}

export function demoRestoreVendor(vendorId: string): void {
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    vendors: procurement.vendors.map((v) =>
      v.id === vendorId ? { ...v, archived_at: null, updated_at: nowIso } : v,
    ),
  }
  emit()
}

export function demoUpsertVendorPrice(
  workspaceId: string,
  input: VendorPriceInput,
): string {
  const vendor = procurement.vendors.find(
    (v) => v.id === input.vendor_id && v.workspace_id === workspaceId,
  )
  const item = procurement.items.find(
    (it) => it.id === input.item_id && it.workspace_id === workspaceId,
  )
  if (!vendor || !item) {
    throw new Error('Vendor atau barang tidak ditemukan di buku ini.')
  }
  const unitPrice = Math.round(Number(input.unit_price))
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error('Harga satuan harus lebih dari 0.')
  }
  const shipping = Math.round(Number(input.shipping) || 0)
  if (!Number.isFinite(shipping) || shipping < 0) {
    throw new Error('Ongkir tidak boleh negatif.')
  }
  const leadDays = Math.max(1, Math.round(Number(input.lead_days) || 2))
  const effDate = input.effective_date?.trim()
  if (!effDate || !/^\d{4}-\d{2}-\d{2}$/.test(effDate)) {
    throw new Error('Tanggal berlaku wajib diisi.')
  }

  const nowIso = new Date().toISOString()
  const existing = procurement.vendorPrices.find(
    (vp) => vp.vendor_id === input.vendor_id && vp.item_id === input.item_id,
  )
  if (existing) {
    const nextHist = [
      ...existing.history,
      {
        unit_price: existing.unit_price,
        shipping: existing.shipping,
        lead_days: existing.lead_days,
        effective_date: existing.effective_date,
      },
    ]
    procurement = {
      ...procurement,
      vendorPrices: procurement.vendorPrices.map((vp) =>
        vp.id === existing.id
          ? {
              ...vp,
              unit_price: unitPrice,
              shipping,
              lead_days: leadDays,
              effective_date: effDate,
              history: nextHist,
              updated_at: nowIso,
            }
          : vp,
      ),
    }
    emit()
    return existing.id
  }

  const id = uid()
  const created: VendorPrice = {
    id,
    workspace_id: workspaceId,
    vendor_id: input.vendor_id,
    item_id: input.item_id,
    unit_price: unitPrice,
    shipping,
    lead_days: leadDays,
    effective_date: effDate,
    history: [],
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = {
    ...procurement,
    vendorPrices: [...procurement.vendorPrices, created],
  }
  emit()
  return id
}

export function demoCreateItem(workspaceId: string, input: ProcItemInput): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Barang hanya bisa dibuat di buku Bisnis.')
  }
  const name = input.name.trim()
  if (!name) throw new Error('Nama barang wajib diisi.')
  const refPrice = Math.round(Number(input.ref_price))
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    throw new Error('Harga acuan harus lebih dari 0.')
  }
  const stock = Math.round((Number(input.stock) || 0) * 100) / 100
  if (!Number.isFinite(stock) || stock < 0) {
    throw new Error('Stok awal tidak boleh negatif.')
  }
  const nowIso = new Date().toISOString()
  const id = uid()
  const created: ProcItem = {
    id,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    name,
    category_name: input.category_name.trim() || 'Operasional',
    expense_category_id: input.expense_category_id ?? null,
    unit: input.unit.trim() || 'unit',
    ref_price: refPrice,
    stock,
    archived_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  const ledgerNext =
    stock > 0
      ? [
          ...procurement.stockLedger,
          {
            id: uid(),
            workspace_id: workspaceId,
            item_id: id,
            date: todayISO(),
            delta: stock,
            stock_before: 0,
            stock_after: stock,
            ref_type: 'opening',
            ref_code: 'STOK-AWAL',
            note: 'Stok awal barang',
            created_at: nowIso,
          },
        ]
      : procurement.stockLedger

  procurement = {
    ...procurement,
    items: [created, ...procurement.items],
    stockLedger: ledgerNext,
  }
  emit()
  return id
}

export function demoUpdateItem(
  itemId: string,
  input: Omit<ProcItemInput, 'stock'>,
): void {
  const name = input.name.trim()
  if (!name) throw new Error('Nama barang wajib diisi.')
  const refPrice = Math.round(Number(input.ref_price))
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    throw new Error('Harga acuan harus lebih dari 0.')
  }
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === itemId
        ? {
            ...it,
            name,
            category_name: input.category_name.trim() || 'Operasional',
            expense_category_id: input.expense_category_id ?? null,
            unit: input.unit.trim() || 'unit',
            ref_price: refPrice,
            updated_at: nowIso,
          }
        : it,
    ),
  }
  emit()
}

export function demoArchiveItem(itemId: string): void {
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === itemId ? { ...it, archived_at: nowIso, updated_at: nowIso } : it,
    ),
  }
  emit()
}

export function demoRestoreItem(itemId: string): void {
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === itemId ? { ...it, archived_at: null, updated_at: nowIso } : it,
    ),
  }
  emit()
}

export function demoCreatePr(
  workspaceId: string,
  input: PurchaseRequestInput,
): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Permintaan hanya bisa dibuat di buku Bisnis.')
  }
  const item = procurement.items.find(
    (it) => it.id === input.item_id && it.workspace_id === workspaceId && !it.archived_at,
  )
  if (!item) throw new Error('Barang aktif tidak ditemukan.')
  const qty = Math.round(Number(input.qty) * 100) / 100
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Jumlah permintaan harus lebih dari 0.')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date?.trim() || '')) {
    throw new Error('Tanggal permintaan wajib diisi.')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.need_date?.trim() || '')) {
    throw new Error('Tanggal butuh wajib diisi.')
  }
  if (input.need_date.trim() < input.date.trim()) {
    throw new Error('Tanggal butuh tidak boleh sebelum tanggal permintaan.')
  }
  if (!input.requester.trim() || !input.approver.trim()) {
    throw new Error('Peminta dan penyetuju wajib diisi.')
  }

  const number = nextDemoProcNumber(
    procurement.prs.map((p) => p.number),
    'PR',
    input.date,
  )
  const nowIso = new Date().toISOString()
  const id = uid()
  const created: PurchaseRequest = {
    id,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    number,
    date: input.date.trim(),
    item_id: item.id,
    item_name: item.name,
    unit: item.unit,
    qty,
    ref_price: item.ref_price,
    need_date: input.need_date.trim(),
    requester: input.requester.trim(),
    approver: input.approver.trim(),
    note: input.note?.trim() || null,
    approval_status: 'pending',
    approval_note: null,
    approved_at: null,
    reason_non_cheapest: null,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = { ...procurement, prs: [created, ...procurement.prs] }
  emit()
  return id
}

export function demoSaveQuotes(
  prId: string,
  quotesInput: QuoteInput[],
  reasonNonCheapest: string | null,
): void {
  const pr = procurement.prs.find((p) => p.id === prId)
  if (!pr || pr.voided_at) throw new Error('Permintaan tidak ditemukan atau dibatalkan.')
  if (procurement.pos.some((po) => po.pr_id === prId && !po.voided_at)) {
    throw new Error('Penawaran terkunci karena PO sudah terbit.')
  }
  if (!quotesInput || quotesInput.length === 0) {
    throw new Error('Minimal satu vendor harus punya harga penawaran.')
  }

  const validRows = quotesInput.map((q) => {
    const v = procurement.vendors.find(
      (x) => x.id === q.vendor_id && x.workspace_id === pr.workspace_id,
    )
    if (!v) throw new Error('Vendor bukan milik buku ini.')
    const price = Math.round(Number(q.unit_price))
    if (!Number.isFinite(price) || price <= 0) {
      throw new Error('Harga satuan penawaran harus lebih dari 0.')
    }
    const ship = Math.max(0, Math.round(Number(q.shipping) || 0))
    return { q, v, price, ship }
  })

  const chosenRows = validRows.filter((r) => r.q.is_chosen)
  if (chosenRows.length !== 1) {
    throw new Error('Pilih tepat satu vendor pemenang.')
  }
  const minTotal = Math.min(
    ...validRows.map((r) => calcQuoteTotal(pr.qty, r.price, r.ship)),
  )
  const chosenTotal = calcQuoteTotal(
    pr.qty,
    chosenRows[0].price,
    chosenRows[0].ship,
  )
  const cleanReason = reasonNonCheapest?.trim() || ''
  if (chosenTotal > minTotal && !cleanReason) {
    throw new Error('Alasan wajib diisi bila tidak memilih total termurah.')
  }

  const nowIso = new Date().toISOString()
  const prevChosen = procurement.quotes.find(
    (x) => x.pr_id === prId && x.is_active && x.is_chosen,
  )
  const chosenChanged = hasChosenQuoteChanged(pr.qty, prevChosen, chosenRows[0].q)
  const shouldResetApproval =
    chosenChanged &&
    (pr.approval_status === 'approved' || pr.approval_status === 'rejected')

  const others = procurement.quotes.filter((x) => x.pr_id !== prId)
  const replaced: Quote[] = validRows.map(({ q, v, price, ship }) => ({
    id: uid(),
    workspace_id: pr.workspace_id,
    pr_id: prId,
    vendor_id: v.id,
    vendor_name: v.name,
    unit_price: price,
    shipping: ship,
    lead_days: Math.max(1, Math.round(Number(q.lead_days) || 2)),
    payment_term: q.payment_term || v.payment_term,
    source_date: q.source_date,
    is_modified: q.is_modified,
    is_chosen: q.is_chosen,
    is_active: true,
    created_at: nowIso,
    updated_at: nowIso,
  }))

  procurement = {
    ...procurement,
    quotes: [...others, ...replaced],
    prs: procurement.prs.map((p) =>
      p.id === prId
        ? {
            ...p,
            reason_non_cheapest: chosenTotal > minTotal ? cleanReason : null,
            approval_status: shouldResetApproval ? 'pending' : p.approval_status,
            approved_at: shouldResetApproval ? null : p.approved_at,
            approval_note: shouldResetApproval ? null : p.approval_note,
            updated_at: nowIso,
          }
        : p,
    ),
  }
  emit()
}

export function demoDecidePr(
  prId: string,
  decision: Extract<PrApprovalStatus, 'approved' | 'rejected'>,
  note?: string | null,
): void {
  const pr = procurement.prs.find((p) => p.id === prId)
  if (!pr || pr.voided_at) throw new Error('Permintaan tidak ditemukan.')
  if (procurement.pos.some((po) => po.pr_id === prId && !po.voided_at)) {
    throw new Error('Status persetujuan terkunci karena PO sudah terbit.')
  }
  if (
    decision === 'approved' &&
    !procurement.quotes.some((q) => q.pr_id === prId && q.is_active && q.is_chosen)
  ) {
    throw new Error('Pilih vendor di tahap Penawaran sebelum menyetujui.')
  }
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    prs: procurement.prs.map((p) =>
      p.id === prId
        ? {
            ...p,
            approval_status: decision,
            approval_note: note?.trim() || null,
            approved_at: nowIso,
            updated_at: nowIso,
          }
        : p,
    ),
  }
  emit()
}

export function demoIssuePo(prId: string, input: PurchaseOrderInput): string {
  const pr = procurement.prs.find((p) => p.id === prId)
  if (!pr || pr.voided_at) throw new Error('Permintaan tidak ditemukan.')

  // Idempoten: klik 2x tidak membuat PO kedua
  const existing = procurement.pos.find(
    (po) => po.pr_id === prId && !po.voided_at,
  )
  if (existing) return existing.id

  if (pr.approval_status !== 'approved') {
    throw new Error('Permintaan harus disetujui sebelum menerbitkan PO.')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date?.trim() || '')) {
    throw new Error('Tanggal PO wajib diisi.')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.eta_date?.trim() || '')) {
    throw new Error('Target tiba PO wajib diisi.')
  }
  if (input.eta_date.trim() < input.date.trim()) {
    throw new Error('Target tiba tidak boleh sebelum tanggal PO.')
  }

  const chosen = procurement.quotes.find(
    (q) => q.pr_id === prId && q.is_active && q.is_chosen,
  )
  if (!chosen) {
    throw new Error('Pilih vendor di tahap Penawaran sebelum menerbitkan PO.')
  }

  const ws = workspaces.find((w) => w.id === pr.workspace_id)
  const wsPos = procurement.pos.filter((p) => p.workspace_id === pr.workspace_id)
  const number = nextPoNumber(wsPos, input.date, ws?.po_number_format)
  const totalAmount = calcQuoteTotal(pr.qty, chosen.unit_price, chosen.shipping)
  const nowIso = new Date().toISOString()
  const id = uid()
  const created: PurchaseOrder = {
    id,
    workspace_id: pr.workspace_id,
    user_id: 'demo-user',
    number,
    pr_id: pr.id,
    quote_id: chosen.id,
    vendor_id: chosen.vendor_id,
    vendor_name: chosen.vendor_name,
    item_id: pr.item_id,
    item_name: pr.item_name,
    unit: pr.unit,
    qty_ordered: pr.qty,
    unit_price: chosen.unit_price,
    shipping: chosen.shipping,
    total_amount: totalAmount,
    payment_term: chosen.payment_term,
    date: input.date.trim(),
    eta_date: input.eta_date.trim(),
    ship_to: input.ship_to?.trim() || null,
    receive_terms: input.receive_terms?.trim() || null,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = { ...procurement, pos: [created, ...procurement.pos] }
  emit()
  return id
}

export function demoVoidPr(prId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  if (procurement.pos.some((po) => po.pr_id === prId && !po.voided_at)) {
    throw new Error('Batalkan PO terlebih dahulu sebelum membatalkan permintaan.')
  }
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    prs: procurement.prs.map((p) =>
      p.id === prId && !p.voided_at
        ? { ...p, voided_at: nowIso, void_reason: clean, updated_at: nowIso }
        : p,
    ),
  }
  emit()
}

export function demoVoidPo(poId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  if (procurement.grns.some((g) => g.po_id === poId && !g.voided_at)) {
    throw new Error(
      'Batalkan penerimaan barang terlebih dahulu sebelum membatalkan PO.',
    )
  }
  if (
    procurement.vendorInvoices.some((v) => v.po_id === poId && !v.voided_at)
  ) {
    throw new Error('PO sudah memiliki tagihan aktif.')
  }
  if (
    procurement.vendorPayments.some((p) => p.po_id === poId && !p.voided_at)
  ) {
    throw new Error(
      'Batalkan pembayaran terlebih dahulu sebelum membatalkan PO.',
    )
  }
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    pos: procurement.pos.map((po) =>
      po.id === poId && !po.voided_at
        ? { ...po, voided_at: nowIso, void_reason: clean, updated_at: nowIso }
        : po,
    ),
  }
  emit()
}

export function demoCreateGrn(poId: string, input: GoodsReceiptInput): string {
  const po = procurement.pos.find((p) => p.id === poId)
  if (!po) throw new Error('Pesanan tidak ditemukan.')

  const check = validateGrnInput(
    po,
    procurement.grns,
    procurement.vendorPayments,
    input,
  )
  if (!check.valid) {
    throw new Error(check.error ?? 'Data penerimaan tidak valid.')
  }

  const recv = Math.round((Number(input.qty_received) || 0) * 100) / 100
  const rej = Math.round((Number(input.qty_rejected) || 0) * 100) / 100
  const cleanDate = input.date.trim()
  const number = nextDemoProcNumber(
    procurement.grns.map((g) => g.number),
    'GRN',
    cleanDate,
  )
  const nowIso = new Date().toISOString()
  const id = uid()
  const created: GoodsReceipt = {
    id,
    workspace_id: po.workspace_id,
    user_id: 'demo-user',
    number,
    po_id: po.id,
    date: cleanDate,
    qty_received: recv,
    qty_rejected: rej,
    note: input.note?.trim() || null,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }

  let itemsNext = procurement.items
  let ledgerNext = procurement.stockLedger
  if (recv > 0) {
    const item = procurement.items.find(
      (it) => it.id === po.item_id && it.workspace_id === po.workspace_id,
    )
    if (item) {
      const before = Number(item.stock)
      const after = Math.round((before + recv) * 100) / 100
      itemsNext = procurement.items.map((it) =>
        it.id === item.id ? { ...it, stock: after, updated_at: nowIso } : it,
      )
      ledgerNext = [
        ...procurement.stockLedger,
        {
          id: uid(),
          workspace_id: po.workspace_id,
          item_id: item.id,
          date: cleanDate,
          delta: recv,
          stock_before: before,
          stock_after: after,
          ref_type: 'grn',
          ref_code: number,
          note: `Penerimaan ${po.number}`,
          created_at: nowIso,
        },
      ]
    }
  }

  procurement = {
    ...procurement,
    grns: [created, ...procurement.grns],
    items: itemsNext,
    stockLedger: ledgerNext,
  }
  emit()
  return id
}

export function demoVoidGrn(grnId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  const grn = procurement.grns.find((g) => g.id === grnId)
  if (!grn) throw new Error('Penerimaan tidak ditemukan.')
  if (grn.voided_at) return

  const po = procurement.pos.find((p) => p.id === grn.po_id)
  if (!po) throw new Error('Pesanan tidak ditemukan.')

  const check = canVoidGrn(po, procurement.vendorPayments)
  if (!check.allowed) {
    throw new Error(check.error ?? 'Penerimaan tidak dapat dibatalkan.')
  }

  const nowIso = new Date().toISOString()
  let itemsNext = procurement.items
  let ledgerNext = procurement.stockLedger
  if (grn.qty_received > 0) {
    const item = procurement.items.find(
      (it) => it.id === po.item_id && it.workspace_id === po.workspace_id,
    )
    if (item) {
      const before = Number(item.stock)
      const after = Math.max(
        0,
        Math.round((before - Number(grn.qty_received)) * 100) / 100,
      )
      const delta = Math.round((after - before) * 100) / 100
      itemsNext = procurement.items.map((it) =>
        it.id === item.id ? { ...it, stock: after, updated_at: nowIso } : it,
      )
      ledgerNext = [
        ...procurement.stockLedger,
        {
          id: uid(),
          workspace_id: po.workspace_id,
          item_id: item.id,
          date: todayISO(),
          delta,
          stock_before: before,
          stock_after: after,
          ref_type: 'grn_void',
          ref_code: grn.number,
          note: `Batal ${grn.number}: ${clean}`,
          created_at: nowIso,
        },
      ]
    }
  }

  procurement = {
    ...procurement,
    grns: procurement.grns.map((g) =>
      g.id === grnId
        ? { ...g, voided_at: nowIso, void_reason: clean, updated_at: nowIso }
        : g,
    ),
    items: itemsNext,
    stockLedger: ledgerNext,
  }
  emit()
}

export function demoClosePoShort(poId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan tutup sisa wajib diisi.')
  const po = procurement.pos.find((p) => p.id === poId)
  if (!po) throw new Error('Pesanan tidak ditemukan.')
  if (po.closed_short) return

  const check = canClosePoShort(po, procurement.grns)
  if (!check.allowed) {
    throw new Error(check.error ?? 'Tidak dapat menutup sisa PO.')
  }

  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    pos: procurement.pos.map((p) =>
      p.id === poId
        ? {
            ...p,
            closed_short: true,
            close_reason: clean,
            closed_at: nowIso,
            updated_at: nowIso,
          }
        : p,
    ),
  }
  emit()
}

export function demoSaveVendorInvoice(
  poId: string,
  input: VendorInvoiceInput,
): string {
  const po = procurement.pos.find((p) => p.id === poId)
  if (!po) throw new Error('Pesanan tidak ditemukan.')
  const activePayment =
    procurement.vendorPayments.find((p) => p.po_id === poId && !p.voided_at) ??
    null
  const existingInv =
    procurement.vendorInvoices.find((v) => v.po_id === poId && !v.voided_at) ??
    null

  const gate = canRecordVendorInvoice(
    po,
    procurement.grns,
    existingInv,
    activePayment,
  )
  if (!gate.allowed) {
    throw new Error(gate.error ?? 'Tagihan belum dapat dicatat.')
  }

  const invNo = input.invoice_number.trim()
  if (!invNo) throw new Error('Nomor tagihan vendor wajib diisi.')
  const cleanDate = input.date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Tanggal tagihan wajib diisi.')
  }
  const qty = Math.round((Number(input.qty_billed) || 0) * 100) / 100
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Jumlah ditagih harus lebih dari 0.')
  }
  const price = Math.round(Number(input.unit_price) || 0)
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Harga satuan tagihan harus lebih dari 0.')
  }
  const ship = Math.max(0, Math.round(Number(input.shipping) || 0))
  const total = calcQuoteTotal(qty, price, ship)
  const nowIso = new Date().toISOString()

  if (existingInv) {
    procurement = {
      ...procurement,
      vendorInvoices: procurement.vendorInvoices.map((v) =>
        v.id === existingInv.id
          ? {
              ...v,
              invoice_number: invNo,
              date: cleanDate,
              qty_billed: qty,
              unit_price: price,
              shipping: ship,
              total_amount: total,
              resolution: 'none',
              resolution_reason: null,
              resolved_at: null,
              updated_at: nowIso,
            }
          : v,
      ),
    }
    emit()
    return existingInv.id
  }

  const id = uid()
  const created: VendorInvoice = {
    id,
    workspace_id: po.workspace_id,
    user_id: 'demo-user',
    po_id: po.id,
    invoice_number: invNo,
    date: cleanDate,
    qty_billed: qty,
    unit_price: price,
    shipping: ship,
    total_amount: total,
    resolution: 'none',
    resolution_reason: null,
    resolved_at: null,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = {
    ...procurement,
    vendorInvoices: [created, ...procurement.vendorInvoices],
  }
  emit()
  return id
}

export function demoResolveVendorInvoice(
  invoiceId: string,
  resolution: Extract<
    VendorInvoiceResolution,
    'revision_requested' | 'approved_variance'
  >,
  reason: string,
): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan keputusan selisih wajib diisi.')
  const inv = procurement.vendorInvoices.find(
    (v) => v.id === invoiceId && !v.voided_at,
  )
  if (!inv) throw new Error('Tagihan vendor tidak ditemukan.')
  if (
    procurement.vendorPayments.some(
      (p) => p.po_id === inv.po_id && !p.voided_at,
    )
  ) {
    throw new Error('Tagihan sudah dibayar.')
  }
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    vendorInvoices: procurement.vendorInvoices.map((v) =>
      v.id === invoiceId
        ? {
            ...v,
            resolution,
            resolution_reason: clean,
            resolved_at: nowIso,
            updated_at: nowIso,
          }
        : v,
    ),
  }
  emit()
}

function findExpenseCategoryId(workspaceId: string, itemId: string): string | null {
  const item = procurement.items.find(
    (it) => it.id === itemId && it.workspace_id === workspaceId,
  )
  if (item?.expense_category_id) {
    const linked = categories.find(
      (c) =>
        c.id === item.expense_category_id &&
        (c.workspace_id ?? DEMO_PERSONAL_WS_ID) === workspaceId &&
        c.type === 'expense' &&
        !c.archived_at,
    )
    if (linked) return linked.id
  }
  const fallback = categories.find(
    (c) =>
      (c.workspace_id ?? DEMO_PERSONAL_WS_ID) === workspaceId &&
      c.type === 'expense' &&
      !c.archived_at,
  )
  return fallback?.id ?? null
}

export function demoPayVendorInvoice(
  poId: string,
  input: VendorPaymentInput,
): string {
  const po = procurement.pos.find((p) => p.id === poId)
  if (!po || po.voided_at) throw new Error('Pesanan tidak ditemukan.')

  // Idempoten: klik dua kali tidak menghasilkan pembayaran/transaksi ganda
  const existingPay = procurement.vendorPayments.find(
    (p) => p.po_id === poId && !p.voided_at,
  )
  if (existingPay) {
    if (!existingPay.transaction_id) return existingPay.id
    const txActive = transactions.some(
      (t) => t.id === existingPay.transaction_id && !t.voided_at,
    )
    if (txActive) return existingPay.id
  }

  const cleanDate = input.date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Tanggal pembayaran wajib diisi.')
  }
  const grnQty = getPoReceivedQty(po.id, procurement.grns)
  if (grnQty <= 0 || !isPoReceiveDone(po, procurement.grns)) {
    throw new Error('Penerimaan barang belum selesai.')
  }
  const inv = procurement.vendorInvoices.find(
    (v) => v.po_id === po.id && !v.voided_at,
  )
  if (!inv) throw new Error('Tagihan vendor belum dicatat.')

  const match = evaluateVendorInvoiceMatch(po, grnQty, inv)
  if (!match.matchOk) {
    throw new Error('Tagihan belum cocok atau masih menunggu revisi.')
  }

  const number = nextDemoProcNumber(
    procurement.vendorPayments.map((p) => p.number),
    'PAY',
    cleanDate,
  )
  const extraNote = input.note?.trim() || null
  const txNote = `Pembayaran ${po.number} (${inv.qty_billed} ${po.unit} ${po.item_name})${extraNote ? ` · ${extraNote}` : ''}`
  const txId = demoAddTransaction(
    {
      type: 'expense',
      amount: match.payableAmount,
      category_id: findExpenseCategoryId(po.workspace_id, po.item_id),
      note: txNote,
      date: cleanDate,
      counterparty: po.vendor_name,
      payment_method: input.payment_method,
    },
    po.workspace_id,
  )

  const nowIso = new Date().toISOString()
  const payId = uid()
  const created: VendorPayment = {
    id: payId,
    workspace_id: po.workspace_id,
    user_id: 'demo-user',
    number,
    po_id: po.id,
    vendor_invoice_id: inv.id,
    transaction_id: txId,
    date: cleanDate,
    amount: match.payableAmount,
    payment_method: input.payment_method,
    note: extraNote,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = {
    ...procurement,
    vendorPayments: [created, ...procurement.vendorPayments],
  }
  emit()
  return payId
}

export function demoVoidVendorPayment(paymentId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  const pay = procurement.vendorPayments.find((p) => p.id === paymentId)
  if (!pay) throw new Error('Pembayaran tidak ditemukan.')
  if (pay.voided_at) return

  const nowIso = new Date().toISOString()
  if (pay.transaction_id) {
    transactions = transactions.map((t) =>
      t.id === pay.transaction_id && !t.voided_at
        ? {
            ...t,
            voided_at: nowIso,
            void_reason: `Pembayaran ${pay.number} dibatalkan: ${clean}`,
          }
        : t,
    )
  }
  procurement = {
    ...procurement,
    vendorPayments: procurement.vendorPayments.map((p) =>
      p.id === paymentId
        ? { ...p, voided_at: nowIso, void_reason: clean, updated_at: nowIso }
        : p,
    ),
  }
  emit()
}

export function demoUpsertProcurementBudget(
  workspaceId: string,
  input: ProcurementBudgetInput,
): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Pagu pengadaan hanya berlaku di buku Bisnis.')
  }
  const cat = input.category_name.trim()
  if (!cat) throw new Error('Nama kategori anggaran wajib diisi.')
  const amount = Math.round(Number(input.budget_amount) || 0)
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('Pagu anggaran tidak boleh negatif.')
  }

  const nowIso = new Date().toISOString()
  const existing = procurement.budgets.find(
    (b) => b.workspace_id === workspaceId && b.category_name === cat,
  )
  if (existing) {
    procurement = {
      ...procurement,
      budgets: procurement.budgets.map((b) =>
        b.id === existing.id
          ? { ...b, budget_amount: amount, updated_at: nowIso }
          : b,
      ),
    }
    emit()
    return existing.id
  }

  const id = uid()
  const created: ProcurementBudget = {
    id,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    category_name: cat,
    budget_amount: amount,
    created_at: nowIso,
    updated_at: nowIso,
  }
  procurement = {
    ...procurement,
    budgets: [...procurement.budgets, created],
  }
  emit()
  return id
}

export type { WorkspaceKind, DocType }
