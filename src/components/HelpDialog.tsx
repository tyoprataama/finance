import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface HelpDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const TERMS = [
  {
    title: 'Dashboard & Catat Cepat',
    desc: 'Ringkasan pemasukan, pengeluaran, grafik perbandingan, dan form cepat untuk mencatat transaksi harian dalam hitungan detik.',
  },
  {
    title: 'Transaksi & Pencarian',
    desc: 'Daftar pemasukan/pengeluaran bulanan. Kolom cari mendukung pencarian lintas seluruh waktu tanpa terbatasi bulan yang dibuka.',
  },
  {
    title: 'Saldo Awal (Sisa Bulan Lalu)',
    desc: 'Dihitung otomatis dari sisa bulan sebelumnya dan digabung ke pemasukan bulan berjalan. Bisa diubah manual per bulan jika perlu.',
  },
  {
    title: 'Kategori',
    desc: 'Kelompok pemasukan dan pengeluaran yang dipakai pada filter, grafik rincian, serta tren per kategori.',
  },
  {
    title: 'Impor / Ekspor',
    desc: 'Ekspor laporan rapi ke Excel (.xlsx), PDF, atau Word (.docx), serta impor mutasi dari Excel/CSV.',
  },
]

export function HelpDialog({ open, onOpenChange }: HelpDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Panduan Singkat</DialogTitle>
          <DialogDescription>
            Arti istilah dan cara kerja fitur di aplikasi.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          {TERMS.map((item) => (
            <div
              key={item.title}
              className="rounded-md border border-border bg-muted/40 p-3"
            >
              <p className="font-semibold text-foreground">{item.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{item.desc}</p>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Mengerti</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
