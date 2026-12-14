import type {
  DocType,
  PaymentMethod,
  ReceiptItemInput,
  ReceiptStatus,
  Workspace,
} from '@/types'
import { formatDateShortID, formatIDR } from '@/utils/format'
import {
  calculateCashChange,
  calculateReceiptTotals,
  formatPaymentMethod,
  terbilang,
} from '@/utils/receipt'

export interface PrintableReceiptData {
  number: string
  doc_type: DocType
  date: string
  due_date?: string | null
  customer_name?: string | null
  customer_address?: string | null
  customer_tax_id?: string | null
  payment_method: PaymentMethod
  status: ReceiptStatus
  discount: number
  tax_rate: number
  cash_received?: number | null
  voided_at?: string | null
  items: ReceiptItemInput[]
}

interface ReceiptPaperProps {
  profile: Workspace | null
  receipt: PrintableReceiptData
}

/**
 * Kertas cetak Struk Thermal & Invoice A4 (dikecualikan dari komponen shadcn
 * sesuai Bagian 3). Selalu menggunakan kertas putih & teks gelap agar siap cetak.
 */
export function ReceiptPaper({ profile, receipt }: ReceiptPaperProps) {
  const totals = calculateReceiptTotals(
    receipt.items,
    receipt.discount,
    receipt.tax_rate,
    receipt.doc_type,
  )
  const cashInfo =
    receipt.payment_method === 'cash'
      ? calculateCashChange(totals.total, receipt.cash_received)
      : null

  const bizName = profile?.name || 'Usaha Saya'
  const legalName = profile?.legal_name || bizName
  const address = profile?.address || 'Alamat usaha belum diisi'
  const phone = profile?.phone || '—'
  const paper58 = profile?.receipt_paper === 58

  const statusText = receipt.voided_at
    ? 'DIBATALKAN'
    : receipt.status === 'paid'
      ? 'LUNAS'
      : 'BELUM LUNAS'

  if (receipt.doc_type === 'receipt') {
    return (
      <div className="print-paper-host flex justify-center">
        <div
          className={`print-paper-card print-paper-thermal w-full rounded-md border border-neutral-300 bg-white p-4 font-mono text-[12px] leading-relaxed text-neutral-900 shadow-sm ${
            paper58
              ? 'max-w-[260px] print:max-w-[58mm]'
              : 'max-w-[330px] print:max-w-[80mm]'
          }`}
        >
          <div className="text-center">
            <div className="text-sm font-bold">{bizName}</div>
            <div className="text-[11px] text-neutral-600">{address}</div>
            <div className="text-[11px] text-neutral-600">Telp: {phone}</div>
          </div>

          <div className="my-2.5 border-t border-dashed border-neutral-400" />

          <div className="space-y-0.5 text-[11px]">
            <div className="flex justify-between gap-2">
              <span>No</span>
              <span className="font-semibold">{receipt.number}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Tgl</span>
              <span>{formatDateShortID(receipt.date)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Plg</span>
              <span className="truncate">
                {receipt.customer_name?.trim() || 'Umum'}
              </span>
            </div>
          </div>

          <div className="my-2.5 border-t border-dashed border-neutral-400" />

          <div className="space-y-1.5">
            {receipt.items.map((it, idx) => (
              <div key={idx}>
                <div className="font-medium">{it.name || 'Item'}</div>
                <div className="flex justify-between gap-2 text-[11px] text-neutral-700">
                  <span>
                    {it.qty} {it.unit || 'pcs'} × {formatIDR(it.unit_price)}
                  </span>
                  <span className="font-medium text-neutral-900">
                    {formatIDR(
                      Math.round(
                        (Number(it.qty) || 0) * (Number(it.unit_price) || 0),
                      ),
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="my-2.5 border-t border-dashed border-neutral-400" />

          <div className="space-y-0.5">
            {totals.discount > 0 && (
              <div className="flex justify-between gap-2 text-[11px]">
                <span>Diskon</span>
                <span>−{formatIDR(totals.discount)}</span>
              </div>
            )}
            <div className="flex justify-between gap-2 text-[13px] font-bold">
              <span>TOTAL</span>
              <span>{formatIDR(totals.total)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[11px]">
              <span>Bayar</span>
              <span>{formatPaymentMethod(receipt.payment_method)}</span>
            </div>
            {cashInfo && cashInfo.cashReceived != null && (
              <>
                <div className="flex justify-between gap-2 text-[11px]">
                  <span>Uang diterima</span>
                  <span className="tabular-nums">
                    {formatIDR(cashInfo.cashReceived)}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-[11px] font-semibold">
                  <span>{cashInfo.isShort ? 'Kurang' : 'Kembalian'}</span>
                  <span className="tabular-nums">
                    {formatIDR(
                      cashInfo.isShort ? cashInfo.shortage : cashInfo.change,
                    )}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="mt-3 text-center">
            <span className="inline-block rounded border border-neutral-800 px-2 py-0.5 text-[10px] font-bold tracking-wider">
              {statusText}
            </span>
            {profile?.receipt_footer && (
              <p className="mt-2 text-[11px] text-neutral-600">
                {profile.receipt_footer}
              </p>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="print-paper-host w-full">
      <div className="print-paper-card print-paper-a4 w-full rounded-md border border-neutral-300 bg-white p-5 text-[12px] leading-relaxed text-neutral-900 shadow-sm sm:p-6">
        <div className="flex flex-col justify-between gap-3 border-b border-neutral-200 pb-4 sm:flex-row print:flex-row">
          <div className="min-w-0">
            <div className="text-base font-bold text-neutral-900">
              {legalName}
            </div>
            <div className="text-neutral-600">{address}</div>
            <div className="text-neutral-600">
              Telp: {phone}
              {profile?.tax_id ? ` · NPWP: ${profile.tax_id}` : ''}
            </div>
          </div>
          <div className="shrink-0 sm:text-right print:text-right">
            <div className="text-lg font-bold tracking-wide text-neutral-900">
              INVOICE
            </div>
            <div>
              <b>No:</b> {receipt.number}
            </div>
            <div>
              <b>Tanggal:</b> {formatDateShortID(receipt.date)}
            </div>
            <div>
              <b>Jatuh tempo:</b>{' '}
              {formatDateShortID(receipt.due_date || receipt.date)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-bold tracking-wider text-neutral-500">
              DITAGIHKAN KEPADA
            </div>
            <div className="font-bold text-neutral-900">
              {receipt.customer_name?.trim() || 'Pelanggan'}
            </div>
            <div className="text-neutral-600">
              {receipt.customer_address?.trim() || '—'}
            </div>
            {receipt.customer_tax_id && (
              <div className="text-neutral-600">
                NPWP: {receipt.customer_tax_id}
              </div>
            )}
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
              receipt.voided_at
                ? 'border-neutral-300 bg-neutral-100 text-neutral-600'
                : receipt.status === 'paid'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                  : 'border-rose-300 bg-rose-50 text-rose-700'
            }`}
          >
            {statusText}
          </span>
        </div>

        <div className="mt-4 overflow-x-auto print:overflow-visible">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-y border-neutral-300 bg-neutral-50 text-[11px] font-semibold uppercase text-neutral-600">
                <th className="px-2 py-2">Deskripsi</th>
                <th className="hidden px-2 py-2 text-right sm:table-cell print:table-cell">Qty</th>
                <th className="hidden px-2 py-2 sm:table-cell print:table-cell">Satuan</th>
                <th className="hidden px-2 py-2 text-right sm:table-cell print:table-cell">Harga</th>
                <th className="px-2 py-2 text-right">Jumlah</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {receipt.items.map((it, idx) => (
                <tr key={idx}>
                  <td className="px-2 py-2">
                    <div className="font-medium">{it.name || 'Item'}</div>
                    <div className="text-[11px] text-neutral-500 sm:hidden print:hidden">
                      {it.qty} {it.unit || 'unit'} × {formatIDR(it.unit_price)}
                    </div>
                  </td>
                  <td className="hidden px-2 py-2 text-right tabular-nums sm:table-cell print:table-cell">
                    {it.qty}
                  </td>
                  <td className="hidden px-2 py-2 sm:table-cell print:table-cell">
                    {it.unit || 'unit'}
                  </td>
                  <td className="hidden px-2 py-2 text-right tabular-nums sm:table-cell print:table-cell">
                    {formatIDR(it.unit_price)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">
                    {formatIDR(
                      Math.round(
                        (Number(it.qty) || 0) * (Number(it.unit_price) || 0),
                      ),
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="print-avoid-break mt-4 flex flex-col justify-between gap-4 border-t border-neutral-200 pt-4 sm:flex-row print:flex-row">
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="text-[10px] font-bold tracking-wider text-neutral-500">
                TERBILANG
              </div>
              <div className="italic text-neutral-700">
                {terbilang(totals.total)}
              </div>
            </div>
            {(profile?.bank_name || profile?.bank_account_no) && (
              <div>
                <div className="text-[10px] font-bold tracking-wider text-neutral-500">
                  REKENING
                </div>
                <div className="text-neutral-800">
                  {profile?.bank_name || 'Bank'} ·{' '}
                  <b>{profile?.bank_account_no || '—'}</b> a.n.{' '}
                  {profile?.bank_account_name || legalName}
                </div>
              </div>
            )}
          </div>

          <div className="w-full shrink-0 space-y-1 sm:w-56 print:w-56">
            <div className="flex justify-between gap-2">
              <span className="text-neutral-600">Subtotal</span>
              <span className="tabular-nums">{formatIDR(totals.subtotal)}</span>
            </div>
            {totals.discount > 0 && (
              <div className="flex justify-between gap-2">
                <span className="text-neutral-600">Diskon</span>
                <span className="tabular-nums">
                  −{formatIDR(totals.discount)}
                </span>
              </div>
            )}
            {totals.taxRate > 0 && (
              <div className="flex justify-between gap-2">
                <span className="text-neutral-600">
                  PPN ({totals.taxRate}%)
                </span>
                <span className="tabular-nums">
                  {formatIDR(totals.taxAmount)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2 border-t border-neutral-300 pt-1.5 text-sm font-bold">
              <span>Total</span>
              <span className="tabular-nums">{formatIDR(totals.total)}</span>
            </div>
            {cashInfo && cashInfo.cashReceived != null && (
              <>
                <div className="flex justify-between gap-2 pt-0.5 text-[12px]">
                  <span className="text-neutral-600">Uang diterima</span>
                  <span className="tabular-nums">
                    {formatIDR(cashInfo.cashReceived)}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-[12px] font-semibold">
                  <span className="text-neutral-700">
                    {cashInfo.isShort ? 'Kurang' : 'Kembalian'}
                  </span>
                  <span className="tabular-nums">
                    {formatIDR(
                      cashInfo.isShort ? cashInfo.shortage : cashInfo.change,
                    )}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="print-avoid-break mt-6 flex justify-end">
          <div className="min-w-[160px] text-center">
            <div className="text-neutral-600">Hormat kami,</div>
            <div className="h-12" />
            <div className="font-bold text-neutral-900">
              {profile?.signatory_name || bizName}
            </div>
            {profile?.signatory_title && (
              <div className="text-[11px] text-neutral-600">
                {profile.signatory_title}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 rounded bg-neutral-100 px-3 py-1.5 text-center text-[11px] text-neutral-600">
          Dokumen ini adalah tagihan komersial, <b>bukan faktur pajak</b>.
        </div>
      </div>
    </div>
  )
}
