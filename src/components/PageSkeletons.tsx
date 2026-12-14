import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export function AppShellSkeleton() {
  return (
    <div className="flex min-h-screen w-full bg-background">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar p-4 md:flex">
        <div className="flex items-center gap-2 px-1 py-2">
          <Skeleton className="h-7 w-7 rounded-md" />
          <Skeleton className="h-5 w-28" />
        </div>
        <div className="mt-6 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full rounded-lg" />
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4 md:px-6">
          <Skeleton className="h-5 w-32" />
          <div className="flex gap-2">
            <Skeleton className="h-9 w-9 rounded-md" />
            <Skeleton className="h-9 w-9 rounded-md" />
          </div>
        </header>
        <main className="bg-main-grid mx-auto w-full max-w-content flex-1 p-4 md:p-6">
          <DashboardSkeleton />
        </main>
      </div>
    </div>
  )
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-36 md:block" />
        <Skeleton className="h-9 w-64 rounded-lg" />
      </div>

      {/* Mobile ringkas */}
      <Card className="p-4 md:hidden">
        <div className="flex items-center justify-between">
          <div className="space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-36" />
          </div>
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </Card>

      {/* Desktop 3 KPI */}
      <div className="hidden grid-cols-3 gap-3 md:grid">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="mt-2 h-7 w-36" />
            <Skeleton className="mt-2 h-3 w-20" />
          </Card>
        ))}
      </div>

      {/* Catat cepat */}
      <Card className="p-4">
        <div className="flex flex-wrap justify-between gap-2">
          <Skeleton className="h-9 w-48 rounded-lg" />
          <Skeleton className="h-9 w-40 rounded-lg" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-24 rounded-full" />
          ))}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[180px_1fr_auto]">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-24" />
        </div>
      </Card>

      {/* Dua grafik utama */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-8 w-28 rounded-lg" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64 w-full rounded-lg" />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-8 w-28 rounded-lg" />
          </CardHeader>
          <CardContent className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-md" />
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Tren */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-9 w-40 rounded-md" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-56 w-full rounded-lg" />
        </CardContent>
      </Card>
    </div>
  )
}

export function TransactionsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Skeleton className="hidden h-7 w-36 md:block" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-9 rounded-md" />
          <Skeleton className="h-9 w-36 rounded-md" />
          <Skeleton className="h-9 w-9 rounded-md" />
          <Skeleton className="h-9 w-32 rounded-md" />
        </div>
      </div>

      <div className="hidden grid-cols-3 gap-3 md:grid">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="mt-2 h-7 w-36" />
          </Card>
        ))}
      </div>
      <Card className="p-4 md:hidden">
        <div className="grid grid-cols-3 gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <Card className="p-3">
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-9 min-w-[200px] flex-1" />
              <Skeleton className="h-9 w-32" />
              <Skeleton className="h-9 w-32" />
            </div>
          </Card>
          {Array.from({ length: 2 }).map((_, g) => (
            <div key={g} className="space-y-2">
              <div className="flex justify-between px-1">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-3.5 w-24" />
              </div>
              <Card className="divide-y divide-border overflow-hidden">
                {Array.from({ length: 3 }).map((_, r) => (
                  <div key={r} className="flex items-center gap-3 px-4 py-3">
                    <Skeleton className="h-9 w-9 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-44" />
                      <Skeleton className="h-3 w-28" />
                    </div>
                    <Skeleton className="h-4 w-24" />
                  </div>
                ))}
              </Card>
            </div>
          ))}
        </div>
        <Card className="hidden h-fit p-4 lg:block">
          <Skeleton className="mb-3 h-5 w-28" />
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-md" />
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}

export function CategoriesSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-32 md:block" />
        <Skeleton className="h-9 w-36 rounded-md" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Array.from({ length: 2 }).map((_, c) => (
          <Card key={c}>
            <CardHeader className="border-b border-border py-3">
              <Skeleton className="h-5 w-32" />
            </CardHeader>
            <CardContent className="space-y-2.5 pt-4">
              {Array.from({ length: 4 }).map((_, r) => (
                <Skeleton key={r} className="h-10 w-full rounded-md" />
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

export function ImportExportSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="hidden h-7 w-40 md:block" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="space-y-3 p-4">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-9 w-full" />
        </Card>
        <Card className="space-y-3 p-4">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-36 w-full rounded-lg" />
        </Card>
      </div>
    </div>
  )
}

export function ReceiptsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-40 md:block" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-52 rounded-lg" />
          <Skeleton className="h-9 w-28 rounded-md" />
        </div>
      </div>
      <div className="hidden grid-cols-3 gap-3 md:grid">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="mt-2 h-7 w-32" />
          </Card>
        ))}
      </div>
      <Card className="p-4 md:hidden">
        <div className="grid grid-cols-3 gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border py-3.5">
          <Skeleton className="h-5 w-28" />
        </CardHeader>
        <CardContent className="space-y-2.5 pt-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-11 w-full rounded-md" />
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

export function BusinessProfileSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="hidden h-7 w-36 md:block" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[400px_1fr]">
        <Card className="space-y-3 p-4">
          <Skeleton className="h-5 w-28" />
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </Card>
        <Card className="space-y-3 p-4">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-[460px] w-full rounded-lg" />
        </Card>
      </div>
    </div>
  )
}

export function VendorsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-28 md:block" />
        <div className="flex items-center gap-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-9 w-32 rounded-md" />
        </div>
      </div>
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border py-3.5">
          <Skeleton className="h-5 w-36" />
        </CardHeader>
        <CardContent className="space-y-2.5 pt-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-md" />
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

export function ItemsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-28 md:block" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-9 w-28 rounded-md" />
          <Skeleton className="h-9 w-32 rounded-md" />
        </div>
      </div>
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border py-3.5">
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent className="space-y-2.5 pt-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-11 w-full rounded-md" />
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

export function ProcurementSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-36 md:block" />
        <Skeleton className="h-9 w-36 rounded-md" />
      </div>
      <div className="grid grid-cols-3 gap-2 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-16 w-full rounded-lg" />
        ))}
      </div>
      <Card className="overflow-hidden">
        <CardHeader className="flex-row items-center justify-between border-b border-border py-3.5">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-9 w-44 rounded-lg" />
        </CardHeader>
        <CardContent className="space-y-2.5 pt-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-md" />
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

export function ProcurementSummarySkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="hidden h-7 w-32 md:block" />
        <Skeleton className="h-9 w-28 rounded-md" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="mt-2 h-7 w-32" />
            <Skeleton className="mt-2 h-3 w-36" />
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <Card key={i} className="overflow-hidden">
            <CardHeader className="border-b border-border py-3.5">
              <Skeleton className="h-5 w-36" />
            </CardHeader>
            <CardContent className="space-y-3 pt-4">
              {Array.from({ length: 3 }).map((__, j) => (
                <Skeleton key={j} className="h-12 w-full rounded-md" />
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
