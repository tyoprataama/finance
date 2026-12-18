// ============================================================
// Mode Demo — melihat & mencoba UI TANPA login / tanpa Supabase.
// Data buku Pribadi & Bisnis (PT Tani Makmur Sejahtera, Kediri) dibuat
// secara dinamis 12 bulan ke belakang dari hari ini (khusus Mode Demo).
// Semua perubahan hanya di memori tab ini dan kembali ke data awal saat reset.
// ============================================================
import type {
  Category,
  CategoryInput,
  Currency,
  DocType,
  GoodsReceipt,
  GoodsReceiptInput,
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
  ReceiptItem,
  StockLedgerEntry,
  StockMovement,
  StockOpnameInput,
  StockOutInput,
  StockOutReason,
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
import { shiftDateISO, todayISO } from '@/utils/format'
import { calculateReceiptTotals, nextDemoReceiptNumber } from '@/utils/receipt'
import {
  calcUnitCost,
  checkReceiptStock,
  replayAvgCost,
  sumLinkedQty,
} from '@/utils/stock'
import {
  DEFAULT_COUNTRY,
  buildPriceFields,
  currencyOf,
  formatMoney,
  formatRate,
  isForeign,
  roundRate,
  type PriceFields,
} from '@/utils/currency'
import {
  DEFAULT_PO_NUMBER_FORMAT,
  calcOrderTotal,
  calcPaymentAmount,
  canClosePoShort,
  canRecordVendorInvoice,
  canVoidGrn,
  canVoidStockMovement,
  evaluateVendorInvoiceMatch,
  findDuplicateVendorInvoice,
  formatStockOutReason,
  getPoReceivedQty,
  hasChosenQuoteChanged,
  isPoReceiveDone,
  isSamePersonName,
  nextDemoProcNumber,
  nextPoNumber,
  validateGrnInput,
  validatePoNumberFormat,
  validatePrDecision,
  validateStockOpnameInput,
  validateStockOutInput,
  validateVendorInput,
} from '@/utils/procurement'

const DEMO_KEY = 'keuanganku-demo'
export const DEMO_PERSONAL_WS_ID = 'demo-personal'
export const DEMO_BUSINESS_WS_ID = 'demo-business'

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

// ---------- Helper Tanggal Dinamis (12 Bulan ke Belakang) ----------
function parseIsoParts(iso: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim())
  if (!m) {
    const fallback = todayISO()
    return {
      year: Number(fallback.slice(0, 4)),
      month: Number(fallback.slice(5, 7)),
      day: Number(fallback.slice(8, 10)),
    }
  }
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
}

// Pengali naik-turun yang tetap (bukan acak) supaya grafik demo tidak datar
// tetapi isinya selalu sama setiap dimuat. Hasil 0,55–1,65.
function wobble(m: number, seed: number): number {
  const x = Math.sin(m * 12.9898 + seed * 78.233) * 43758.5453
  return 0.55 + (x - Math.floor(x)) * 1.1
}

