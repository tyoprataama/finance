import type { PurchaseOrder, PurchaseRequest, Quote, Workspace } from '@/types'
import { formatDateShortID, formatIDR } from '@/utils/format'
import { terbilang } from '@/utils/receipt'
import { calcLineAmount, calcQuoteTotal } from '@/utils/procurement'

interface PurchaseOrderPaperProps {
  profile: Workspace | null
  po: PurchaseOrder
  vendorCity?: string | null
}

/**
 * Kertas cetak Surat Pesanan Pembelian A4 (dikecualikan dari komponen shadcn
 * sesuai Bagian 3). Dicetak melalui portal `.print-only-sheet` di luar Dialog.
 */
export function PurchaseOrderPaper({
  profile,
  po,
  vendorCity,
}: PurchaseOrderPaperProps) {
  const bizName = profile?.legal_name || profile?.name || 'Usaha Saya'
  const address = profile?.address || 'Alamat usaha belum diisi'
  const phone = profile?.phone || '—'
  const signer = profile?.signatory_name || profile?.name || 'Pemilik Usaha'
  const subtotal = calcLineAmount(po.qty_ordered, po.unit_price)
  const total = calcQuoteTotal(po.qty_ordered, po.unit_price, po.shipping)

  return (
    <div className="print-paper-host w-full">
      <div className="print-paper-card print-paper-a4 w-full rounded-md border border-neutral-300 bg-white p-5 text-[12px] leading-relaxed text-neutral-900 shadow-sm sm:p-6">
        <div className="flex flex-col justify-between gap-3 border-b border-neutral-200 pb-4 sm:flex-row print:flex-row">
          <div className="min-w-0">
            <div className="text-base font-bold text-neutral-900">{bizName}</div>
            <div className="text-neutral-600">{address}</div>
            <div className="text-neutral-600">Telp: {phone}</div>
          </div>
          <div className="shrink-0 sm:text-right print:text-right">
            <div className="text-lg font-bold tracking-wide text-neutral-900">
              PESANAN PEMBELIAN
            </div>
            <div>
              <b>No PO:</b> {po.number}
            </div>
            <div>
              <b>Tanggal:</b> {formatDateShortID(po.date)} · <b>ETA:</b>{' '}
              {formatDateShortID(po.eta_date)}
            </div>
            {po.voided_at && (
              <div className="mt-1 inline-block rounded border border-rose-400 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                DIBATALKAN
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
          <div className="min-w-0">
            <div className="text-[10px] font-bold tracking-wider text-neutral-500">
              VENDOR
            </div>
            <div className="font-bold text-neutral-900">{po.vendor_name}</div>
            <div className="text-neutral-600">
              {vendorCity ? `${vendorCity} · ` : ''}Termin:{' '}
              <b>{po.payment_term || 'Net 14'}</b>
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-bold tracking-wider text-neutral-500">
              ALAMAT KIRIM
            </div>
            <div className="text-neutral-800">{po.ship_to || address}</div>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto print:overflow-visible">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-y border-neutral-300 bg-neutral-50 text-[11px] font-semibold uppercase text-neutral-600">
                <th className="px-2 py-2">Barang</th>
                <th className="hidden px-2 py-2 text-right sm:table-cell print:table-cell">
                  Jumlah
                </th>
                <th className="hidden px-2 py-2 sm:table-cell print:table-cell">
                  Satuan
                </th>
                <th className="hidden px-2 py-2 text-right sm:table-cell print:table-cell">
                  Harga
                </th>
                <th className="px-2 py-2 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              <tr>
                <td className="px-2 py-2">
                  <div className="font-medium">{po.item_name}</div>
                  <div className="text-[11px] text-neutral-500 sm:hidden print:hidden">
                    {po.qty_ordered} {po.unit} × {formatIDR(po.unit_price)}
                  </div>
                </td>
                <td className="hidden px-2 py-2 text-right tabular-nums sm:table-cell print:table-cell">
                  {po.qty_ordered}
                </td>
                <td className="hidden px-2 py-2 sm:table-cell print:table-cell">
                  {po.unit}
                </td>
                <td className="hidden px-2 py-2 text-right tabular-nums sm:table-cell print:table-cell">
                  {formatIDR(po.unit_price)}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">
                  {formatIDR(subtotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="print-avoid-break mt-4 flex flex-col justify-between gap-4 border-t border-neutral-200 pt-4 sm:flex-row print:flex-row">
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="text-[10px] font-bold tracking-wider text-neutral-500">
                SYARAT TERIMA
              </div>
              <div className="text-neutral-700">
                {po.receive_terms ||
                  'Periksa fisik & kemasan saat bongkar barang.'}
              </div>
            </div>
            <div className="italic text-neutral-700">{terbilang(total)}</div>
          </div>
          <div className="w-full shrink-0 space-y-1 sm:w-56 print:w-56">
            <div className="flex justify-between gap-2">
              <span className="text-neutral-600">Subtotal barang</span>
              <span className="tabular-nums">{formatIDR(subtotal)}</span>
            </div>
            {po.shipping > 0 && (
              <div className="flex justify-between gap-2">
                <span className="text-neutral-600">Ongkir</span>
                <span className="tabular-nums">{formatIDR(po.shipping)}</span>
              </div>
            )}
            <div className="flex justify-between gap-2 border-t border-neutral-300 pt-1.5 text-sm font-bold">
              <span>Total PO</span>
              <span className="tabular-nums">{formatIDR(total)}</span>
            </div>
          </div>
        </div>

        <div className="print-avoid-break mt-6 flex flex-wrap justify-between gap-6">
          <div className="min-w-[160px] text-center">
            <div className="text-neutral-600">Disetujui oleh,</div>
            <div className="h-12" />
            <div className="font-bold text-neutral-900">{signer}</div>
          </div>
          <div className="min-w-[160px] text-center">
            <div className="text-neutral-600">Konfirmasi vendor,</div>
            <div className="h-12" />
            <div className="font-bold text-neutral-900">{po.vendor_name}</div>
          </div>
        </div>
      </div>
    </div>
  )
}

interface ApprovalSheetPaperProps {
  profile: Workspace | null
  pr: PurchaseRequest
  chosenQuote: Quote | null
}

/**
 * Kertas cetak Lembar Persetujuan PR A4.
 */
export function ApprovalSheetPaper({
  profile,
  pr,
  chosenQuote,
}: ApprovalSheetPaperProps) {
  const bizName = profile?.legal_name || profile?.name || 'Usaha Saya'
  const address = profile?.address || 'Alamat usaha belum diisi'
  const value = chosenQuote
    ? calcQuoteTotal(pr.qty, chosenQuote.unit_price, chosenQuote.shipping)
    : calcLineAmount(pr.qty, pr.ref_price)

  const statusText = pr.voided_at
    ? 'DIBATALKAN'
    : pr.approval_status === 'approved'
      ? 'DISETUJUI'
      : pr.approval_status === 'rejected'
        ? 'DITOLAK'
        : 'MENUNGGU'

  return (
    <div className="print-paper-host w-full">
      <div className="print-paper-card print-paper-a4 w-full rounded-md border border-neutral-300 bg-white p-5 text-[12px] leading-relaxed text-neutral-900 shadow-sm sm:p-6">
        <div className="flex flex-col justify-between gap-3 border-b border-neutral-200 pb-4 sm:flex-row print:flex-row">
          <div className="min-w-0">
            <div className="text-base font-bold text-neutral-900">{bizName}</div>
            <div className="text-neutral-600">{address}</div>
          </div>
          <div className="shrink-0 sm:text-right print:text-right">
            <div className="text-base font-bold tracking-wide text-neutral-900">
              LEMBAR PERSETUJUAN
            </div>
            <div>
              <b>Ref PR:</b> {pr.number}
            </div>
            <div>
              <b>Tanggal:</b> {formatDateShortID(pr.date)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div>
              <b>Peminta:</b> {pr.requester}
            </div>
            <div>
              <b>Penyetuju:</b> {pr.approver}
            </div>
            {pr.note && (
              <div className="text-neutral-600">
                <b>Keperluan:</b> {pr.note}
              </div>
            )}
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
              pr.approval_status === 'approved' && !pr.voided_at
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : pr.approval_status === 'rejected' || pr.voided_at
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            {statusText}
          </span>
        </div>

        <div className="mt-4 overflow-x-auto print:overflow-visible">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-y border-neutral-300 bg-neutral-50 text-[11px] font-semibold uppercase text-neutral-600">
                <th className="px-2 py-2">Barang</th>
                <th className="px-2 py-2 text-right">Jumlah</th>
                <th className="px-2 py-2">Vendor terpilih</th>
                <th className="px-2 py-2 text-right">Nilai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              <tr>
                <td className="px-2 py-2 font-medium">{pr.item_name}</td>
                <td className="px-2 py-2 text-right tabular-nums">
                  {pr.qty} {pr.unit}
                </td>
                <td className="px-2 py-2">
                  {chosenQuote ? chosenQuote.vendor_name : '— (Acuan)'}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums">
                  {formatIDR(value)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="print-avoid-break mt-4 flex flex-col justify-between gap-4 border-t border-neutral-200 pt-4 sm:flex-row print:flex-row">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="italic text-neutral-700">{terbilang(value)}</div>
            {pr.reason_non_cheapest && (
              <div className="text-[11px] text-neutral-600">
                <b>Alasan non-termurah:</b> {pr.reason_non_cheapest}
              </div>
            )}
            {pr.approval_note && (
              <div className="text-[11px] text-neutral-600">
                <b>
                  {pr.approval_status === 'rejected'
                    ? 'Catatan penolakan:'
                    : 'Alasan persetujuan:'}
                </b>{' '}
                {pr.approval_note}
              </div>
            )}
          </div>
          <div className="w-full shrink-0 sm:w-52 print:w-52">
            <div className="flex justify-between gap-2 text-sm font-bold">
              <span>Total</span>
              <span className="tabular-nums">{formatIDR(value)}</span>
            </div>
          </div>
        </div>

        <div className="print-avoid-break mt-6 flex flex-wrap justify-between gap-6">
          <div className="min-w-[160px] text-center">
            <div className="text-neutral-600">Peminta,</div>
            <div className="h-12" />
            <div className="font-bold text-neutral-900">{pr.requester}</div>
          </div>
          <div className="min-w-[160px] text-center">
            <div className="text-neutral-600">Penyetuju,</div>
            <div className="h-12" />
            <div className="font-bold text-neutral-900">{pr.approver}</div>
          </div>
        </div>
      </div>
    </div>
  )
}
