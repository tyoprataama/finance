import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** [label, nilai, lebar penuh?]. Baris yang nilainya kosong tidak ditampilkan. */
export type DetailRow = [label: string, value: ReactNode, wide?: boolean]

/** Pasangan label dan nilai untuk semua layar detail, supaya ukuran hurufnya seragam. */
export function DetailList({
  rows,
  className,
}: {
  rows: DetailRow[]
  className?: string
}) {
  const shown = rows.filter(([, value]) => value != null && value !== '' && value !== false)
  if (shown.length === 0) return null
  return (
    <dl className={cn('grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3', className)}>
      {shown.map(([label, value, wide]) => (
        <div key={label} className={cn('min-w-0', wide && 'col-span-full')}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words text-sm tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
