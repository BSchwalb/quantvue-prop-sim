import { buildSteps, scaleLegs, type Library } from './equity'
import { flattenLibrary, type FlattenOpts } from './flatten'
import { applyDailyLossLimit } from './dailyLoss'
import { computeMetrics, type Metrics } from './metrics'
import { clampPeriod } from './registry'
import type { Leg, Period, ScaledTrade, StrategyMeta } from './types'

/** Kennzahlen eines Leg-Sets im Zeitraum (auf den Datenbereich beschränkt, ggf. mit Flatten) */
export function evalLegs(lib: Library, legs: Leg[], period: Period, flat: FlattenOpts, dll?: number): Metrics {
  const p = clampPeriod(legs, period, lib) ?? period
  return computeMetrics(stackTrades(lib, legs, p, flat, dll), p)
}

/** Trades eines Leg-Sets: Flatten bei gleichem Symbol, danach accountweites Daily Loss Limit */
export function stackTrades(lib: Library, legs: Leg[], p: Period, flat: FlattenOpts, dll?: number): ScaledTrade[] {
  const fl = legs.length > 1 ? flattenLibrary(lib, legs, flat).lib : lib
  return applyDailyLossLimit(scaleLegs(fl, legs, p), dll).trades
}

export interface Daily {
  days: string[]
  /** realisierter Gewinn/Verlust des Tages */
  pnl: number[]
  /** tiefster Drawdown des Tages vom realisierten Höchststand inkl. offener Verluste (≥ 0) */
  dd: number[]
}

const isWeekday = (d: string) => {
  const w = new Date(d + 'T00:00:00Z').getUTCDay()
  return w > 0 && w < 6
}

/** Tagesreihen (alle Werktage im Zeitraum plus Tage mit Trades, z. B. Sonntag-Abend-Sessions) */
export function dailyRisk(trades: ScaledTrade[], period: Period): Daily {
  const steps = buildSteps(trades)
  const set = new Set<string>()
  for (let d = new Date(period.from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= period.to; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10)
    if (isWeekday(s)) set.add(s)
  }
  for (const s of steps) if (s.day >= period.from && s.day <= period.to) set.add(s.day)
  const days = [...set].sort()
  const pnl: number[] = []
  const dd: number[] = []
  let i = 0
  let peak = 0
  let close = 0
  for (const day of days) {
    const open = close
    let worst = peak - close
    while (i < steps.length && steps[i].day <= day) {
      const s = steps[i++]
      worst = Math.max(worst, peak - s.low)
      close = s.close
      peak = Math.max(peak, close)
    }
    pnl.push(close - open)
    dd.push(Math.max(0, worst))
  }
  return { days, pnl, dd }
}

export function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length)
  if (n < 3) return 0
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let cov = 0
  let va = 0
  let vb = 0
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma
    const y = b[i] - mb
    cov += x * y
    va += x * x
    vb += y * y
  }
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0
}

/** Anteil der Trades von a, die zeitlich mit mindestens einem Trade von b überlappen */
export function timeOverlap(a: ScaledTrade[], b: ScaledTrade[]): number {
  if (!a.length || !b.length) return 0
  const bs = [...b].sort((x, y) => x.entryT - y.entryT)
  let hit = 0
  for (const t of a) {
    for (const o of bs) {
      if (o.entryT >= t.exitT) break
      if (o.exitT > t.entryT) {
        hit++
        break
      }
    }
  }
  return hit / a.length
}

/** Werte von b an den n schlechtesten Tagen von a (nach Tagesergebnis), summiert */
export function onWorstDays(a: Daily, b: Daily, n = 10): { a: number; b: number } {
  const idx = a.pnl
    .map((v, i) => [v, i] as const)
    .filter(([v]) => v < 0)
    .sort((x, y) => x[0] - y[0])
    .slice(0, n)
  const bByDay = new Map(b.days.map((d, i) => [d, b.pnl[i]]))
  let sa = 0
  let sb = 0
  for (const [v, i] of idx) {
    sa += v
    sb += bByDay.get(a.days[i]) ?? 0
  }
  return { a: sa, b: sb }
}

