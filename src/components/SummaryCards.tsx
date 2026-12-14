import { TrendingUp, TrendingDown, Wallet } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { FadeItem, FadeStagger } from '@/components/FadeUp'
import { fmtIn, fmtNet, fmtOut, formatIDR } from '@/utils/format'

interface Props {
  income: number
  expense: number
  balanceLabel?: string
  incomeNote?: string
  balanceNote?: string
  mobileHeaderLabel?: string
}

export default function SummaryCards({
  income,
  expense,
  balanceLabel = 'Saldo',
  incomeNote,
  balanceNote,
  mobileHeaderLabel = 'Ringkasan periode',
}: Props) {
  const balance = income - expense

  return (
    <>
      {/* Kartu ringkas mobile sesuai acuan mockup v4 */}
      <Card className="p-4 md:hidden">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{mobileHeaderLabel}</p>
            <p
              className={`mt-0.5 break-words text-[22px] font-bold leading-tight tabular-nums ${
                balance >= 0 ? 'text-income-foreground' : 'text-expense-foreground'
              }`}
            >
              {balance >= 0 ? '' : '\u2212'}
              {formatIDR(Math.abs(balance))}
            </p>
          </div>
          <Badge
            variant="outline"
            className={
              balance >= 0
                ? 'border-transparent bg-income-muted text-income-foreground'
                : 'border-transparent bg-expense-muted text-expense-foreground'
            }
          >
            {balance >= 0 ? 'Surplus' : 'Defisit'}
          </Badge>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Masuk</p>
            <p className="break-words text-xs font-semibold leading-snug tabular-nums text-income-foreground">
              {fmtIn(income)}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Keluar</p>
            <p className="break-words text-xs font-semibold leading-snug tabular-nums text-expense-foreground">
              {fmtOut(expense)}
            </p>
          </div>
          <div className="col-span-2 flex min-w-0 items-baseline justify-between gap-2 border-t border-border/60 pt-2">
            <p className="shrink-0 text-xs text-muted-foreground">
              {balanceLabel}
            </p>
            <p
              className={`break-words text-right text-xs font-semibold leading-snug tabular-nums ${
                balance >= 0 ? 'text-income-foreground' : 'text-expense-foreground'
              }`}
            >
              {fmtNet(balance)}
            </p>
          </div>
        </div>
        {(incomeNote || balanceNote) && (
          <p className="mt-2 text-xs leading-snug text-muted-foreground">
            {incomeNote ?? balanceNote}
          </p>
        )}
      </Card>

      {/* Desktop: 3 kartu sejajar */}
      <FadeStagger className="hidden gap-3 md:grid md:grid-cols-3">
        <FadeItem index={0}>
          <Card className="flex h-full min-w-0 flex-col justify-start p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Pemasukan
              </span>
              <span className="grid h-8 w-8 place-items-center rounded-md bg-income-muted text-income-foreground">
                <TrendingUp className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2 break-words text-base font-bold leading-tight tabular-nums text-income-foreground lg:text-[22px]">
              {fmtIn(income)}
            </p>
            {incomeNote && (
              <p className="mt-1 text-xs leading-snug text-muted-foreground">
                {incomeNote}
              </p>
            )}
          </Card>
        </FadeItem>

        <FadeItem index={1}>
          <Card className="flex h-full min-w-0 flex-col justify-start p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Pengeluaran
              </span>
              <span className="grid h-8 w-8 place-items-center rounded-md bg-expense-muted text-expense-foreground">
                <TrendingDown className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2 break-words text-base font-bold leading-tight tabular-nums text-expense-foreground lg:text-[22px]">
              {fmtOut(expense)}
            </p>
          </Card>
        </FadeItem>

        <FadeItem index={2}>
          <Card className="flex h-full min-w-0 flex-col justify-start p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {balanceLabel}
              </span>
              <span
                className={`grid h-8 w-8 place-items-center rounded-md ${
                  balance >= 0
                    ? 'bg-secondary text-secondary-foreground'
                    : 'bg-expense-muted text-expense-foreground'
                }`}
              >
                <Wallet className="h-4 w-4" />
              </span>
            </div>
            <p
              className={`mt-2 break-words text-base font-bold leading-tight tabular-nums lg:text-[22px] ${
                balance >= 0 ? 'text-income-foreground' : 'text-expense-foreground'
              }`}
            >
              {fmtNet(balance)}
            </p>
            {balanceNote && (
              <p className="mt-1 text-xs leading-snug text-muted-foreground">
                {balanceNote}
              </p>
            )}
          </Card>
        </FadeItem>
      </FadeStagger>
    </>
  )
}