function vary(base: number, m: number, seed: number): number {
  return Math.round((base * wobble(m, seed)) / 5000) * 5000
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

function ymFromRef(
  refISO: string,
  monthsAgo: number,
): { year: number; month: number; key: string } {
  const { year, month } = parseIsoParts(refISO)
  const d = new Date(year, month - 1 - monthsAgo, 1)
  const y = d.getFullYear()
  const m = d.getMonth() + 1
  return { year: y, month: m, key: `${y}-${String(m).padStart(2, '0')}` }
}

function monthDate(
  refISO: string,
  monthsAgo: number,
  preferredDay: number,
): string {
  const { day: refDay } = parseIsoParts(refISO)
  const { year, month, key } = ymFromRef(refISO, monthsAgo)
  const maxDay = daysInMonth(year, month)
  const cap = monthsAgo === 0 ? Math.min(maxDay, refDay) : maxDay
  const clamped = Math.max(1, Math.min(preferredDay, cap))
  return `${key}-${String(clamped).padStart(2, '0')}`
}

interface DemoProcurementState {
  vendors: Vendor[]
  items: ProcItem[]
  vendorPrices: VendorPrice[]
  stockLedger: StockLedgerEntry[]
  stockMovements: StockMovement[]
  prs: PurchaseRequest[]
  quotes: Quote[]
  pos: PurchaseOrder[]
  grns: GoodsReceipt[]
  vendorInvoices: VendorInvoice[]
  vendorPayments: VendorPayment[]
  budgets: ProcurementBudget[]
}

interface DemoDataset {
  workspaces: Workspace[]
  categories: Category[]
  transactions: Transaction[]
  openings: Record<string, Record<string, number>>
  receipts: Receipt[]
  procurement: DemoProcurementState
}

/** Sama dengan catatan transaksi di finance_pay_vendor_invoice (Migrasi 10). */
function paymentNote(
  detail: string,
  currency: Currency,
  totalFx: number,
  rate: number | null,
): string {
  const fx = rate ? ` · ${formatMoney(totalFx, currency)} x kurs ${formatRate(rate).slice(2)}` : ''
  return `Pembayaran ${detail}${fx}`
}

function buildDemoDataset(referenceDateISO: string = todayISO()): DemoDataset {
  const ref = /^\d{4}-\d{2}-\d{2}$/.test((referenceDateISO || '').trim())
    ? referenceDateISO.trim()
    : todayISO()
  const yyyy = ref.slice(0, 4)
  const baseTs = `${monthDate(ref, 11, 1)}T08:00:00.000Z`
  const curTs = `${monthDate(ref, 0, 1)}T08:00:00.000Z`
  const voidTs = `${ref}T11:30:00.000Z`
  const bizShipTo =
    'Gudang Utama PT Tani Makmur Sejahtera, Jl. Raya Pare - Kediri No. 48, Kab. Kediri'

  const workspaces: Workspace[] = [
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
      created_at: baseTs,
      updated_at: baseTs,
    },
    {
      id: DEMO_BUSINESS_WS_ID,
      owner_id: 'demo-user',
      kind: 'business',
      name: 'PT Tani Makmur Sejahtera',
      business_type: 'Perdagangan & Sarana Pertanian',
      address: 'Jl. Raya Pare - Kediri No. 48, Kec. Ngasem, Kab. Kediri, Jawa Timur',
      phone: '0354-000-8421',
      receipt_footer:
        'Terima kasih telah berbelanja di PT Tani Makmur Sejahtera (Kediri). Simpan nota sebagai bukti transaksi.',
      receipt_paper: 80,
      logo_url: null,
      legal_name: 'PT Tani Makmur Sejahtera',
      tax_id: '01.234.567.8-655.000',
      bank_name: 'Bank Jatim KC Kediri',
      bank_account_no: '0034-01-009876-53-1',
      bank_account_name: 'PT Tani Makmur Sejahtera',
      signatory_name: 'Budi Santoso',
      signatory_title: 'Direktur Operasional',
      default_doc_type: 'invoice',
      is_pkp: false,
      po_number_format: DEFAULT_PO_NUMBER_FORMAT,
      archived_at: null,
      created_at: baseTs,
      updated_at: baseTs,
    },
  ]

  // 13 kategori Pribadi (4 pemasukan + 8 pengeluaran aktif + 1 pengeluaran arsip)
  const personalCatSpecs: Array<
    [string, string, 'income' | 'expense', string, string | null]
  > = [
    ['dc1', 'Gaji', 'income', '#46A171', null],
    ['dc2', 'Freelance', 'income', '#5E9FE8', null],
    ['dc3', 'Bonus', 'income', '#4FB9C9', null],
    ['dc4', 'Investasi', 'income', '#2783DE', null],
    ['dc5', 'Makan', 'expense', '#DE9255', null],
    ['dc6', 'Transport', 'expense', '#EAC26B', null],
    ['dc7', 'Belanja', 'expense', '#BF8EDA', null],
    ['dc8', 'Hiburan', 'expense', '#DF84A8', null],
    ['dc9', 'Tagihan', 'expense', '#E56458', null],
    ['dc10', 'Kesehatan', 'expense', '#4EA89B', null],
    ['dc11', 'Kos', 'expense', '#8C6D46', null],
    ['dc12', 'Lain-lain', 'expense', '#6B7280', null],
    [
      'dc13',
      'Langganan Lama',
      'expense',
      '#9CA3AF',
      `${monthDate(ref, 2, 1)}T00:00:00.000Z`,
    ],
  ]

  const bizCatSpecs: Array<[string, string, 'income' | 'expense', string]> = [
    ['b-hasil', 'Penjualan Hasil Tani', 'income', '#0f6b59'],
    ['b-sarana', 'Penjualan Sarana Tani', 'income', '#0068c7'],
    ['b-jasa', 'Jasa Olah Lahan', 'income', '#1a7a8c'],
    ['b-pupuk', 'Pupuk & Bibit', 'expense', '#a83825'],
    ['b-pest', 'Pestisida & Obat', 'expense', '#9e5a04'],
    ['b-alat', 'Alat Pertanian', 'expense', '#6846c6'],
    ['b-gaji', 'Gaji Karyawan', 'expense', '#a8396e'],
    ['b-ops', 'Operasional & Solar', 'expense', '#5c5854'],
  ]

  const categories: Category[] = [
    ...personalCatSpecs.map(([id, name, type, color, archived_at], idx) => ({
      id,
      user_id: 'demo-user',
      workspace_id: DEMO_PERSONAL_WS_ID,
      name,
      type,
      color,
      icon: null,
      archived_at,
      created_at: new Date(Date.UTC(2025, 0, 1, 0, idx)).toISOString(),
    })),
    ...bizCatSpecs.map(([id, name, type, color], idx) => ({
      id,
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      name,
      type,
      color,
      icon: null,
      archived_at: null,
      created_at: new Date(Date.UTC(2025, 0, 1, 1, idx)).toISOString(),
    })),
  ]

  // ---------- Transaksi Buku Pribadi (12 bulan ke belakang s.d. hari ini) ----------
  const personalTx: Transaction[] = []
  let pSeq = 1
  const addPersonalTx = (
    monthsAgo: number,
    day: number,
    type: 'income' | 'expense',
    category_id: string,
    amount: number,
    note: string,
    voidInfo?: { voided_at: string; void_reason: string },
  ) => {
    const date = monthDate(ref, monthsAgo, day)
    const idx = pSeq++
    personalTx.push({
      id: `ptx-${idx}`,
      user_id: 'demo-user',
      workspace_id: DEMO_PERSONAL_WS_ID,
      category_id,
      type,
      amount,
      note,
      date,
      counterparty: null,
      payment_method: null,
      voided_at: voidInfo?.voided_at ?? null,
      void_reason: voidInfo?.void_reason ?? null,
      created_at: `${date}T${String(8 + (idx % 10)).padStart(2, '0')}:00:00.000Z`,
    })
  }

  for (let m = 11; m >= 0; m--) {
    // Wajib ada tiap bulan: gaji, kos, makan, transport, tagihan, hiburan, lain-lain
    addPersonalTx(m, 1, 'income', 'dc1', 6800000, 'Gaji bulanan')
    addPersonalTx(m, 2, 'expense', 'dc11', 1250000, 'Sewa kos bulanan')
    addPersonalTx(m, 4, 'expense', 'dc9', vary(440000, m, 1), 'Listrik, air & internet')
    addPersonalTx(m, 6, 'expense', 'dc5', vary(400000, m, 2), 'Belanja makan & sembako')
    addPersonalTx(m, 9, 'expense', 'dc6', vary(200000, m, 3), 'BBM & parkir harian')
    addPersonalTx(m, 12, 'expense', 'dc8', vary(200000, m, 4), 'Nonton & ngopi akhir pekan')
    addPersonalTx(m, 15, 'expense', 'dc5', vary(310000, m, 5), 'Makan siang kerja & lauk')
    addPersonalTx(m, 18, 'expense', 'dc12', vary(140000, m, 6), 'Perlengkapan harian & lain-lain')
    addPersonalTx(m, 14, 'expense', 'dc7', vary(360000, m, 7), 'Belanja kebutuhan rumah')
    addPersonalTx(m, 20, 'income', 'dc4', vary(275000, m, 8), 'Imbal hasil reksa dana')

    // Kategori tambahan tidak tiap bulan, agar terasa alami
    if (wobble(m, 9) > 0.8) {
      addPersonalTx(m, 11, 'income', 'dc2', vary(1200000, m, 10), 'Proyek desain & laporan')
    }
    if (m % 3 !== 1) {
      addPersonalTx(m, 13, 'expense', 'dc10', vary(230000, m, 11), 'Vitamin & periksa rutin')
    }
    if (m === 6 || m === 0) {
      addPersonalTx(m, 7, 'income', 'dc3', 1200000, 'Bonus kinerja kuartalan')
    }
    if (m === 10 || m === 5) {
      addPersonalTx(m, 8, 'expense', 'dc13', 99000, 'Paket streaming lama (arsip)')
    }
  }
  // 1 transaksi batal di bulan berjalan
  addPersonalTx(0, 5, 'expense', 'dc7', 450000, 'Belanja elektronik (ganda)', {
    voided_at: voidTs,
    void_reason: 'Salah catat nominal ganda',
  })

  // ---------- Struk & Invoice Bisnis (Kediri & sekitarnya) ----------
  const mkReceiptItem = (
    receipt_id: string,
    idx: number,
    name: string,
    unit: string,
    qty: number,
    unit_price: number,
    item_id: string | null = null,
  ): ReceiptItem => ({
    id: `${receipt_id}-i${idx + 1}`,
    receipt_id,
    position: idx,
    name,
    unit,
    qty,
    unit_price,
    item_id,
  })

  const dInvPaid = monthDate(ref, 0, 3)
  const dQrisPaid = monthDate(ref, 0, 5)
  const dStrukUnpaid = monthDate(ref, 0, 7)
  const dCashChange = monthDate(ref, 0, 9)
  const dVoidedRec = monthDate(ref, 0, 10)
  const dInvUnpaid = monthDate(ref, 0, 11)

  const usedRecNumbers: string[] = []
  const nextSeedRecNo = (dateISO: string, docType: 'receipt' | 'invoice') => {
    const num = nextDemoReceiptNumber(usedRecNumbers, dateISO, docType)
    usedRecNumbers.push(num)
    return num
  }

  // Penjualan 2 bulan ke belakang, supaya pemakaian harian punya catatan lebih dari 30 hari
  const pastSales = [
    {
      id: 'rec-past-1',
      date: monthDate(ref, 2, 10),
      customer: 'Gapoktan Makmur Ngasem',
      method: 'cash' as const,
      discount: 0,
      items: [
        mkReceiptItem('rec-past-1', 0, 'Pupuk Urea 50 kg', 'sak', 10, 315000, 'BRG-01'),
        mkReceiptItem('rec-past-1', 1, 'Pestisida Organik 1 L', 'botol', 6, 130000, 'BRG-04'),
      ],
    },
    {
      id: 'rec-past-2',
      date: monthDate(ref, 1, 6),
      customer: 'Kios Tani Sumber Rejeki Blitar',
      method: 'qris' as const,
      discount: 0,
      items: [
        mkReceiptItem('rec-past-2', 0, 'Pupuk NPK Phonska 50 kg', 'sak', 8, 360000, 'BRG-02'),
        mkReceiptItem('rec-past-2', 1, 'Bibit Padi Inpari 32 (5 kg)', 'pack', 10, 85000, 'BRG-03'),
      ],
    },
    {
      id: 'rec-past-3',
      date: monthDate(ref, 1, 20),
      customer: 'Pak Hendra (Ngasem, Kediri)',
      method: 'transfer' as const,
      discount: 50000,
      items: [
        mkReceiptItem('rec-past-3', 0, 'Pupuk Urea 50 kg', 'sak', 8, 315000, 'BRG-01'),
        mkReceiptItem('rec-past-3', 1, 'Sprayer Elektrik 16 L', 'unit', 2, 650000, 'BRG-05'),
        mkReceiptItem('rec-past-3', 2, 'Ongkos kirim Ngasem', 'kali', 1, 50000),
      ],
    },
  ].map((sale) => ({
    ...sale,
    number: nextSeedRecNo(sale.date, 'receipt'),
    total: calculateReceiptTotals(sale.items, sale.discount, 0, 'receipt').total,
  }))

  const invPaidNo = nextSeedRecNo(dInvPaid, 'invoice')
  const invUnpaidNo = nextSeedRecNo(dInvUnpaid, 'invoice')
  const qrisPaidNo = nextSeedRecNo(dQrisPaid, 'receipt')
  const strukUnpaidNo = nextSeedRecNo(dStrukUnpaid, 'receipt')
  const cashChangeNo = nextSeedRecNo(dCashChange, 'receipt')
  const voidedRecNo = nextSeedRecNo(dVoidedRec, 'receipt')

  const invPaidItems = [
    mkReceiptItem('rec-inv-paid', 0, 'Beras Medium Hasil Panen (50 kg)', 'karung', 7, 600000),
  ]
  const qrisPaidItems = [
    mkReceiptItem('rec-qris-paid', 0, 'Pupuk NPK Phonska 50 kg', 'sak', 3, 360000, 'BRG-02'),
  ]
  const cashChangeItems = [
    mkReceiptItem('rec-cash-change', 0, 'Bibit Padi Inpari 32 (5 kg)', 'pack', 8, 85000, 'BRG-03'),
    mkReceiptItem('rec-cash-change', 1, 'Pestisida Organik 1 L', 'botol', 3, 130000, 'BRG-04'),
  ]
  const voidedRecItems = [
    mkReceiptItem('rec-voided', 0, 'Pestisida Organik 1 L', 'botol', 4, 130000, 'BRG-04'),
  ]

  const invPaidTotal = calculateReceiptTotals(invPaidItems, 0, 0, 'invoice').total
  const qrisPaidTotal = calculateReceiptTotals(qrisPaidItems, 0, 0, 'receipt').total
  const cashChangeTotal = calculateReceiptTotals(cashChangeItems, 0, 0, 'receipt').total
  const voidedRecTotal = calculateReceiptTotals(voidedRecItems, 0, 0, 'receipt').total

  const receipts: Receipt[] = [
    {
      id: 'rec-inv-unpaid',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'invoice',
      number: invUnpaidNo,
      date: dInvUnpaid,
      customer_name: 'Kelompok Tani Harapan Pare',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 100000,
      tax_rate: 0,
      cash_received: null,
      due_date: shiftDateISO(dInvUnpaid, 14),
      customer_address: 'Jl. Pb Sudirman No. 12, Kec. Pare, Kab. Kediri',
      customer_tax_id: '02.555.111.2-655.000',
      note: 'Jatuh tempo 14 hari',
      transaction_id: null,
      paid_at: null,
      voided_at: null,
      void_reason: null,
      created_at: `${dInvUnpaid}T09:00:00.000Z`,
      updated_at: `${dInvUnpaid}T09:00:00.000Z`,
      items: [
        mkReceiptItem('rec-inv-unpaid', 0, 'Sprayer Elektrik 16 L', 'unit', 2, 650000, 'BRG-05'),
        mkReceiptItem('rec-inv-unpaid', 1, 'Cangkul Baja Gagang Kayu', 'unit', 3, 110000, 'BRG-06'),
      ],
    },
    {
      id: 'rec-voided',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: voidedRecNo,
      date: dVoidedRec,
      customer_name: 'UD Berkah Panen Tulungagung',
      payment_method: 'cash',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      cash_received: 550000,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: null,
      transaction_id: 'btx-rec-void',
      paid_at: `${dVoidedRec}T09:30:00.000Z`,
      voided_at: voidTs,
      void_reason: 'Salah input nama pembeli',
      created_at: `${dVoidedRec}T09:30:00.000Z`,
      updated_at: voidTs,
      items: voidedRecItems,
    },
    {
      id: 'rec-cash-change',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: cashChangeNo,
      date: dCashChange,
      customer_name: 'Pak Hendra (Ngasem, Kediri)',
      payment_method: 'cash',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      cash_received: 1100000,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: 'Pembayaran tunai di toko',
      transaction_id: 'btx-rec-cash',
      paid_at: `${dCashChange}T10:00:00.000Z`,
      voided_at: null,
      void_reason: null,
      created_at: `${dCashChange}T10:00:00.000Z`,
      updated_at: `${dCashChange}T10:00:00.000Z`,
      items: cashChangeItems,
    },
    {
      id: 'rec-struk-unpaid',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: strukUnpaidNo,
      date: dStrukUnpaid,
      customer_name: 'Bu Wati (Kios Tani Nganjuk)',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 0,
      tax_rate: 0,
      cash_received: null,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: 'Menunggu konfirmasi transfer',
      transaction_id: null,
      paid_at: null,
      voided_at: null,
      void_reason: null,
      created_at: `${dStrukUnpaid}T10:00:00.000Z`,
      updated_at: `${dStrukUnpaid}T10:00:00.000Z`,
      items: [
        mkReceiptItem('rec-struk-unpaid', 0, 'Cangkul Baja Gagang Kayu', 'unit', 5, 110000, 'BRG-06'),
      ],
    },
    {
      id: 'rec-qris-paid',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'receipt',
      number: qrisPaidNo,
      date: dQrisPaid,
      customer_name: 'Pelanggan Umum Kediri',
      payment_method: 'qris',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      cash_received: null,
      due_date: null,
      customer_address: null,
      customer_tax_id: null,
      note: null,
      transaction_id: 'btx-rec-qris',
      paid_at: `${dQrisPaid}T10:00:00.000Z`,
      voided_at: null,
      void_reason: null,
      created_at: `${dQrisPaid}T10:00:00.000Z`,
      updated_at: `${dQrisPaid}T10:00:00.000Z`,
      items: qrisPaidItems,
    },
    {
      id: 'rec-inv-paid',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      doc_type: 'invoice',
      number: invPaidNo,
      date: dInvPaid,
      customer_name: 'Koperasi Agribisnis Brantas',
      payment_method: 'transfer',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      cash_received: null,
      due_date: shiftDateISO(dInvPaid, 14),
      customer_address: 'Jl. Dhoho No. 24, Kota Kediri',
      customer_tax_id: '03.412.888.1-622.000',
      note: null,
      transaction_id: 'btx-rec-inv-paid',
      paid_at: `${dInvPaid}T10:00:00.000Z`,
      voided_at: null,
      void_reason: null,
      created_at: `${dInvPaid}T10:00:00.000Z`,
      updated_at: `${dInvPaid}T10:00:00.000Z`,
      items: invPaidItems,
    },
    ...pastSales.map(
      (sale): Receipt => ({
        id: sale.id,
        workspace_id: DEMO_BUSINESS_WS_ID,
        user_id: 'demo-user',
        doc_type: 'receipt',
        number: sale.number,
        date: sale.date,
        customer_name: sale.customer,
        payment_method: sale.method,
        status: 'paid',
        discount: sale.discount,
        tax_rate: 0,
        cash_received: null,
        due_date: null,
        customer_address: null,
        customer_tax_id: null,
        note: null,
        transaction_id: `btx-${sale.id}`,
        paid_at: `${sale.date}T10:00:00.000Z`,
        voided_at: null,
        void_reason: null,
        created_at: `${sale.date}T10:00:00.000Z`,
        updated_at: `${sale.date}T10:00:00.000Z`,
        items: sale.items,
      }),
    ),
  ]

  // ---------- Vendor (4 lokal aktif + 1 arsip + 1 luar negeri) ----------
  const vendors: Vendor[] = [
    {
      id: 'V-01',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'PT Agro Mandiri Kediri',
      specialty: 'Pupuk & Bibit',
      city: 'Kediri',
      phone: '0354-000-8812',
      payment_term: 'Net 14',
      archived_at: null,
      created_at: baseTs,
      updated_at: baseTs,
    },
    {
      id: 'V-02',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Toko Pupuk Subur Nganjuk',
      specialty: 'Pupuk & Pestisida',
      city: 'Nganjuk',
      phone: '0358-000-4410',
      payment_term: 'Net 7',
      archived_at: null,
      created_at: baseTs,
      updated_at: baseTs,
    },
    {
      id: 'V-03',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'PT Tani Lestari Tulungagung',
      specialty: 'Pupuk, Bibit & Alat',
      city: 'Tulungagung',
      phone: '0355-000-9901',
      payment_term: 'Net 30',
      archived_at: null,
      created_at: baseTs,
      updated_at: baseTs,
    },
    {
      id: 'V-04',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'UD Benih Sejahtera Jombang',
      specialty: 'Bibit & Alat',
      city: 'Jombang',
      phone: '0321-000-2219',
      payment_term: 'Net 7',
      archived_at: null,
      created_at: baseTs,
      updated_at: baseTs,
    },
    {
      id: 'V-05',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'UD Mitra Tani Blitar',
      specialty: 'Alat Pertanian',
      city: 'Blitar',
      phone: '0342-000-7731',
      payment_term: 'Net 14',
      archived_at: `${monthDate(ref, 1, 15)}T09:00:00.000Z`,
      created_at: baseTs,
      updated_at: baseTs,
    },
    {
      id: 'V-06',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Taizhou Greenfield Sprayer Co., Ltd.',
      specialty: 'Alat Semprot',
      city: 'Taizhou',
      country: 'Tiongkok',
      currency: 'USD',
      phone: '+86 576-0000-8816',
      payment_term: 'Net 30',
      archived_at: null,
      created_at: baseTs,
      updated_at: baseTs,
    },
  ]

  // ---------- Barang (6 aktif + 1 arsip; stok akhir dihitung dari ledger kronologis) ----------
  const items: ProcItem[] = [
    {
      id: 'BRG-01',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Pupuk Urea 50 kg',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'sak',
      ref_price: 295000,
      stock: 0,
      min_stock: 10,
      archived_at: null,
      created_at: baseTs,
      updated_at: curTs,
    },
    {
      id: 'BRG-02',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Pupuk NPK Phonska 50 kg',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'sak',
      ref_price: 340000,
      stock: 0,
      min_stock: 10,
      archived_at: null,
      created_at: baseTs,
      updated_at: curTs,
    },
    {
      id: 'BRG-03',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Bibit Padi Inpari 32 (5 kg)',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'pack',
      ref_price: 75000,
      stock: 0,
      min_stock: 15,
      archived_at: null,
      created_at: baseTs,
      updated_at: curTs,
    },
    {
      id: 'BRG-04',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Pestisida Organik 1 L',
      category_name: 'Pestisida & Obat',
      expense_category_id: 'b-pest',
      unit: 'botol',
      ref_price: 115000,
      stock: 0,
      min_stock: 10,
      archived_at: null,
      created_at: baseTs,
      updated_at: curTs,
    },
    {
      id: 'BRG-05',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Sprayer Elektrik 16 L',
      category_name: 'Alat Pertanian',
      expense_category_id: 'b-alat',
      unit: 'unit',
      ref_price: 540000,
      stock: 0,
      min_stock: 5,
      archived_at: null,
      created_at: baseTs,
      updated_at: curTs,
    },
    {
      id: 'BRG-06',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Cangkul Baja Gagang Kayu',
      category_name: 'Alat Pertanian',
      expense_category_id: 'b-alat',
      unit: 'unit',
      ref_price: 85000,
      stock: 0,
      min_stock: 0,
      archived_at: null,
      created_at: baseTs,
      updated_at: curTs,
    },
    {
      id: 'BRG-07',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      name: 'Sabit Baja Karbon (Model Lama)',
      category_name: 'Alat Pertanian',
      expense_category_id: 'b-alat',
      unit: 'unit',
      ref_price: 65000,
      stock: 0,
      min_stock: 0,
      archived_at: `${monthDate(ref, 1, 20)}T09:00:00.000Z`,
      created_at: baseTs,
      updated_at: curTs,
    },
  ]

  // ---------- Daftar Harga Vendor (dengan riwayat harga) ----------
  const vpDate1 = monthDate(ref, 1, 5)
  const vpDate2 = monthDate(ref, 1, 18)
  const vpOldDate = monthDate(ref, 3, 10)
  const mkVp = (
    id: string,
    vendor_id: string,
    item_id: string,
    unit_price: number,
    shipping: number,
    lead_days: number,
    effective_date: string,
    history: VendorPrice['history'] = [],
  ): VendorPrice => ({
    id,
    workspace_id: DEMO_BUSINESS_WS_ID,
    vendor_id,
    item_id,
    unit_price,
    shipping,
    lead_days,
    effective_date,
    history,
    created_at: baseTs,
    updated_at: curTs,
  })

  // Vendor luar negeri: USD 26,50/unit + ongkir USD 45 pada kurs penawaran 16.237
  const fxPrice = buildPriceFields('USD', 26.5, 45, 16237)

  // V-03 sengaja belum punya harga untuk BRG-02 agar contoh kolom kosong terlihat
  const vendorPrices: VendorPrice[] = [
    mkVp('VP-1', 'V-01', 'BRG-01', 285000, 0, 2, vpDate2, [
      { unit_price: 292000, shipping: 0, lead_days: 2, effective_date: vpOldDate },
    ]),
    mkVp('VP-2', 'V-01', 'BRG-02', 335000, 0, 2, vpDate2),
    mkVp('VP-3', 'V-01', 'BRG-03', 72000, 15000, 2, vpDate2),
    mkVp('VP-4', 'V-01', 'BRG-04', 115000, 0, 3, vpDate1),
    mkVp('VP-5', 'V-02', 'BRG-01', 295000, 50000, 3, vpDate1),
    mkVp('VP-6', 'V-02', 'BRG-02', 340000, 0, 3, vpDate1),
    mkVp('VP-7', 'V-02', 'BRG-04', 110000, 0, 2, vpDate2, [
      { unit_price: 112000, shipping: 0, lead_days: 2, effective_date: vpOldDate },
    ]),
    mkVp('VP-8', 'V-02', 'BRG-06', 84000, 10000, 2, vpDate1),
    mkVp('VP-9', 'V-03', 'BRG-01', 310000, 0, 4, vpDate1),
    mkVp('VP-10', 'V-03', 'BRG-05', 545000, 25000, 5, vpDate1),
    mkVp('VP-11', 'V-03', 'BRG-06', 80000, 0, 3, vpDate2),
    mkVp('VP-12', 'V-04', 'BRG-03', 70000, 20000, 3, vpDate2),
    mkVp('VP-13', 'V-04', 'BRG-05', 520000, 0, 2, vpDate2),
    mkVp('VP-14', 'V-04', 'BRG-06', 85000, 0, 2, vpDate1),
    {
      ...mkVp('VP-15', 'V-06', 'BRG-05', 0, 0, 7, vpDate2, [
        {
          ...buildPriceFields('USD', 27.9, 45, 16180),
          lead_days: 7,
          effective_date: vpOldDate,
        },
      ]),
      ...fxPrice,
    },
  ]

  // ---------- Pengadaan: seluruh tahap (1..6) & semua status ----------
  // Tanggal PO aktif berada di bulan berjalan (monthsAgo = 0) dan <= refISO.
  const dPo1 = monthDate(ref, 0, 1) // PO batal
  const dPo2 = monthDate(ref, 0, 2) // PO perlu diterima
  const dPo3 = monthDate(ref, 0, 2) // PO terima sebagian + ditolak
  const dPo4 = monthDate(ref, 0, 3) // PO perlu tagihan
  const dPo5 = monthDate(ref, 0, 4) // PO tagihan selisih
  const dPo6 = monthDate(ref, 0, 5) // PO siap dibayar
  const dPo7 = monthDate(ref, 0, 6) // PO lunas + tutup sisa + ditolak

  // PO luar negeri: dibayar dengan kurs yang berbeda dari kurs PO
  const dPo8 = monthDate(ref, 0, 1)
  const dGrn8 = monthDate(ref, 0, 8)
  const dVinv8 = monthDate(ref, 0, 8)
  const dPay8 = monthDate(ref, 0, 10)

  const dGrn3 = monthDate(ref, 0, 4)
  const dGrn4 = monthDate(ref, 0, 5)
  const dGrn5 = monthDate(ref, 0, 6)
  const dGrn6 = monthDate(ref, 0, 7)
  const dGrn7 = monthDate(ref, 0, 8)

  const dVinv5 = monthDate(ref, 0, 7)
  const dVinv6 = monthDate(ref, 0, 8)
  const dVinv7 = monthDate(ref, 0, 9)
  const dPay7 = monthDate(ref, 0, 10)

  const dPr1 = monthDate(ref, 0, 10)
  const dPr2 = monthDate(ref, 0, 9)
  const dPr3 = monthDate(ref, 0, 8)
  const dPr4 = monthDate(ref, 0, 7)
  const dPrFromPo = (poDate: string) => shiftDateISO(poDate, -3)

  const itemMap = new Map(items.map((it) => [it.id, it]))
  const mkPr = (
    id: string,
    number: string,
    date: string,
    itemId: string,
    qty: number,
    requester: string,
    approver: string,
    note: string,
    approval_status: PrApprovalStatus,
    opts?: {
      approval_note?: string | null
      reason_non_cheapest?: string | null
      voided_at?: string | null
      void_reason?: string | null
    },
  ): PurchaseRequest => {
    const it = itemMap.get(itemId)!
    return {
      id,
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number,
      date,
      item_id: it.id,
      item_name: it.name,
      unit: it.unit,
      qty,
      ref_price: it.ref_price,
      need_date: shiftDateISO(date, 7),
      requester,
      approver,
      note,
      approval_status,
      approval_note: opts?.approval_note ?? null,
      approved_at:
        approval_status === 'pending' ? null : `${date}T10:00:00.000Z`,
      reason_non_cheapest: opts?.reason_non_cheapest ?? null,
      voided_at: opts?.voided_at ?? null,
      void_reason: opts?.void_reason ?? null,
      created_at: `${date}T08:00:00.000Z`,
      updated_at: `${date}T10:00:00.000Z`,
    }
  }

  const prs: PurchaseRequest[] = [
    // 1. Perlu penawaran (Tab 1)
    mkPr(
      'PR-DEMO-01',
      `PR-${yyyy}-011`,
      dPr1,
      'BRG-03',
      15,
      'Pak Agus',
      'Budi Santoso (Direktur)',
      'Persiapan tanam lahan Ngasem Kediri',
      'pending',
    ),
    // 2. Menunggu persetujuan (Tab 2)
    mkPr(
      'PR-DEMO-02',
      `PR-${yyyy}-010`,
      dPr2,
      'BRG-02',
      12,
      'Rina Kartika',
      'Budi Santoso (Direktur)',
      'Pemupukan susulan Blok Timur Kediri',
      'pending',
    ),
    // 3. Ditolak (Tab 2 Bermasalah)
    mkPr(
      'PR-DEMO-03',
      `PR-${yyyy}-009`,
      dPr3,
      'BRG-06',
      20,
      'Pak Agus',
      'Budi Santoso (Direktur)',
      'Cadangan alat panen gudang Pare',
      'rejected',
      { approval_note: 'Stok cangkul di gudang Kediri masih mencukupi' },
    ),
    // 4. Disetujui, perlu PO (Tab 3 Perlu tindakan)
    mkPr(
      'PR-DEMO-04',
      `PR-${yyyy}-008`,
      dPr4,
      'BRG-05',
      3,
      'Rina Kartika',
      'Budi Santoso (Direktur)',
      'Pengadaan sprayer tambahan tim lapangan',
      'approved',
    ),
    // 5. PO Batal
    mkPr(
      'PR-DEMO-05',
      `PR-${yyyy}-007`,
      dPrFromPo(dPo1),
      'BRG-01',
      5,
      'Pak Agus',
      'Rina Kartika (Operasional)',
      'Tambahan urea mendadak',
      'approved',
      {
        approval_note: 'Vendor tunggal yang siap kirim mendadak',
        voided_at: voidTs,
        void_reason: 'Dibatalkan bersama PO karena digabung pengiriman berikutnya',
      },
    ),
    // 6. Perlu diterima (Tab 4 Perlu tindakan)
    mkPr(
      'PR-DEMO-06',
      `PR-${yyyy}-006`,
      dPrFromPo(dPo2),
      'BRG-06',
      10,
      'Pak Agus',
      'Budi Santoso (Direktur)',
      'Pengadaan cangkul kelompok kerja',
      'approved',
    ),
    // 7. Terima sebagian + ada barang ditolak (Tab 4 Perlu tindakan)
    mkPr(
      'PR-DEMO-07',
      `PR-${yyyy}-005`,
      dPrFromPo(dPo3),
      'BRG-02',
      10,
      'Pak Agus',
      'Budi Santoso (Direktur)',
      'Isi ulang stok Phonska gudang Pare',
      'approved',
    ),
    // 8. Perlu tagihan (Tab 5 Perlu tindakan)
    mkPr(
      'PR-DEMO-08',
      `PR-${yyyy}-004`,
      dPrFromPo(dPo4),
      'BRG-03',
      10,
      'Rina Kartika',
      'Budi Santoso (Direktur)',
      'Bibit padi untuk lahan Kunjang Kediri',
      'approved',
    ),
    // 9. Tagihan selisih (Tab 5 Bermasalah)
    mkPr(
      'PR-DEMO-09',
      `PR-${yyyy}-003`,
      dPrFromPo(dPo5),
      'BRG-04',
      8,
      'Pak Agus',
      'Rina Kartika (Operasional)',
      'Pengendalian hama area Kediri',
      'approved',
    ),
    // 10. Siap dibayar (Tab 6 Perlu tindakan)
    mkPr(
      'PR-DEMO-10',
      `PR-${yyyy}-002`,
      dPrFromPo(dPo6),
      'BRG-05',
      4,
      'Rina Kartika',
      'Budi Santoso (Direktur)',
      'Penggantian sprayer tim semprot',
      'approved',
    ),
    // 11. Lunas + tutup sisa + barang ditolak (Tab 6 Selesai)
    mkPr(
      'PR-DEMO-11',
      `PR-${yyyy}-001`,
      dPrFromPo(dPo7),
      'BRG-01',
      10,
      'Pak Agus',
      'Budi Santoso (Direktur)',
      'Pemupukan utama lahan Ngasem',
      'approved',
    ),
    // 12. Vendor luar negeri, lunas dengan selisih kurs (Tab 6 Selesai)
    mkPr(
      'PR-DEMO-12',
      `PR-${yyyy}-012`,
      dPrFromPo(dPo8),
      'BRG-05',
      10,
      'Rina Kartika',
      'Budi Santoso (Direktur)',
      'Stok sprayer musim tanam',
      'approved',
    ),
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
    workspace_id: DEMO_BUSINESS_WS_ID,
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
    created_at: curTs,
    updated_at: curTs,
  })

  const quotes: Quote[] = [
    // PR-DEMO-02 (Menunggu persetujuan)
    mkQ('Q-02-1', 'PR-DEMO-02', 'V-01', 'PT Agro Mandiri Kediri', 335000, 0, 2, 'Net 14', vpDate2, true),
    mkQ('Q-02-2', 'PR-DEMO-02', 'V-02', 'Toko Pupuk Subur Nganjuk', 340000, 0, 3, 'Net 7', vpDate1, false),
    // PR-DEMO-03 (Ditolak)
    mkQ('Q-03-1', 'PR-DEMO-03', 'V-03', 'PT Tani Lestari Tulungagung', 80000, 0, 3, 'Net 30', vpDate2, true),
    mkQ('Q-03-2', 'PR-DEMO-03', 'V-04', 'UD Benih Sejahtera Jombang', 85000, 0, 2, 'Net 7', vpDate1, false),
    // PR-DEMO-04 (Perlu PO)
    mkQ('Q-04-1', 'PR-DEMO-04', 'V-04', 'UD Benih Sejahtera Jombang', 520000, 0, 2, 'Net 7', vpDate2, true),
    mkQ('Q-04-2', 'PR-DEMO-04', 'V-03', 'PT Tani Lestari Tulungagung', 545000, 25000, 5, 'Net 30', vpDate1, false),
    // PR-DEMO-05 (PO Batal)
    mkQ('Q-05-1', 'PR-DEMO-05', 'V-02', 'Toko Pupuk Subur Nganjuk', 295000, 50000, 3, 'Net 7', vpDate1, true),
    // PR-DEMO-06 (Perlu diterima)
    mkQ('Q-06-1', 'PR-DEMO-06', 'V-03', 'PT Tani Lestari Tulungagung', 80000, 0, 3, 'Net 30', vpDate2, true),
    mkQ('Q-06-2', 'PR-DEMO-06', 'V-02', 'Toko Pupuk Subur Nganjuk', 84000, 10000, 2, 'Net 7', vpDate1, false),
    // PR-DEMO-07 (Terima sebagian)
    mkQ('Q-07-1', 'PR-DEMO-07', 'V-01', 'PT Agro Mandiri Kediri', 335000, 0, 2, 'Net 14', vpDate2, true),
    mkQ('Q-07-2', 'PR-DEMO-07', 'V-02', 'Toko Pupuk Subur Nganjuk', 340000, 0, 3, 'Net 7', vpDate1, false),
    // PR-DEMO-08 (Perlu tagihan)
    mkQ('Q-08-1', 'PR-DEMO-08', 'V-04', 'UD Benih Sejahtera Jombang', 70000, 20000, 3, 'Net 7', vpDate2, true),
    mkQ('Q-08-2', 'PR-DEMO-08', 'V-01', 'PT Agro Mandiri Kediri', 72000, 15000, 2, 'Net 14', vpDate2, false),
    // PR-DEMO-09 (Tagihan selisih)
    mkQ('Q-09-1', 'PR-DEMO-09', 'V-02', 'Toko Pupuk Subur Nganjuk', 110000, 0, 2, 'Net 7', vpDate2, true),
    mkQ('Q-09-2', 'PR-DEMO-09', 'V-01', 'PT Agro Mandiri Kediri', 115000, 0, 3, 'Net 14', vpDate1, false),
    // PR-DEMO-10 (Siap dibayar)
    mkQ('Q-10-1', 'PR-DEMO-10', 'V-04', 'UD Benih Sejahtera Jombang', 520000, 0, 2, 'Net 7', vpDate2, true),
    mkQ('Q-10-2', 'PR-DEMO-10', 'V-03', 'PT Tani Lestari Tulungagung', 545000, 25000, 5, 'Net 30', vpDate1, false),
    // PR-DEMO-11 (Lunas)
    mkQ('Q-11-1', 'PR-DEMO-11', 'V-01', 'PT Agro Mandiri Kediri', 285000, 0, 2, 'Net 14', vpDate2, true),
    mkQ('Q-11-2', 'PR-DEMO-11', 'V-02', 'Toko Pupuk Subur Nganjuk', 295000, 50000, 3, 'Net 7', vpDate1, false),
    // PR-DEMO-12 (Vendor luar negeri, lunas)
    {
      ...mkQ('Q-12-1', 'PR-DEMO-12', 'V-06', 'Taizhou Greenfield Sprayer Co., Ltd.', 0, 0, 7, 'Net 30', dPrFromPo(dPo8), true),
      ...fxPrice,
    },
    mkQ('Q-12-2', 'PR-DEMO-12', 'V-04', 'UD Benih Sejahtera Jombang', 520000, 0, 2, 'Net 7', dPrFromPo(dPo8), false),
  ]

  const fxTotal = calcOrderTotal(10, fxPrice)
  const fxPayRate = 16310
  const fxPaid = calcPaymentAmount(
    fxPrice,
    { total_amount: fxTotal.totalIDR, total_fx: fxTotal.total },
    fxPayRate,
  )

  const mkPo = (
    id: string,
    number: string,
    pr_id: string,
    quote_id: string,
    vendor_id: string,
    vendor_name: string,
    item_id: string,
    qty_ordered: number,
    unit_price: number,
    shipping: number,
    payment_term: string,
    date: string,
    receive_terms: string,
    opts?: {
      closed_short?: boolean
      close_reason?: string | null
      closed_at?: string | null
      voided_at?: string | null
      void_reason?: string | null
    },
  ): PurchaseOrder => {
    const it = itemMap.get(item_id)!
    return {
      id,
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number,
      pr_id,
      quote_id,
      vendor_id,
      vendor_name,
      item_id: it.id,
      item_name: it.name,
      unit: it.unit,
      qty_ordered,
      unit_price,
      shipping,
      total_amount: calcOrderTotal(qty_ordered, { unit_price, shipping }).totalIDR,
      payment_term,
      date,
      eta_date: shiftDateISO(date, 3),
      ship_to: bizShipTo,
      receive_terms,
      closed_short: opts?.closed_short ?? false,
      close_reason: opts?.close_reason ?? null,
      closed_at: opts?.closed_at ?? null,
      voided_at: opts?.voided_at ?? null,
      void_reason: opts?.void_reason ?? null,
      created_at: `${date}T08:00:00.000Z`,
      updated_at: `${date}T08:00:00.000Z`,
    }
  }

  const pos: PurchaseOrder[] = [
    mkPo(
      'PO-DEMO-07',
      `PO-${yyyy}-007`,
      'PR-DEMO-11',
      'Q-11-1',
      'V-01',
      'PT Agro Mandiri Kediri',
      'BRG-01',
      10,
      285000,
      0,
      'Net 14',
      dPo7,
      'Periksa keutuhan karung saat bongkar; kemasan rusak dikembalikan',
      {
        closed_short: true,
        close_reason: '1 sak robek dikembalikan dan tidak dikirim ulang',
        closed_at: `${dGrn7}T12:00:00.000Z`,
      },
    ),
    mkPo(
      'PO-DEMO-06',
      `PO-${yyyy}-006`,
      'PR-DEMO-10',
      'Q-10-1',
      'V-04',
      'UD Benih Sejahtera Jombang',
      'BRG-05',
      4,
      520000,
      0,
      'Net 7',
      dPo6,
      'Uji nyala pompa & baterai saat serah terima',
    ),
    mkPo(
      'PO-DEMO-05',
      `PO-${yyyy}-005`,
      'PR-DEMO-09',
      'Q-09-1',
      'V-02',
      'Toko Pupuk Subur Nganjuk',
      'BRG-04',
      8,
      110000,
      0,
      'Net 7',
      dPo5,
      'Segel tutup botol harus utuh',
    ),
    mkPo(
      'PO-DEMO-04',
      `PO-${yyyy}-004`,
      'PR-DEMO-08',
      'Q-08-1',
      'V-04',
      'UD Benih Sejahtera Jombang',
      'BRG-03',
      10,
      70000,
      20000,
      'Net 7',
      dPo4,
      'Kemasan benih berlabel utuh dan tidak lembap',
    ),
    mkPo(
      'PO-DEMO-03',
      `PO-${yyyy}-003`,
      'PR-DEMO-07',
      'Q-07-1',
      'V-01',
      'PT Agro Mandiri Kediri',
      'BRG-02',
      10,
      335000,
      0,
      'Net 14',
      dPo3,
      'Karung tidak basah dan segel jahitan pabrik',
    ),
    mkPo(
      'PO-DEMO-02',
      `PO-${yyyy}-002`,
      'PR-DEMO-06',
      'Q-06-1',
      'V-03',
      'PT Tani Lestari Tulungagung',
      'BRG-06',
      10,
      80000,
      0,
      'Net 30',
      dPo2,
      'Gagang kayu tidak retak dan mata cangkul kokoh',
    ),
    mkPo(
      'PO-DEMO-01',
      `PO-${yyyy}-001`,
      'PR-DEMO-05',
      'Q-05-1',
      'V-02',
      'Toko Pupuk Subur Nganjuk',
      'BRG-01',
      5,
      295000,
      50000,
      'Net 7',
      dPo1,
      'Pengiriman langsung ke gudang Ngasem Kediri',
      {
        voided_at: voidTs,
        void_reason: 'Digabung dengan jadwal pengiriman pekan berikutnya',
      },
    ),
    {
      ...mkPo(
        'PO-DEMO-08',
        `PO-${yyyy}-008`,
        'PR-DEMO-12',
        'Q-12-1',
        'V-06',
        'Taizhou Greenfield Sprayer Co., Ltd.',
        'BRG-05',
        10,
        0,
        0,
        'Net 30',
        dPo8,
        'Uji nyala pompa & baterai; cek kelengkapan suku cadang',
      ),
      ...fxPrice,
      total_amount: fxTotal.totalIDR,
      total_fx: fxTotal.total,
      eta_date: shiftDateISO(dPo8, 7),
    },
  ]

  const grns: GoodsReceipt[] = [
    {
      id: 'GRN-DEMO-05',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `GRN-${yyyy}-005`,
      po_id: 'PO-DEMO-07',
      date: dGrn7,
      qty_received: 9,
      qty_rejected: 1,
      note: '1 sak robek dikembalikan',
      voided_at: null,
      void_reason: null,
      created_at: `${dGrn7}T09:00:00.000Z`,
      updated_at: `${dGrn7}T09:00:00.000Z`,
    },
    {
      id: 'GRN-DEMO-04',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `GRN-${yyyy}-004`,
      po_id: 'PO-DEMO-06',
      date: dGrn6,
      qty_received: 4,
      qty_rejected: 0,
      note: 'Lengkap normal',
      voided_at: null,
      void_reason: null,
      created_at: `${dGrn6}T09:00:00.000Z`,
      updated_at: `${dGrn6}T09:00:00.000Z`,
    },
    {
      id: 'GRN-DEMO-03',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `GRN-${yyyy}-003`,
      po_id: 'PO-DEMO-05',
      date: dGrn5,
      qty_received: 8,
      qty_rejected: 0,
      note: 'Segel utuh',
      voided_at: null,
      void_reason: null,
      created_at: `${dGrn5}T09:00:00.000Z`,
      updated_at: `${dGrn5}T09:00:00.000Z`,
    },
    {
      id: 'GRN-DEMO-02',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `GRN-${yyyy}-002`,
      po_id: 'PO-DEMO-04',
      date: dGrn4,
      qty_received: 10,
      qty_rejected: 0,
      note: 'Benih diterima lengkap',
      voided_at: null,
      void_reason: null,
      created_at: `${dGrn4}T09:00:00.000Z`,
      updated_at: `${dGrn4}T09:00:00.000Z`,
    },
    {
      id: 'GRN-DEMO-01',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `GRN-${yyyy}-001`,
      po_id: 'PO-DEMO-03',
      date: dGrn3,
      qty_received: 6,
      qty_rejected: 2,
      note: '6 sak baik, 2 sak basah dikembalikan (sisa menunggu kirim ulang)',
      voided_at: null,
      void_reason: null,
      created_at: `${dGrn3}T09:00:00.000Z`,
      updated_at: `${dGrn3}T09:00:00.000Z`,
    },
    {
      id: 'GRN-DEMO-06',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `GRN-${yyyy}-006`,
      po_id: 'PO-DEMO-08',
      date: dGrn8,
      qty_received: 10,
      qty_rejected: 0,
      note: '10 unit lengkap, uji nyala baik',
      voided_at: null,
      void_reason: null,
      created_at: `${dGrn8}T09:00:00.000Z`,
      updated_at: `${dGrn8}T09:00:00.000Z`,
    },
  ]

  const vendorInvoices: VendorInvoice[] = [
    {
      id: 'VINV-DEMO-07',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      po_id: 'PO-DEMO-07',
      invoice_number: `INV-AMK/${yyyy}/014`,
      date: dVinv7,
      qty_billed: 9,
      unit_price: 285000,
      shipping: 0,
      total_amount: 2565000,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: `${dVinv7}T09:00:00.000Z`,
      updated_at: `${dVinv7}T09:00:00.000Z`,
    },
    {
      id: 'VINV-DEMO-06',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      po_id: 'PO-DEMO-06',
      invoice_number: `INV-BSJ/${yyyy}/041`,
      date: dVinv6,
      qty_billed: 4,
      unit_price: 520000,
      shipping: 0,
      total_amount: 2080000,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: `${dVinv6}T09:00:00.000Z`,
      updated_at: `${dVinv6}T09:00:00.000Z`,
    },
    {
      id: 'VINV-DEMO-05',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      po_id: 'PO-DEMO-05',
      invoice_number: `INV-PSN/${yyyy}/019`,
      date: dVinv5,
      qty_billed: 8,
      unit_price: 115000,
      shipping: 0,
      total_amount: 920000,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: `${dVinv5}T09:00:00.000Z`,
      updated_at: `${dVinv5}T09:00:00.000Z`,
    },
    {
      id: 'VINV-DEMO-08',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      po_id: 'PO-DEMO-08',
      invoice_number: `TGS-${yyyy}-0388`,
      date: dVinv8,
      qty_billed: 10,
      unit_price: fxPrice.unit_price,
      shipping: fxPrice.shipping,
      total_amount: fxTotal.totalIDR,
      unit_price_fx: fxPrice.unit_price_fx,
      shipping_fx: fxPrice.shipping_fx,
      total_fx: fxTotal.total,
      resolution: 'none',
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
      created_at: `${dVinv8}T09:00:00.000Z`,
      updated_at: `${dVinv8}T09:00:00.000Z`,
    },
  ]

  const vendorPayments: VendorPayment[] = [
    {
      id: 'PAY-DEMO-07',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `PAY-${yyyy}-001`,
      po_id: 'PO-DEMO-07',
      vendor_invoice_id: 'VINV-DEMO-07',
      transaction_id: 'btx-pay-1',
      date: dPay7,
      amount: 2565000,
      payment_method: 'transfer',
      note: 'Pelunasan 9 sak Pupuk Urea Kediri',
      voided_at: null,
      void_reason: null,
      created_at: `${dPay7}T10:00:00.000Z`,
      updated_at: `${dPay7}T10:00:00.000Z`,
    },
    {
      id: 'PAY-DEMO-08',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: `PAY-${yyyy}-002`,
      po_id: 'PO-DEMO-08',
      vendor_invoice_id: 'VINV-DEMO-08',
      transaction_id: 'btx-pay-2',
      date: dPay8,
      amount: fxPaid,
      fx_rate: fxPayRate,
      payment_method: 'transfer',
      note: 'Pelunasan 10 unit sprayer impor',
      voided_at: null,
      void_reason: null,
      created_at: `${dPay8}T10:00:00.000Z`,
      updated_at: `${dPay8}T10:00:00.000Z`,
    },
  ]

  // Pagu kategori: Pupuk & Bibit sengaja terlampaui (pemakaian 6.635.000 > pagu 6.000.000)
  const budgets: ProcurementBudget[] = [
    {
      id: 'BUD-1',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      category_name: 'Pupuk & Bibit',
      budget_amount: 6000000,
      created_at: curTs,
      updated_at: curTs,
    },
    {
      id: 'BUD-2',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      category_name: 'Alat Pertanian',
      budget_amount: 10000000,
      created_at: curTs,
      updated_at: curTs,
    },
    {
      id: 'BUD-3',
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      category_name: 'Pestisida & Obat',
      budget_amount: 1500000,
      created_at: curTs,
      updated_at: curTs,
    },
  ]

  // ---------- Builder Mutasi & Riwayat Stok Kronologis (Konsisten 100%) ----------
  const stockLedger: StockLedgerEntry[] = []
  const stockMovements: StockMovement[] = []
  const runningStock = new Map<string, number>(items.map((it) => [it.id, 0]))
  const ledgerBaseMs = new Date(`${monthDate(ref, 3, 1)}T08:00:00.000Z`).getTime()
  let stockSeq = 1
  let outSeq = 1
  let opnSeq = 1

  const nextStockTs = () => new Date(ledgerBaseMs + stockSeq * 60_000).toISOString()

  const recordLedger = (
    itemId: string,
    date: string,
    delta: number,
    ref_type: string,
    ref_code: string,
    note: string,
    cost?: Pick<StockLedgerEntry, 'unit_cost' | 'cost_is_estimate'>,
  ) => {
    const before = runningStock.get(itemId) ?? 0
    const after = Math.round((before + delta) * 100) / 100
    runningStock.set(itemId, after)
    const idx = stockSeq++
    stockLedger.push({
      id: `STK-${idx}`,
      workspace_id: DEMO_BUSINESS_WS_ID,
      item_id: itemId,
      date,
      delta,
      stock_before: before,
      stock_after: after,
      ref_type,
      ref_code,
      note,
      created_at: nextStockTs(),
      ...cost,
    })
    const item = itemMap.get(itemId)!
    Object.assign(
      item,
      replayAvgCost(
        stockLedger.filter((l) => l.item_id === itemId),
        item.ref_price,
      ),
    )
    return { before, after }
  }

  const recordOut = (
    itemId: string,
    date: string,
    qty: number,
    reason_code: StockOutReason,
    note: string,
    voidReason?: string,
  ) => {
    const num = `OUT-${yyyy}-${String(outSeq++).padStart(3, '0')}`
    const ts = nextStockTs()
    const label = formatStockOutReason(reason_code)
    const { before, after } = recordLedger(
      itemId,
      date,
      -qty,
      'stock_out',
      num,
      `${label}: ${note}`,
    )
    const mov: StockMovement = {
      id: `MOV-${num}`,
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: num,
      item_id: itemId,
      movement_type: 'out',
      reason_code,
      date,
      qty,
      delta: -qty,
      stock_before: before,
      stock_after: after,
      note,
      voided_at: voidReason ? voidTs : null,
      void_reason: voidReason ?? null,
      created_at: ts,
      updated_at: voidReason ? voidTs : ts,
    }
    stockMovements.unshift(mov)
    if (voidReason) {
      recordLedger(
        itemId,
        date,
        qty,
        'stock_out_void',
        num,
        `Batal ${num}: ${voidReason}`,
      )
    }
  }

  const recordOpname = (
    itemId: string,
    date: string,
    physicalStock: number,
    note: string,
  ) => {
    const it = itemMap.get(itemId)!
    const num = `OPN-${yyyy}-${String(opnSeq++).padStart(3, '0')}`
    const ts = nextStockTs()
    const current = runningStock.get(itemId) ?? 0
    const delta = Math.round((physicalStock - current) * 100) / 100
    const { before, after } = recordLedger(
      itemId,
      date,
      delta,
      'stock_opname',
      num,
      `Stok opname (fisik ${physicalStock} ${it.unit}): ${note}`,
    )
    stockMovements.unshift({
      id: `MOV-${num}`,
      workspace_id: DEMO_BUSINESS_WS_ID,
      user_id: 'demo-user',
      number: num,
      item_id: itemId,
      movement_type: 'opname',
      reason_code: null,
      date,
      qty: physicalStock,
      delta,
      stock_before: before,
      stock_after: after,
      note,
      voided_at: null,
      void_reason: null,
      created_at: ts,
      updated_at: ts,
    })
  }

  const recordGrn = (grnId: string, label: string) => {
    const grn = grns.find((g) => g.id === grnId)!
    const po = pos.find((p) => p.id === grn.po_id)!
    recordLedger(po.item_id, grn.date, grn.qty_received, 'grn', grn.number, `${label} ${po.number}`, {
      unit_cost: calcUnitCost(calcOrderTotal(po.qty_ordered, po).totalIDR, po.qty_ordered),
    })
  }

  const recordReceipt = (receiptId: string) => {
    const r = receipts.find((x) => x.id === receiptId)!
    for (const line of r.items) {
      if (!line.item_id) continue
      const item = itemMap.get(line.item_id)!
      line.unit_cost = item.avg_cost
      line.cost_is_estimate = item.avg_cost_is_estimate
      recordLedger(item.id, r.date, -line.qty, 'receipt', r.number, `Nota ${r.number} (${r.customer_name})`)
      if (r.voided_at) {
        recordLedger(item.id, r.date, line.qty, 'receipt_void', r.number, `Batal ${r.number}: ${r.void_reason}`, {
          unit_cost: line.unit_cost,
          cost_is_estimate: line.cost_is_estimate,
        })
      }
    }
  }

  const dOpening = monthDate(ref, 3, 1)
  const dOpsStock = monthDate(ref, 0, 9)
  const dOpname = monthDate(ref, 0, 10)

  // Dicatat urut waktu karena harga rata-rata dihitung dari urutan pencatatan.
  // 1) Stok awal semua barang (nilainya perkiraan dari harga acuan)
  for (const [itemId, qty] of [
    ['BRG-01', 28],
    ['BRG-02', 19],
    ['BRG-03', 38],
    ['BRG-04', 15],
    ['BRG-05', 5],
    ['BRG-06', 11],
    ['BRG-07', 4],
  ] as const) {
    recordLedger(itemId, dOpening, qty, 'opening', 'STOK-AWAL', 'Stok awal gudang Kediri', {
      unit_cost: itemMap.get(itemId)!.ref_price,
      cost_is_estimate: true,
    })
  }

  // 2) Penjualan bulan-bulan lalu
  recordReceipt('rec-past-1')
  recordReceipt('rec-past-2')
  recordOut('BRG-07', monthDate(ref, 1, 18), 4, 'sale', 'Habiskan stok model lama sebelum arsip')
  recordReceipt('rec-past-3')

  // 3) Bulan berjalan: penerimaan PO dan Nota
  recordGrn('GRN-DEMO-01', 'Penerimaan sebagian')
  recordGrn('GRN-DEMO-02', 'Penerimaan')
  recordReceipt('rec-qris-paid')
  recordGrn('GRN-DEMO-03', 'Penerimaan')
  recordGrn('GRN-DEMO-04', 'Penerimaan')
  recordReceipt('rec-struk-unpaid')
  recordGrn('GRN-DEMO-06', 'Penerimaan')
  recordGrn('GRN-DEMO-05', 'Penerimaan sebagian')
  recordReceipt('rec-cash-change')

  // 4) Barang keluar & pembatalan (tidak menghapus riwayat)
  recordOut('BRG-01', dOpsStock, 4, 'usage', 'Pemupukan demplot Kec. Ngasem Kediri')
  recordOut('BRG-02', dOpsStock, 5, 'usage', 'Pemupukan demplot petani Pare')
  recordOut('BRG-03', dOpsStock, 8, 'usage', 'Sebar benih blok sawah Kras Kediri')
  recordOut('BRG-03', dOpsStock, 3, 'sale', 'Keluar salah catat barang', 'Salah pilih jenis benih')
  recordOut('BRG-04', dOpsStock, 5, 'usage', 'Penyemprotan hama wereng Area Blitar')
  recordOut('BRG-05', dOpsStock, 10, 'usage', 'Dipakai tim semprot Gapoktan Ngasem')
  recordOut('BRG-05', dOpsStock, 2, 'damaged', 'Pompa bocor saat pemakaian lapangan')
  recordReceipt('rec-voided')

  // 5) Stok opname (selisih negatif & selisih positif), lalu invoice terakhir
  recordOpname('BRG-01', dOpname, 14, '1 sak tercecer saat muat truk Kediri')
  recordOpname('BRG-04', dOpname, 8, '1 botol kemasan bocor di rak gudang')
  recordOpname('BRG-06', dOpname, 8, 'Temuan 2 unit stok cadangan di gudang selatan')
  recordReceipt('rec-inv-unpaid')

  // Sinkronkan stok akhir tiap barang ke ProcItem
  for (const it of items) {
    it.stock = runningStock.get(it.id) ?? 0
  }

  // ---------- Transaksi Buku Bisnis (12 bulan + sinkron Nota & Bayar PO) ----------
  const businessTx: Transaction[] = []
  let bHistSeq = 1
  // 11 bulan sebelumnya (monthsAgo = 11..1) agar tiap bulan terisi pemasukan & pengeluaran
  for (let m = 11; m >= 1; m--) {
    const incDate = monthDate(ref, m, 18)
    const expDate = monthDate(ref, m, 22)
    const srvDate = monthDate(ref, m, 12)
    const opsDate = monthDate(ref, m, 8)
    businessTx.push(
      {
        id: `btx-h${bHistSeq++}`,
        user_id: 'demo-user',
        workspace_id: DEMO_BUSINESS_WS_ID,
        category_id: 'b-hasil',
        type: 'income',
        amount: vary(5400000, m, 21),
        note: 'Penjualan hasil panen padi mitra Kediri',
        date: incDate,
        counterparty: 'Koperasi Agribisnis Brantas',
        payment_method: 'transfer',
        voided_at: null,
        void_reason: null,
        created_at: `${incDate}T10:00:00.000Z`,
      },
      {
        id: `btx-h${bHistSeq++}`,
        user_id: 'demo-user',
        workspace_id: DEMO_BUSINESS_WS_ID,
        category_id: 'b-jasa',
        type: 'income',
        amount: vary(1750000, m, 22),
        note: 'Jasa olah lahan & panen wilayah Nganjuk - Kediri',
        date: srvDate,
        counterparty: 'Gapoktan Makmur Ngasem',
        payment_method: 'transfer',
        voided_at: null,
        void_reason: null,
        created_at: `${srvDate}T10:00:00.000Z`,
      },
      {
        id: `btx-h${bHistSeq++}`,
        user_id: 'demo-user',
        workspace_id: DEMO_BUSINESS_WS_ID,
        category_id: 'b-gaji',
        type: 'expense',
        amount: vary(3200000, m, 24),
        note: 'Upah harian operator & tenaga gudang Kediri',
        date: expDate,
        counterparty: 'Karyawan Gudang Kediri',
        payment_method: 'transfer',
        voided_at: null,
        void_reason: null,
        created_at: `${expDate}T10:00:00.000Z`,
      },
      {
        id: `btx-h${bHistSeq++}`,
        user_id: 'demo-user',
        workspace_id: DEMO_BUSINESS_WS_ID,
        category_id: 'b-ops',
        type: 'expense',
        amount: vary(620000, m, 23),
        note: 'Solar alat panen & angkut logistik Blitar - Kediri',
        date: opsDate,
        counterparty: 'SPBU Ngasem Kediri',
        payment_method: 'cash',
        voided_at: null,
        void_reason: null,
        created_at: `${opsDate}T10:00:00.000Z`,
      },
    )
  }

  // Bulan berjalan (monthsAgo = 0): transaksi operasional + pasangan Nota + pasangan Pembayaran PO
  const curOpsDate = monthDate(ref, 0, 4)
  const curGajiDate = monthDate(ref, 0, 2)
  const curJasaDate = monthDate(ref, 0, 6)
  const curPanenDate = monthDate(ref, 0, 11)

  businessTx.push(
    ...pastSales.map(
      (sale): Transaction => ({
        id: `btx-${sale.id}`,
        user_id: 'demo-user',
        workspace_id: DEMO_BUSINESS_WS_ID,
        category_id: 'b-sarana',
        type: 'income',
        amount: sale.total,
        note: `Struk ${sale.number} (${sale.customer})`,
        date: sale.date,
        counterparty: sale.customer,
        payment_method: sale.method,
        voided_at: null,
        void_reason: null,
        created_at: `${sale.date}T10:00:00.000Z`,
      }),
    ),
    {
      id: 'btx-cur-panen',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-hasil',
      type: 'income',
      amount: 2450000,
      note: 'Penjualan gabah kering lahan Wates Kediri',
      date: curPanenDate,
      counterparty: 'Penggilingan Padi Jombang',
      payment_method: 'transfer',
      voided_at: null,
      void_reason: null,
      created_at: `${curPanenDate}T10:00:00.000Z`,
    },
    {
      id: 'btx-pay-1',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-pupuk',
      type: 'expense',
      amount: 2565000,
      note: `Pembayaran PO-${yyyy}-007 (9 sak Pupuk Urea 50 kg)`,
      date: dPay7,
      counterparty: 'PT Agro Mandiri Kediri',
      payment_method: 'transfer',
      voided_at: null,
      void_reason: null,
      created_at: `${dPay7}T10:00:00.000Z`,
    },
    {
      id: 'btx-pay-2',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-alat',
      type: 'expense',
      amount: fxPaid,
      note: paymentNote(`PO-${yyyy}-008 (10 unit Sprayer Elektrik 16 L)`, 'USD', fxTotal.total, fxPayRate),
      date: dPay8,
      counterparty: 'Taizhou Greenfield Sprayer Co., Ltd.',
      payment_method: 'transfer',
      voided_at: null,
      void_reason: null,
      created_at: `${dPay8}T10:00:00.000Z`,
    },
    {
      id: 'btx-rec-void',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-sarana',
      type: 'income',
      amount: voidedRecTotal,
      note: `Struk ${voidedRecNo} (UD Berkah Panen Tulungagung)`,
      date: dVoidedRec,
      counterparty: 'UD Berkah Panen Tulungagung',
      payment_method: 'cash',
      voided_at: voidTs,
      void_reason: `Nota ${voidedRecNo} dibatalkan: Salah input nama pembeli`,
      created_at: `${dVoidedRec}T09:30:00.000Z`,
    },
    {
      id: 'btx-rec-cash',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-sarana',
      type: 'income',
      amount: cashChangeTotal,
      note: `Struk ${cashChangeNo} (Pak Hendra (Ngasem, Kediri))`,
      date: dCashChange,
      counterparty: 'Pak Hendra (Ngasem, Kediri)',
      payment_method: 'cash',
      voided_at: null,
      void_reason: null,
      created_at: `${dCashChange}T10:00:00.000Z`,
    },
    {
      id: 'btx-cur-jasa',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-jasa',
      type: 'income',
      amount: 1650000,
      note: 'Jasa bajak sawah Kelompok Tani Sumber Agung Tulungagung',
      date: curJasaDate,
      counterparty: 'Kelompok Tani Sumber Agung',
      payment_method: 'transfer',
      voided_at: null,
      void_reason: null,
      created_at: `${curJasaDate}T10:00:00.000Z`,
    },
    {
      id: 'btx-rec-qris',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-sarana',
      type: 'income',
      amount: qrisPaidTotal,
      note: `Struk ${qrisPaidNo} (Pelanggan Umum Kediri)`,
      date: dQrisPaid,
      counterparty: 'Pelanggan Umum Kediri',
      payment_method: 'qris',
      voided_at: null,
      void_reason: null,
      created_at: `${dQrisPaid}T10:00:00.000Z`,
    },
    {
      id: 'btx-cur-ops',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-ops',
      type: 'expense',
      amount: 480000,
      note: 'Solar traktor & angkut hasil panen Ngasem',
      date: curOpsDate,
      counterparty: 'SPBU Ngasem Kediri',
      payment_method: 'cash',
      voided_at: null,
      void_reason: null,
      created_at: `${curOpsDate}T10:00:00.000Z`,
    },
    {
      id: 'btx-rec-inv-paid',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-hasil',
      type: 'income',
      amount: invPaidTotal,
      note: `Pelunasan ${invPaidNo} (Koperasi Agribisnis Brantas)`,
      date: dInvPaid,
      counterparty: 'Koperasi Agribisnis Brantas',
      payment_method: 'transfer',
      voided_at: null,
      void_reason: null,
      created_at: `${dInvPaid}T10:00:00.000Z`,
    },
    {
      id: 'btx-cur-gaji',
      user_id: 'demo-user',
      workspace_id: DEMO_BUSINESS_WS_ID,
      category_id: 'b-gaji',
      type: 'expense',
      amount: 3200000,
      note: 'Upah tenaga harian & operator gudang Kediri',
      date: curGajiDate,
      counterparty: 'Karyawan Gudang Kediri',
      payment_method: 'transfer',
      voided_at: null,
      void_reason: null,
      created_at: `${curGajiDate}T10:00:00.000Z`,
    },
  )

  const earliestKey = ymFromRef(ref, 11).key
  const openings: Record<string, Record<string, number>> = {
    [DEMO_PERSONAL_WS_ID]: { [earliestKey]: 4500000 },
    [DEMO_BUSINESS_WS_ID]: { [earliestKey]: 18500000 },
  }

  return {
    workspaces,
    categories,
    transactions: [...personalTx, ...businessTx],
    openings,
    receipts,
    procurement: {
      vendors,
      items,
      vendorPrices,
      stockLedger,
      stockMovements,
      prs,
      quotes,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
      budgets,
    },
  }
}

