import { Link } from 'react-router-dom'
import { ArrowLeft, House, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function NotFoundPage() {
  return (
    <main className="grid min-h-[75vh] place-items-center bg-background px-4 py-12 text-center text-foreground">
      <section className="w-full max-w-md space-y-4">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-xl border border-border bg-card text-primary">
          <SearchX className="h-7 w-7" strokeWidth={1.7} />
        </div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Error 404
        </p>
        <h1 className="text-[22px] font-bold tracking-tight">
          Halaman tidak ditemukan
        </h1>
        <p className="text-sm text-muted-foreground">
          Halaman yang Anda cari tidak tersedia atau belum dibuka pada fase
          saat ini.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Button asChild>
            <Link to="/">
              <House className="h-4 w-4" />
              Kembali ke Dashboard
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => window.history.back()}
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali
          </Button>
        </div>
      </section>
    </main>
  )
}
