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
    title: 'Saku Pribadi & Bisnis',
    desc: 'Keuangan pribadi dan pembukuan usaha dipisahkan sepenuhnya per saku (transaksi, kategori, saldo awal, dan nota terpisah).',
  },
  {
    title: 'Dashboard & Catat Cepat',
    desc: 'Ringkasan pemasukan, pengeluaran, grafik perbandingan, serta form cepat mencatat transaksi harian lengkap dengan tombol Urungkan.',
  },
  {
    title: 'Nota & Invoice (Saku Bisnis)',
    desc: 'Buat Struk Thermal atau Invoice A4 siap cetak. Nota Lunas otomatis mencatat pemasukan; membatalkan nota juga membatalkan transaksinya.',
  },
  {
    title: 'Profil Usaha',
    desc: 'Mengatur kop dokumen, rekening bank, penanda tangan, ukuran kertas struk (58/80 mm), serta status PKP untuk PPN invoice.',
  },
  {
    title: 'Pengadaan, Vendor & Barang (Saku Bisnis)',
    desc: 'Alur 3 tahap: 1 Permintaan (PR) → 2 Penawaran (bandingkan dari daftar harga vendor, wajib alasan jika bukan termurah, disetujui/ditolak) → 3 Pesanan (terbitkan & cetak PO).',
  },
  {
    title: 'Batal & Arsip',
    desc: 'Transaksi dan nota dibatalkan beserta alasannya (tidak dihapus permanen), sedangkan kategori diarsipkan dan dapat dipulihkan.',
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
