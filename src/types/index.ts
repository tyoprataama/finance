export type TxType = 'income' | 'expense'
export type WorkspaceKind = 'personal' | 'business'
export type DocType = 'receipt' | 'invoice'
export type PaymentMethod = 'cash' | 'qris' | 'transfer' | 'other'
export type ReceiptStatus = 'paid' | 'unpaid'

export interface Workspace {
  id: string
  owner_id: string
  kind: WorkspaceKind
  name: string
  business_type: string | null
  address: string | null
  phone: string | null
  receipt_footer: string | null
  receipt_paper: 58 | 80
  logo_url: string | null
  legal_name: string | null
  tax_id: string | null
  bank_name: string | null
  bank_account_no: string | null
  bank_account_name: string | null
  signatory_name: string | null
  signatory_title: string | null
  default_doc_type: DocType
  is_pkp: boolean
  po_number_format?: string | null
  /** Kolom dari migrasi 09; tidak ada di objek bila migrasi belum dijalankan. */
  google_sheet_id?: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

export interface WorkspaceUpdateInput {
  name?: string
  business_type?: string | null
  address?: string | null
  phone?: string | null
  receipt_footer?: string | null
  receipt_paper?: 58 | 80
  legal_name?: string | null
  tax_id?: string | null
  bank_name?: string | null
  bank_account_no?: string | null
  bank_account_name?: string | null
  signatory_name?: string | null
  signatory_title?: string | null
  default_doc_type?: DocType
  is_pkp?: boolean
  po_number_format?: string | null
  google_sheet_id?: string | null
}

export interface Category {
  id: string
  user_id: string
  workspace_id?: string
  name: string
  type: TxType
  color: string
  icon: string | null
  archived_at?: string | null
  created_at: string
}

export interface Transaction {
  id: string
  user_id: string
  workspace_id?: string
  category_id: string | null
  type: TxType
  amount: number
  note: string | null
  /** ISO date, format YYYY-MM-DD */
  date: string
  counterparty?: string | null
  payment_method?: PaymentMethod | null
  voided_at?: string | null
  void_reason?: string | null
  created_at: string
}

export interface TransactionInput {
  type: TxType
  amount: number
  category_id: string | null
  note?: string
  date: string
  counterparty?: string | null
  payment_method?: PaymentMethod | null
}

export interface CategoryInput {
  name: string
  type: TxType
  color: string
  icon?: string | null
}

export interface ReceiptItem {
  id: string
  receipt_id: string
  position: number
  name: string
  unit: string | null
  qty: number
  unit_price: number
  /** Barang yang dipilih; kosong = diketik bebas, tidak memotong stok (Migrasi 11). */
  item_id?: string | null
  /** Harga rata-rata saat terjual, tidak berubah lagi. */
  unit_cost?: number | null
  cost_is_estimate?: boolean
}

export interface ReceiptItemInput {
  name: string
  unit?: string | null
  qty: number
  unit_price: number
  item_id?: string | null
}

export interface Receipt {
  id: string
  workspace_id: string
  user_id: string
  doc_type: DocType
  number: string
  date: string
  customer_name: string | null
  payment_method: PaymentMethod
  status: ReceiptStatus
  discount: number
  tax_rate: number
  due_date: string | null
  customer_address: string | null
  customer_tax_id: string | null
  note: string | null
  cash_received?: number | null
  transaction_id: string | null
  paid_at: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
  items: ReceiptItem[]
}

export interface ReceiptInput {
  doc_type: DocType
  date: string
  customer_name?: string | null
  payment_method: PaymentMethod
  status: ReceiptStatus
  discount: number
  tax_rate: number
  due_date?: string | null
  customer_address?: string | null
  customer_tax_id?: string | null
  note?: string | null
  cash_received?: number | null
  items: ReceiptItemInput[]
}

// ---------- Fase 3 & 4: Pengadaan (Vendor, Barang, PR, Penawaran, PO, Penerimaan, Tagihan, Pembayaran) ----------
export type PrApprovalStatus = 'pending' | 'approved' | 'rejected'
export type ProcurementStage = 1 | 2 | 3 | 4 | 5 | 6

export type Currency = 'IDR' | 'USD' | 'CNY' | 'SGD' | 'EUR' | 'JPY' | 'MYR'

/** Nilai mata uang asli (Migrasi 10). Untuk rupiah, kurs dan kolom *_fx kosong. */
export interface FxFields {
  currency?: Currency
  fx_rate?: number | null
  unit_price_fx?: number | null
  shipping_fx?: number | null
}

export interface Vendor {
  id: string
  workspace_id: string
  user_id: string
  name: string
  specialty: string | null
  city: string | null
  country?: string
  currency?: Currency
  phone: string | null
  payment_term: string
  archived_at: string | null
  created_at: string
  updated_at: string
}

export interface VendorInput {
  name: string
  specialty?: string | null
  city?: string | null
  country?: string
  currency?: Currency
  phone?: string | null
  payment_term: string
}

export interface VendorPriceHistoryEntry extends FxFields {
  unit_price: number
  shipping: number
  lead_days?: number
  effective_date: string
}

export interface VendorPrice extends FxFields {
  id: string
  workspace_id: string
  vendor_id: string
  item_id: string
  unit_price: number
  shipping: number
  lead_days: number
  effective_date: string
  history: VendorPriceHistoryEntry[]
  created_at: string
  updated_at: string
}

export interface VendorPriceInput {
  vendor_id: string
  item_id: string
  /** Harga dan ongkir dalam mata uang vendor. */
  unit_price: number
  shipping: number
  fx_rate?: number | null
  lead_days: number
  effective_date: string
}

export interface ProcItem {
  id: string
  workspace_id: string
  user_id: string
  name: string
  category_name: string
  expense_category_id: string | null
  unit: string
  ref_price: number
  stock: number
  min_stock: number
  /** Harga rata-rata bergerak, 4 desimal (Migrasi 11). */
  avg_cost?: number | null
  avg_cost_is_estimate?: boolean
  archived_at: string | null
  created_at: string
  updated_at: string
}

export interface ProcItemInput {
  name: string
  category_name: string
  expense_category_id?: string | null
  unit: string
  ref_price: number
  stock: number
  min_stock?: number
}

export type StockMovementType = 'out' | 'opname'

export type StockOutReason = 'usage' | 'sale' | 'damaged'

export interface StockMovement {
  id: string
  workspace_id: string
  user_id: string
  number: string
  item_id: string
  movement_type: StockMovementType
  reason_code: StockOutReason | null
  date: string
  qty: number
  delta: number
  stock_before: number
  stock_after: number
  note: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export interface StockOutInput {
  item_id: string
  date: string
  qty: number
  reason_code: StockOutReason
  note?: string | null
}

export interface StockOpnameInput {
  item_id: string
  date: string
  physical_stock: number
  note?: string | null
}

export interface StockLedgerEntry {
  id: string
  workspace_id: string
  item_id: string
  date: string
  delta: number
  stock_before: number
  stock_after: number
  ref_type: string
  ref_code: string
  note: string | null
  /** Harga beli per satuan; hanya pada barang masuk yang harganya diketahui (Migrasi 11). */
  unit_cost?: number | null
  cost_is_estimate?: boolean
  created_at: string
}

export interface PurchaseRequest {
  id: string
  workspace_id: string
  user_id: string
  number: string
  date: string
  item_id: string
  item_name: string
  unit: string
  qty: number
  ref_price: number
  need_date: string
  requester: string
  approver: string
  note: string | null
  approval_status: PrApprovalStatus
  approval_note: string | null
  approved_at: string | null
  reason_non_cheapest: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export interface PurchaseRequestInput {
  item_id: string
  qty: number
  date: string
  need_date: string
  requester: string
  approver: string
  note?: string | null
}

export interface Quote extends FxFields {
  id: string
  workspace_id: string
  pr_id: string
  vendor_id: string
  vendor_name: string
  unit_price: number
  shipping: number
  lead_days: number
  payment_term: string
  source_date: string | null
  is_modified: boolean
  is_chosen: boolean
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface QuoteDraftRow extends FxFields {
  vendor_id: string
  vendor_name: string
  payment_term: string
  unit_price: number | null
  shipping: number
  lead_days: number | null
  source_date: string | null
  orig_price: number | null
  is_modified: boolean
  is_chosen: boolean
}

export interface QuoteInput extends FxFields {
  vendor_id: string
  unit_price: number
  shipping: number
  lead_days: number
  payment_term: string
  source_date: string | null
  is_modified: boolean
  is_chosen: boolean
}

export interface PurchaseOrder extends FxFields {
  id: string
  workspace_id: string
  user_id: string
  number: string
  pr_id: string
  quote_id: string
  vendor_id: string
  vendor_name: string
  item_id: string
  item_name: string
  unit: string
  qty_ordered: number
  unit_price: number
  shipping: number
  total_amount: number
  total_fx?: number | null
  payment_term: string
  date: string
  eta_date: string
  ship_to: string | null
  receive_terms: string | null
  closed_short?: boolean
  close_reason?: string | null
  closed_at?: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export interface PurchaseOrderInput {
  date: string
  eta_date: string
  ship_to?: string | null
  receive_terms?: string | null
}

// ---------- Fase 4: Penerimaan (GRN), Tagihan Vendor, Pembayaran ----------
export interface GoodsReceipt {
  id: string
  workspace_id: string
  user_id: string
  number: string
  po_id: string
  date: string
  qty_received: number
  qty_rejected: number
  note: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export interface GoodsReceiptInput {
  date: string
  qty_received: number
  qty_rejected: number
  note?: string | null
}

export type VendorInvoiceResolution =
  | 'none'
  | 'revision_requested'
  | 'approved_variance'

export interface VendorInvoice {
  id: string
  workspace_id: string
  user_id: string
  po_id: string
  invoice_number: string
  date: string
  qty_billed: number
  unit_price: number
  shipping: number
  total_amount: number
  /** Mata uang dan kurs mengikuti PO. */
  unit_price_fx?: number | null
  shipping_fx?: number | null
  total_fx?: number | null
  resolution: VendorInvoiceResolution
  resolution_reason: string | null
  resolved_at: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export interface VendorInvoiceInput {
  invoice_number: string
  date: string
  qty_billed: number
  /** Harga dan ongkir dalam mata uang PO. */
  unit_price: number
  shipping: number
}

export interface VendorPayment {
  id: string
  workspace_id: string
  user_id: string
  number: string
  po_id: string
  vendor_invoice_id: string
  transaction_id: string | null
  date: string
  amount: number
  /** Kurs saat bayar; kosong untuk rupiah. */
  fx_rate?: number | null
  payment_method: PaymentMethod
  note: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export interface VendorPaymentInput {
  date: string
  fx_rate?: number | null
  payment_method: PaymentMethod
  note?: string | null
}

// ---------- Fase 5: Pagu Anggaran Pengadaan ----------
export interface ProcurementBudget {
  id: string
  workspace_id: string
  user_id: string
  category_name: string
  budget_amount: number
  created_at: string
  updated_at: string
}

export interface ProcurementBudgetInput {
  category_name: string
  budget_amount: number
}