// ---------- In-memory reactive store ----------
type Listener = () => void
let initialDataset: DemoDataset = buildDemoDataset()
let workspaces: Workspace[] = initialDataset.workspaces
let categories: Category[] = initialDataset.categories
let transactions: Transaction[] = initialDataset.transactions
let openings: Record<string, Record<string, number>> = initialDataset.openings
let receipts: Receipt[] = initialDataset.receipts
let procurement: DemoProcurementState = initialDataset.procurement
const listeners = new Set<Listener>()

function emit(): void {
  listeners.forEach((l) => l())
}

/** Sama dengan trigger Migrasi 11: riwayat stok bertambah, harga rata-rata barang dihitung ulang. */
function withAvgCost(state: DemoProcurementState, itemId: string): DemoProcurementState {
  const item = state.items.find((it) => it.id === itemId)
  if (!item) return state
  const entries = state.stockLedger.filter((l) => l.item_id === itemId)
  const last = entries[entries.length - 1]
  // Barang masuk pertama tanpa harga beli memakai harga acuan saat itu
  if (last && last.delta > 0 && last.unit_cost == null && item.avg_cost == null) {
    last.unit_cost = item.ref_price
    last.cost_is_estimate = true
  }
  const cost = replayAvgCost(entries, item.ref_price)
  return {
    ...state,
    items: state.items.map((it) => (it.id === itemId ? { ...it, ...cost } : it)),
  }
}