/** Algo-Familie für das Slot-Limit (Profile derselben Familie belegen einen Slot) */
export const familyOf = (m: StrategyMeta | undefined) => (m?.algo?.trim() || m?.name || '?')

export function familiesOf(lib: Library, legs: Leg[]): string[] {
  return [...new Set(legs.map((l) => familyOf(lib.meta[l.strategyId])))]
}

export interface Snapshot {
  netProfit: number
  avgMonthly: number
  maxDrawdown: number
  monthlyToDD: number
}
const snap = (m: Metrics): Snapshot => ({ netProfit: m.netProfit, avgMonthly: m.avgMonthly, maxDrawdown: m.maxDrawdown, monthlyToDD: m.monthlyToDD })

export interface CandidateStat {
  leg: Leg
  period: Period
  /** Korrelation Tages-P&L Kandidat vs. Stack */
  corrPnl: number
  /** Korrelation der Drawdown-Verläufe (inkl. MAE) */
  corrDD: number
  /** Anteil der Kandidaten-Trades, die gleichzeitig mit Stack-Trades offen sind */
  overlap: number
  /** teilt sich ein Symbol mit einem Stack-Algo */
  sameSymbol: boolean
  /** Summe Kandidat an den 10 schlechtesten Stack-Tagen (positiv = gleicht aus) */
  worstDays: { stack: number; cand: number }
  solo: Snapshot
  base: Snapshot
  with: Snapshot
  /** zusätzlicher Max DD durch den Kandidaten, Anteil an seinem eigenen Max DD (≤ 0 = senkt den DD) */
  ddAbsorb: number
  newSlot: boolean
  exceedsSlots: boolean
  warnings: string[]
  verdict: 'good' | 'ok' | 'bad'
}

export interface MemberStat {
  leg: Leg
  trades: number
  /** Gewinn dieses Algos im Stack (nach Flatten) */
  net: number
  share: number
  solo: Snapshot
  /** Stack ohne diesen Algo */
  without: Snapshot
  corrPnl: number
  corrDD: number
  /** vorzeitig geschlossene Trades dieses Algos im Stack */
  flattened: number
}

export interface StackAnalysis {
  period: Period | null
  full: Snapshot | null
  families: string[]
  members: MemberStat[]
  candidates: CandidateStat[]
  /** paarweise Korrelation (Tages-P&L oben rechts, Drawdown unten links) */
  matrix: { ids: string[]; pnl: number[][]; dd: number[][] }
}

const solo = (lib: Library, leg: Leg, p: Period) => scaleLegs(lib, [leg], p)

