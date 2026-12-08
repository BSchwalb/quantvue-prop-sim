import { buildSteps, groupByDay } from './equity'
import { computeMetrics, type Metrics } from './metrics'
import type { Period, ScaledTrade } from './types'

/**
 * Daily Loss Limit (accountweit, wie bei Tradovate):
 * Erreicht der Tagesverlust ab Kontostand bei Tagesbeginn – realisiert plus offene Buchverluste –
 * das Limit, werden sofort alle offenen Trades geschlossen und für den Rest des Tages keine neuen eröffnet.
 *
 * Annahmen (konsistent mit der Drawdown-Rechnung):
 * - Offene Verluste = Summe der MAEs aller offenen Trades (Worst Case: gleichzeitig, ab Einstieg)
 * - Bei Auslösung wird genau beim Limit liquidiert: die offenen Trades werden anteilig nach MAE so
 *   geschlossen, dass das Tagesergebnis −Limit beträgt (Slippage nicht berücksichtigt)
 * - Tag = Kalendertag des Ereignisses (Einstieg zählt zum Einstiegstag, Ausstieg zum Ausstiegstag)
 */
export interface DllReport {
  /** Tage, an denen das Limit ausgelöst hat */
  daysHit: string[]
  /** Trades, die vorzeitig liquidiert wurden */
  cut: number
  /** Trades, die wegen Sperre nicht eröffnet wurden */
  skipped: number
}

export function applyDailyLossLimit(trades: ScaledTrade[], limit: number | undefined): { trades: ScaledTrade[]; report: DllReport } {
  const report: DllReport = { daysHit: [], cut: 0, skipped: 0 }
  if (!limit || limit <= 0 || !trades.length) return { trades, report }

  const copies = trades.map((t) => ({ ...t }))
  type Ev = { t: number; open: boolean; tr: ScaledTrade }
  const evs: Ev[] = []
  for (const tr of copies) evs.push({ t: tr.entryT, open: true, tr }, { t: tr.exitT, open: false, tr })
  evs.sort((a, b) => a.t - b.t || Number(a.open) - Number(b.open))

  const skipped = new Set<ScaledTrade>()
  const open = new Set<ScaledTrade>()
  let bal = 0
  let curDay = ''
  let dayStart = 0
  let blocked = false

  for (const e of evs) {
    const x = e.tr
    const day = e.open ? x.day : x.exitDay
    if (day !== curDay) {
      curDay = day
      dayStart = bal
      blocked = false
    }
    if (e.open) {
      if (blocked) {
        skipped.add(x)
        report.skipped++
        continue
      }
      open.add(x)
    } else {
      // bereits liquidiert oder nie eröffnet
      if (!open.has(x) || x.exitT !== e.t) continue
      open.delete(x)
      bal += x.pnl
    }

    let sumMae = 0
    for (const o of open) sumMae += o.mae
    if (bal + sumMae - dayStart > -limit) continue

    // Limit erreicht: offene Trades so schließen, dass der Tag bei −Limit endet
    const needed = -limit - (bal - dayStart)
    const ratio = sumMae < 0 ? Math.min(1, Math.max(0, needed / sumMae)) : 0
    for (const o of open) {
      o.pnl = o.mae * ratio
      o.exitT = Math.max(e.t, o.entryT + 0.5)
      o.exitDay = day
      // liquidiert beim Erreichen des Limits -> kein tieferer Buchverlust
      o.mae = o.pnl
      o.mfe = Math.max(o.mfe, o.pnl, 0)
      o.win = o.pnl > 0
      bal += o.pnl
      report.cut++
    }
    open.clear()
    blocked = true
    if (report.daysHit[report.daysHit.length - 1] !== day) report.daysHit.push(day)
  }

  return { trades: copies.filter((t) => !skipped.has(t)).sort((a, b) => a.entryT - b.entryT), report }
}

export interface DllRow {
  /** undefined = ohne Limit */
  limit: number | undefined
  m: Metrics
  report: DllReport
  /** Jahre, in denen Monat/DD mit Limit besser (≥) ist als ohne – Robustheit statt Einmal-Treffer */
  yearsBetter: number
  years: number
}

/** Mehrere Limits durchrechnen (erste Zeile = ohne Limit), Trades bereits skaliert/geflattet */
/** Jahre des Zeitraums (angebrochene Jahre unter 3 Monaten zählen nicht) */
export function yearsOf(period: Period): Period[] {
  const years: Period[] = []
  for (let y = +period.from.slice(0, 4); y <= +period.to.slice(0, 4); y++) {
    const from = `${y}-01-01` > period.from ? `${y}-01-01` : period.from
    const to = `${y}-12-31` < period.to ? `${y}-12-31` : period.to
    // angebrochene Jahre unter 3 Monaten nicht werten
    if ((Date.parse(to) - Date.parse(from)) / 86400000 >= 90) years.push({ from, to })
  }
  return years
}

const inPeriod = (ts: ScaledTrade[], p: Period) => ts.filter((t) => t.day >= p.from && t.day <= p.to)

/** Ø Max DD (inkl. MAE) pro Jahr und größter Tagesverlust ab Tagesbeginn inkl. offener Verluste */
export function riskProfile(trades: ScaledTrade[], period: Period): { avgYearDD: number; worstDayLoss: number } {
  const ys = yearsOf(period)
  const dds = (ys.length ? ys : [period]).map((p) => computeMetrics(inPeriod(trades, p), p).maxDrawdown)
  let worst = 0
  for (const d of groupByDay(buildSteps(trades))) for (const s of d.steps) worst = Math.max(worst, -s.low)
  return { avgYearDD: dds.reduce((a, b) => a + b, 0) / dds.length, worstDayLoss: worst }
}

export function sweepDailyLoss(trades: ScaledTrade[], period: Period, limits: number[]): DllRow[] {
  const years = yearsOf(period)
  const inP = (ts: ScaledTrade[], p: Period) => ts.filter((t) => t.day >= p.from && t.day <= p.to)
  const baseYears = years.map((p) => computeMetrics(inP(trades, p), p).monthlyToDD)
  const rows: DllRow[] = [{ limit: undefined, m: computeMetrics(trades, period), report: { daysHit: [], cut: 0, skipped: 0 }, yearsBetter: years.length, years: years.length }]
  for (const limit of limits) {
    const r = applyDailyLossLimit(trades, limit)
    const yearsBetter = years.filter((p, i) => computeMetrics(inP(r.trades, p), p).monthlyToDD >= baseYears[i] - 1e-9).length
    rows.push({ limit, m: computeMetrics(r.trades, period), report: r.report, yearsBetter, years: years.length })
  }
  return rows
}

/**
 * Vorschlag für den Prüfbereich: 50–100 % des Ø Max DD pro Jahr, höchstens bis zum größten Tagesverlust
 * (darüber löst das Limit nie aus), runde Schritte (ca. 6–11 Stufen)
 */
export function suggestRange(avgDD: number, worstDayLoss = Infinity): { from: number; to: number; step: number } {
  const to = Math.max(100, Math.round(Math.min(avgDD, Math.ceil(worstDayLoss / 100) * 100) / 100) * 100)
  const raw = to / 2 / 10
  const step = [25, 50, 100, 200, 250, 500, 1000].find((s) => s >= raw) ?? 1000
  const from = Math.max(step, Math.round(to / 2 / step) * step)
  return { from, to, step }
}

export function limitsInRange(from: number, to: number, step: number): number[] {
  const out: number[] = []
  if (step <= 0 || from <= 0 || to < from) return out
  for (let v = from; v <= to + 1e-9 && out.length < 50; v += step) out.push(Math.round(v))
  return out
}