/** Potong (atau kembalikan bila `voidReason` diisi) stok seluruh Barang pada satu nota. */
function applyReceiptStock(r: Receipt, voidReason: string | null): void {
  for (const [itemId, qty] of sumLinkedQty(r.items)) {
    const item = procurement.items.find((it) => it.id === itemId)!
    const line = r.items.find((it) => it.item_id === itemId)!
    const before = Number(item.stock)
    const delta = voidReason ? qty : -qty
    const after = Math.round((before + delta) * 100) / 100
    const nowIso = new Date().toISOString()
    const entry: StockLedgerEntry = {
      id: uid(),
      workspace_id: r.workspace_id,
      item_id: itemId,
      date: voidReason ? todayISO() : r.date,
      delta,
      stock_before: before,
      stock_after: after,
      ref_type: voidReason ? 'receipt_void' : 'receipt',
      ref_code: r.number,
      note: voidReason
        ? `Batal ${r.number}: ${voidReason}`
        : `Nota ${r.number}${r.customer_name ? ` (${r.customer_name})` : ''}`,
      created_at: nowIso,
      unit_cost: voidReason ? (line.unit_cost ?? null) : null,
      cost_is_estimate: voidReason ? Boolean(line.cost_is_estimate) : false,
    }
    procurement = withAvgCost(
      {
        ...procurement,
        items: procurement.items.map((it) =>
          it.id === itemId ? { ...it, stock: after, updated_at: nowIso } : it,
        ),
        stockLedger: [...procurement.stockLedger, entry],
      },
      itemId,
    )
  }
}

