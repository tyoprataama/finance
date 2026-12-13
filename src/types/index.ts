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
}

export interface ReceiptItemInput {
  name: string
  unit?: string | null
  qty: number
  unit_price: number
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
  items: ReceiptItemInput[]
}