export function analyzeStack(
  lib: Library,
  legs: Leg[],
  candidates: Leg[],
  period: Period,
  flat: FlattenOpts,
  slotLimit: number,
  dll?: number,
): StackAnalysis {
  const families = familiesOf(lib, legs)
  const p = legs.length ? clampPeriod(legs, period, lib) : null

  // --- Mitglieder ---
  const members: MemberStat[] = []
  let full: Snapshot | null = null
  const matrix: StackAnalysis['matrix'] = { ids: legs.map((l) => l.strategyId), pnl: [], dd: [] }
  if (p) {
    const fl = legs.length > 1 ? flattenLibrary(lib, legs, flat) : { lib, report: null }
    const all = applyDailyLossLimit(scaleLegs(fl.lib, legs, p), dll).trades
    const fm = computeMetrics(all, p)
    full = snap(fm)
    const daily = legs.map((l) => dailyRisk(solo(lib, l, p), p))
    matrix.pnl = legs.map((_, i) => legs.map((_, j) => (i === j ? 1 : pearson(daily[i].pnl, daily[j].pnl))))
    matrix.dd = legs.map((_, i) => legs.map((_, j) => (i === j ? 1 : pearson(daily[i].dd, daily[j].dd))))
    legs.forEach((l, i) => {
      const mine = all.filter((t) => t.strategyId === l.strategyId)
      const net = mine.reduce((s, t) => s + t.pnl, 0)
      const rest = legs.filter((_, j) => j !== i)
      const restTrades = rest.length ? stackTrades(lib, rest, p, flat, dll) : []
      const restDaily = dailyRisk(restTrades, p)
      members.push({
        leg: l,
        trades: mine.length,
        net,
        share: fm.netProfit !== 0 ? net / fm.netProfit : 0,
        solo: snap(computeMetrics(solo(lib, l, p), p)),
        without: snap(computeMetrics(restTrades, p)),
        corrPnl: rest.length ? pearson(daily[i].pnl, restDaily.pnl) : 0,
        corrDD: rest.length ? pearson(daily[i].dd, restDaily.dd) : 0,
        flattened: fl.report ? fl.report.changes.filter((c) => c.strategyId === l.strategyId).length : 0,
      })
    })
  }

  // --- Kandidaten ---
  const out: CandidateStat[] = []
  const symbols = new Set(legs.map((l) => lib.meta[l.strategyId]?.instrument))
  for (const c of candidates) {
    const meta = lib.meta[c.strategyId]
    if (!meta || c.qty <= 0) continue
    const all = [...legs, c]
    const cp = clampPeriod(all, period, lib)
    if (!cp) continue
    const baseM = legs.length ? evalLegs(lib, legs, cp, flat, dll) : null
    const withM = evalLegs(lib, all, cp, flat, dll)
    const candTrades = solo(lib, c, cp)
    const soloM = computeMetrics(candTrades, cp)
    const st = legs.length ? stackTrades(lib, legs, cp, flat, dll) : []
    const sd = dailyRisk(st, cp)
    const cd = dailyRisk(candTrades, cp)
    const base = baseM ? snap(baseM) : { netProfit: 0, avgMonthly: 0, maxDrawdown: 0, monthlyToDD: 0 }
    const w = snap(withM)
    const fam = familyOf(meta)
    const newSlot = !families.includes(fam)
    const exceedsSlots = newSlot && families.length >= slotLimit
    const corrPnl = legs.length ? pearson(cd.pnl, sd.pnl) : 0
    const corrDD = legs.length ? pearson(cd.dd, sd.dd) : 0
    const overlap = timeOverlap(candTrades, st)
    const sameSymbol = symbols.has(meta.instrument)
    const ddAbsorb = soloM.maxDrawdown > 0 ? (w.maxDrawdown - base.maxDrawdown) / soloM.maxDrawdown : 0
    const warnings: string[] = []
    if (corrPnl >= 0.5) warnings.push(`stark korreliert (${corrPnl.toFixed(2)})`)
    else if (corrPnl >= 0.3) warnings.push(`korreliert (${corrPnl.toFixed(2)})`)
    if (corrDD >= 0.6) warnings.push('Drawdowns laufen gemeinsam')
    if (sameSymbol && overlap >= 0.3) warnings.push(`gleiches Symbol, ${Math.round(overlap * 100)} % gleichzeitig offen`)
    if (exceedsSlots) warnings.push(`braucht Algo-Slot ${families.length + 1} (Limit ${slotLimit})`)
    if (meta.rating === 'heavy') warnings.push('Heavy Fitted – klein gewichten')
    if (p && cp.from > p.from) warnings.push(`Daten erst ab ${cp.from.slice(0, 7)}`)
    const dRatio = w.monthlyToDD - base.monthlyToDD
    let verdict: CandidateStat['verdict'] = dRatio >= 0 ? 'good' : dRatio >= -0.05 * base.monthlyToDD ? 'ok' : 'bad'
    if (verdict === 'good' && (corrPnl >= 0.5 || exceedsSlots)) verdict = 'ok'
    if (w.avgMonthly <= base.avgMonthly) verdict = 'bad'
    out.push({
      leg: c,
      period: cp,
      corrPnl,
      corrDD,
      overlap,
      sameSymbol,
      worstDays: (() => {
        const r = onWorstDays(sd, cd)
        return { stack: r.a, cand: r.b }
      })(),
      solo: snap(soloM),
      base,
      with: w,
      ddAbsorb,
      newSlot,
      exceedsSlots,
      warnings,
      verdict,
    })
  }
  out.sort((a, b) => b.with.monthlyToDD - b.base.monthlyToDD - (a.with.monthlyToDD - a.base.monthlyToDD))

  return { period: p, full, families, members, candidates: out, matrix }
}