export function resetDemoStore(referenceDate?: string): void {
  initialDataset = buildDemoDataset(referenceDate)
  workspaces = initialDataset.workspaces
  categories = initialDataset.categories
  transactions = initialDataset.transactions
  openings = initialDataset.openings
  receipts = initialDataset.receipts
  procurement = initialDataset.procurement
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
    ...initialDataset.workspaces[1],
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
    throw new Error('Nota hanya bisa dibuat di saku Bisnis.')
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
    const item = it.item_id
      ? procurement.items.find((x) => x.id === it.item_id && x.workspace_id === workspaceId)
      : undefined
    return {
      name,
      unit: item?.unit ?? (it.unit?.trim() || null),
      qty: Math.round(qty * 100) / 100,
      unit_price: unitPrice,
      item_id: it.item_id || null,
      unit_cost: item?.avg_cost ?? null,
      cost_is_estimate: Boolean(item?.avg_cost_is_estimate),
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

  const stockError = checkReceiptStock(cleanItems, procurement.items)
  if (stockError) throw new Error(stockError)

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
      ...it,
    })),
  }
  receipts = [created, ...receipts]
  applyReceiptStock(created, null)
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
  applyReceiptStock(target, clean)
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
      stockMovements: [],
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
    stockMovements: procurement.stockMovements.map((m) => ({ ...m })),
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
    throw new Error('Vendor hanya bisa dibuat di saku Bisnis.')
  }
  const check = validateVendorInput({
    workspaceId,
    name: input.name,
    phone: input.phone,
    vendors: procurement.vendors,
  })
  if (!check.valid) throw new Error(check.error ?? 'Data vendor tidak valid.')
  const nowIso = new Date().toISOString()
  const id = uid()
  const created: Vendor = {
    id,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    name: check.cleanName,
    specialty: input.specialty?.trim() || null,
    city: input.city?.trim() || null,
    country: input.country?.trim() || DEFAULT_COUNTRY,
    currency: currencyOf(input),
    phone: check.cleanPhone,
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
  const existing = procurement.vendors.find((v) => v.id === vendorId)
  if (!existing) throw new Error('Vendor tidak ditemukan.')
  const check = validateVendorInput({
    workspaceId: existing.workspace_id,
    editingVendorId: vendorId,
    name: input.name,
    phone: input.phone,
    vendors: procurement.vendors,
  })
  if (!check.valid) throw new Error(check.error ?? 'Data vendor tidak valid.')
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    vendors: procurement.vendors.map((v) =>
      v.id === vendorId
        ? {
            ...v,
            name: check.cleanName,
            specialty: input.specialty?.trim() || null,
            city: input.city?.trim() || null,
            country: input.country?.trim() || DEFAULT_COUNTRY,
            currency: currencyOf(input),
            phone: check.cleanPhone,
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
    throw new Error('Vendor atau barang tidak ditemukan di saku ini.')
  }
  if (Number(input.shipping) < 0) {
    throw new Error('Ongkir tidak boleh negatif.')
  }
  const price = buildPriceFields(
    currencyOf(vendor),
    input.unit_price,
    input.shipping,
    input.fx_rate,
  )
  if (!Number.isFinite(price.unit_price) || price.unit_price <= 0) {
    throw new Error('Harga satuan harus lebih dari 0.')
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
        currency: currencyOf(existing),
        fx_rate: existing.fx_rate ?? null,
        unit_price_fx: existing.unit_price_fx ?? null,
        shipping_fx: existing.shipping_fx ?? null,
      },
    ]
    procurement = {
      ...procurement,
      vendorPrices: procurement.vendorPrices.map((vp) =>
        vp.id === existing.id
          ? {
              ...vp,
              ...price,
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
    ...price,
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
    throw new Error('Barang hanya bisa dibuat di saku Bisnis.')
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
  const minStock = Math.round((Number(input.min_stock ?? 0) || 0) * 100) / 100
  if (!Number.isFinite(minStock) || minStock < 0) {
    throw new Error('Stok minimum tidak boleh negatif.')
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
    min_stock: minStock,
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

  procurement = withAvgCost(
    {
      ...procurement,
      items: [created, ...procurement.items],
      stockLedger: ledgerNext,
    },
    id,
  )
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
  let minStockParsed: number | undefined
  if (input.min_stock !== undefined) {
    const val = Math.round((Number(input.min_stock) || 0) * 100) / 100
    if (!Number.isFinite(val) || val < 0) {
      throw new Error('Stok minimum tidak boleh negatif.')
    }
    minStockParsed = val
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
            min_stock: minStockParsed ?? it.min_stock,
            updated_at: nowIso,
          }
        : it,
    ),
  }
  emit()
}

export function demoSetItemMinStock(itemId: string, minStock: number): void {
  const item = procurement.items.find((it) => it.id === itemId)
  if (!item) throw new Error('Barang tidak ditemukan.')
  const minVal = Math.round((Number(minStock) || 0) * 100) / 100
  if (!Number.isFinite(minVal) || minVal < 0) {
    throw new Error('Stok minimum tidak boleh negatif.')
  }
  const nowIso = new Date().toISOString()
  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === itemId ? { ...it, min_stock: minVal, updated_at: nowIso } : it,
    ),
  }
  emit()
}

export function demoCreateStockOut(
  workspaceId: string,
  input: StockOutInput,
): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Barang keluar hanya berlaku di saku Bisnis.')
  }
  const item = procurement.items.find(
    (it) => it.id === input.item_id && it.workspace_id === workspaceId,
  )
  const check = validateStockOutInput(item ?? null, input)
  if (!check.valid || !item) {
    throw new Error(check.error ?? 'Data barang keluar tidak valid.')
  }

  const qty = Math.round(Number(input.qty) * 100) / 100
  const cleanDate = input.date.trim()
  const cleanNote = input.note?.trim() || null
  const reasonLabel = formatStockOutReason(input.reason_code)
  const ledgerNote = cleanNote ? `${reasonLabel}: ${cleanNote}` : reasonLabel
  const before = Number(item.stock)
  const after = check.stockAfter
  const number = nextDemoProcNumber(
    procurement.stockMovements.map((m) => m.number),
    'OUT',
    cleanDate,
  )
  const nowIso = new Date().toISOString()
  const movId = uid()

  const mov: StockMovement = {
    id: movId,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    number,
    item_id: item.id,
    movement_type: 'out',
    reason_code: input.reason_code,
    date: cleanDate,
    qty,
    delta: -qty,
    stock_before: before,
    stock_after: after,
    note: cleanNote,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }

  const ledgerEntry: StockLedgerEntry = {
    id: uid(),
    workspace_id: workspaceId,
    item_id: item.id,
    date: cleanDate,
    delta: -qty,
    stock_before: before,
    stock_after: after,
    ref_type: 'stock_out',
    ref_code: number,
    note: ledgerNote,
    created_at: nowIso,
  }

  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === item.id ? { ...it, stock: after, updated_at: nowIso } : it,
    ),
    stockMovements: [mov, ...procurement.stockMovements],
    stockLedger: [...procurement.stockLedger, ledgerEntry],
  }
  procurement = withAvgCost(procurement, item.id)
  emit()
  return movId
}

export function demoCreateStockOpname(
  workspaceId: string,
  input: StockOpnameInput,
): string {
  const ws = workspaces.find((w) => w.id === workspaceId)
  if (!ws || ws.kind !== 'business') {
    throw new Error('Stok opname hanya berlaku di saku Bisnis.')
  }
  const item = procurement.items.find(
    (it) => it.id === input.item_id && it.workspace_id === workspaceId,
  )
  const check = validateStockOpnameInput(item ?? null, {
    date: input.date,
    physical_stock: input.physical_stock,
  })
  if (!check.valid || !item) {
    throw new Error(check.error ?? 'Data stok opname tidak valid.')
  }

  const phys = Math.round(Number(input.physical_stock) * 100) / 100
  const cleanDate = input.date.trim()
  const cleanNote = input.note?.trim() || null
  const ledgerNote = cleanNote
    ? `Stok opname (fisik ${phys} ${item.unit}): ${cleanNote}`
    : `Stok opname (fisik ${phys} ${item.unit})`
  const before = Number(item.stock)
  const delta = check.delta
  const number = nextDemoProcNumber(
    procurement.stockMovements.map((m) => m.number),
    'OPN',
    cleanDate,
  )
  const nowIso = new Date().toISOString()
  const movId = uid()

  const mov: StockMovement = {
    id: movId,
    workspace_id: workspaceId,
    user_id: 'demo-user',
    number,
    item_id: item.id,
    movement_type: 'opname',
    reason_code: null,
    date: cleanDate,
    qty: phys,
    delta,
    stock_before: before,
    stock_after: phys,
    note: cleanNote,
    voided_at: null,
    void_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  }

  const ledgerEntry: StockLedgerEntry = {
    id: uid(),
    workspace_id: workspaceId,
    item_id: item.id,
    date: cleanDate,
    delta,
    stock_before: before,
    stock_after: phys,
    ref_type: 'stock_opname',
    ref_code: number,
    note: ledgerNote,
    created_at: nowIso,
  }

  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === item.id ? { ...it, stock: phys, updated_at: nowIso } : it,
    ),
    stockMovements: [mov, ...procurement.stockMovements],
    stockLedger: [...procurement.stockLedger, ledgerEntry],
  }
  procurement = withAvgCost(procurement, item.id)
  emit()
  return movId
}

export function demoVoidStockMovement(movementId: string, reason: string): void {
  const clean = reason.trim()
  if (!clean) throw new Error('Alasan pembatalan wajib diisi.')
  const mov = procurement.stockMovements.find((m) => m.id === movementId)
  if (!mov) throw new Error('Mutasi stok tidak ditemukan.')
  if (mov.voided_at) return

  const item = procurement.items.find(
    (it) => it.id === mov.item_id && it.workspace_id === mov.workspace_id,
  )
  if (!item) throw new Error('Barang tidak ditemukan.')

  const check = canVoidStockMovement(mov, Number(item.stock), item.unit)
  if (!check.allowed) {
    throw new Error(check.error ?? 'Mutasi stok tidak dapat dibatalkan.')
  }

  const nowIso = new Date().toISOString()
  const before = Number(item.stock)
  const after = check.stockAfter
  const reverseDelta = Math.round((after - before) * 100) / 100

  const ledgerEntry: StockLedgerEntry = {
    id: uid(),
    workspace_id: mov.workspace_id,
    item_id: item.id,
    date: todayISO(),
    delta: reverseDelta,
    stock_before: before,
    stock_after: after,
    ref_type: mov.movement_type === 'out' ? 'stock_out_void' : 'stock_opname_void',
    ref_code: mov.number,
    note: `Batal ${mov.number}: ${clean}`,
    created_at: nowIso,
  }

  procurement = {
    ...procurement,
    items: procurement.items.map((it) =>
      it.id === item.id ? { ...it, stock: after, updated_at: nowIso } : it,
    ),
    stockMovements: procurement.stockMovements.map((m) =>
      m.id === movementId
        ? { ...m, voided_at: nowIso, void_reason: clean, updated_at: nowIso }
        : m,
    ),
    stockLedger: [...procurement.stockLedger, ledgerEntry],
  }
  procurement = withAvgCost(procurement, item.id)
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
    throw new Error('Permintaan hanya bisa dibuat di saku Bisnis.')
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
  if (isSamePersonName(input.requester, input.approver)) {
    throw new Error('Peminta dan penyetuju tidak boleh orang yang sama.')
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
    if (!v) throw new Error('Vendor bukan milik saku ini.')
    if (currencyOf(q) !== currencyOf(v)) {
      throw new Error(`Mata uang ${v.name} sudah berubah. Buka ulang penawaran.`)
    }
    const price = isForeign(v)
      ? buildPriceFields(currencyOf(v), Number(q.unit_price_fx), Number(q.shipping_fx), q.fx_rate)
      : buildPriceFields('IDR', q.unit_price, q.shipping)
    if (!Number.isFinite(price.unit_price) || price.unit_price <= 0) {
      throw new Error('Harga satuan penawaran harus lebih dari 0.')
    }
    return { q, v, price }
  })

  const chosenRows = validRows.filter((r) => r.q.is_chosen)
  if (chosenRows.length !== 1) {
    throw new Error('Pilih tepat satu vendor pemenang.')
  }
  const minTotal = Math.min(
    ...validRows.map((r) => calcOrderTotal(pr.qty, r.price).totalIDR),
  )
  const chosenTotal = calcOrderTotal(pr.qty, chosenRows[0].price).totalIDR
  const cleanReason = reasonNonCheapest?.trim() || ''
  if (chosenTotal > minTotal && !cleanReason) {
    throw new Error('Alasan wajib diisi bila tidak memilih total termurah.')
  }

  const nowIso = new Date().toISOString()
  const prevChosen = procurement.quotes.find(
    (x) => x.pr_id === prId && x.is_active && x.is_chosen,
  )
  const chosenChanged = hasChosenQuoteChanged(prevChosen, {
    vendor_id: chosenRows[0].v.id,
    ...chosenRows[0].price,
  })
  const shouldResetApproval =
    chosenChanged &&
    (pr.approval_status === 'approved' || pr.approval_status === 'rejected')

  const others = procurement.quotes.filter((x) => x.pr_id !== prId)
  const replaced: Quote[] = validRows.map(({ q, v, price }) => ({
    id: uid(),
    workspace_id: pr.workspace_id,
    pr_id: prId,
    vendor_id: v.id,
    vendor_name: v.name,
    ...price,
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
  const decisionCheck = validatePrDecision(pr, procurement.quotes, decision, note)
  if (!decisionCheck.valid) {
    throw new Error(decisionCheck.error ?? 'Keputusan persetujuan tidak valid.')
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
  const sum = calcOrderTotal(pr.qty, chosen)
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
    total_amount: sum.totalIDR,
    currency: sum.currency,
    fx_rate: chosen.fx_rate ?? null,
    unit_price_fx: chosen.unit_price_fx ?? null,
    shipping_fx: chosen.shipping_fx ?? null,
    total_fx: isForeign(chosen) ? sum.total : null,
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
          // Harga beli per satuan sudah termasuk ongkir, pada kurs PO
          unit_cost: calcUnitCost(
            calcOrderTotal(po.qty_ordered, po).totalIDR,
            po.qty_ordered,
          ),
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
  procurement = withAvgCost(procurement, po.item_id)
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
      const after = Math.round((before - Number(grn.qty_received)) * 100) / 100
      if (after < 0) {
        throw new Error(
          `Penerimaan tidak dapat dibatalkan karena barangnya sudah terpakai (stok ${before} ${item.unit}, diterima ${grn.qty_received} ${item.unit})`,
        )
      }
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
  procurement = withAvgCost(procurement, po.item_id)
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
  const dupInv = findDuplicateVendorInvoice({
    poId,
    vendorId: po.vendor_id,
    invoiceNumber: invNo,
    pos: procurement.pos,
    vendorInvoices: procurement.vendorInvoices,
  })
  if (dupInv) {
    throw new Error(`Nomor tagihan "${invNo}" sudah dipakai untuk vendor ${po.vendor_name}.`)
  }
  const cleanDate = input.date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Tanggal tagihan wajib diisi.')
  }
  const qty = Math.round((Number(input.qty_billed) || 0) * 100) / 100
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Jumlah ditagih harus lebih dari 0.')
  }
  const price: Required<PriceFields> = buildPriceFields(
    currencyOf(po),
    input.unit_price,
    input.shipping,
    po.fx_rate,
  )
  if (!Number.isFinite(price.unit_price) || price.unit_price <= 0) {
    throw new Error('Harga satuan tagihan harus lebih dari 0.')
  }
  const sum = calcOrderTotal(qty, price)
  const amounts = {
    unit_price: price.unit_price,
    shipping: price.shipping,
    total_amount: sum.totalIDR,
    unit_price_fx: price.unit_price_fx,
    shipping_fx: price.shipping_fx,
    total_fx: isForeign(po) ? sum.total : null,
  }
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
              ...amounts,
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
    ...amounts,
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

  const fxRate = isForeign(po) ? roundRate(Number(input.fx_rate) || 0) : null
  const amount = calcPaymentAmount(po, inv, fxRate)

  const number = nextDemoProcNumber(
    procurement.vendorPayments.map((p) => p.number),
    'PAY',
    cleanDate,
  )
  const extraNote = input.note?.trim() || null
  const txNote =
    paymentNote(
      `${po.number} (${inv.qty_billed} ${po.unit} ${po.item_name})`,
      currencyOf(po),
      Number(inv.total_fx) || 0,
      fxRate,
    ) + (extraNote ? ` · ${extraNote}` : '')
  const txId = demoAddTransaction(
    {
      type: 'expense',
      amount,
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
    amount,
    fx_rate: fxRate,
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
    throw new Error('Pagu pengadaan hanya berlaku di saku Bisnis.')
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
