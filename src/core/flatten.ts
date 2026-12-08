import type { Library } from './equity'
import type { Leg, RawTrade } from './types'

/**
 * Mehrere Algos auf demselben Symbol (z. B. zwei MNQ-Algos) teilen sich im Account eine Position.
 * Schließt ein Algo per Flatten (Zeit-Exit, Session-Ende, Invalidation …), werden auch die offenen
 * Trades der anderen Algos auf dem Symbol geschlossen. Take-Profit-Limits schließen nur die eigenen
 * Kontrakte, Stops nur wenn `stopsFlatten` aktiv ist. Ein Einstieg in Gegenrichtung nettet offene
 * Trades der anderen Algos (sie werden zum Einstiegspreis geschlossen).
 */
export interface FlattenOpts {
  enabled: boolean
  /** Stop-Loss-Exits flatten ebenfalls die ganze Position */
  stopsFlatten: boolean
}

export const DEFAULT_FLATTEN: FlattenOpts = { enabled: true, stopsFlatten: true }

export interface FlattenChange {
  strategyId: string
  index: number
  day: string
  kind: 'exit' | 'netted'
  /** Algo, dessen Exit/Einstieg den Trade geschlossen hat */
  byStrategyId: string
  /** true = über den Preis des anderen Trades bewertet, false = geschätzt */
  priced: boolean
  /** Punkte pro Kontrakt */
  pnlBefore: number
  pnlAfter: number
}

export interface FlattenReport {
  /** Trades der Algos, die sich ein Symbol mit einem anderen Algo teilen */
  sharedTrades: number
  totalTrades: number
  changes: FlattenChange[]
  days: number
  netted: number
  priced: number
  estimated: number
}

export type ExitKind = 'tp' | 'stop' | 'flatten'

/** Exit-Grund einordnen: TP = Limit-Order (nur eigene Kontrakte), Stop = Stop-Order, sonst Flatten */
export function exitKind(reason: string): ExitKind {
  const r = reason.toLowerCase()
  if (/^tp|take.?profit|target/.test(r)) return 'tp'
  if (/^sl|stop|trail|trade_management|breakeven/.test(r)) return 'stop'
  return 'flatten'
}

const dayOf = (t: number) => new Date(t * 60000).toISOString().slice(0, 10)

function closeEarly(o: RawTrade, t: number, price: number, kind: 'exit' | 'netted', by: RawTrade, changes: FlattenChange[]) {
  const sign = o.direction === 'long' ? 1 : -1
  const priced = Number.isFinite(price) && Number.isFinite(o.entryPrice)
  const frac = o.exitT > o.entryT ? (t - o.entryT) / (o.exitT - o.entryT) : 1
  const raw = priced ? (price - o.entryPrice) * sign : o.pnlPoints * frac
  // innerhalb der bekannten Spanne des Trades bleiben
  const pnl = Math.round(Math.min(o.mfePoints, Math.max(o.maePoints, raw)) * 100) / 100
  changes.push({
    strategyId: o.strategyId,
    index: o.index,
    day: o.day,
    kind,
    byStrategyId: by.strategyId,
    priced,
    pnlBefore: o.pnlPoints,
    pnlAfter: pnl,
  })
  o.pnlPoints = pnl
  o.exitT = Math.max(t, o.entryT + 0.5)
  o.exitDay = dayOf(o.exitT)
  o.exitReason = kind === 'exit' ? 'flattened' : 'netted'
  o.flattened = kind
  // MAE/MFE bleiben (Worst Case: Zeitpunkt des MAE ist unbekannt)
}

/**
 * Liefert eine Library, in der die Trades der Legs um das gegenseitige Flatten bereinigt sind.
 * Algos auf unterschiedlichen Symbolen (auch MNQ vs. NQ) beeinflussen sich nicht.
 */
export function flattenLibrary(lib: Library, legs: Leg[], opts: FlattenOpts): { lib: Library; report: FlattenReport } {
  const active = legs.filter((l) => l.qty > 0 && lib.meta[l.strategyId] && lib.trades[l.strategyId])
  const report: FlattenReport = { sharedTrades: 0, totalTrades: 0, changes: [], days: 0, netted: 0, priced: 0, estimated: 0 }
  for (const l of active) report.totalTrades += lib.trades[l.strategyId].length
  if (!opts.enabled) return { lib, report }

  const bySymbol = new Map<string, string[]>()
  for (const l of active) {
    const sym = lib.meta[l.strategyId].instrument
    bySymbol.set(sym, [...(bySymbol.get(sym) ?? []), l.strategyId])
  }

  const trades = { ...lib.trades }
  for (const ids of bySymbol.values()) {
    if (ids.length < 2) continue
    const copies = new Map<string, RawTrade[]>(ids.map((id) => [id, lib.trades[id].map((t) => ({ ...t }))]))
    type Ev = { t: number; open: boolean; tr: RawTrade }
    const evs: Ev[] = []
    for (const list of copies.values()) {
      report.sharedTrades += list.length
      for (const tr of list) evs.push({ t: tr.entryT, open: true, tr }, { t: tr.exitT, open: false, tr })
    }
    // gleiche Zeit: zuerst schließen, dann öffnen (wie buildSteps)
    evs.sort((a, b) => a.t - b.t || Number(a.open) - Number(b.open))

    const open = new Set<RawTrade>()
    for (const e of evs) {
      const x = e.tr
      if (!e.open) {
        // bereits vorzeitig geschlossen -> geplanter Exit entfällt
        if (!open.has(x) || x.exitT !== e.t) continue
        open.delete(x)
        const k = exitKind(x.exitReason)
        if (k === 'tp' || (k === 'stop' && !opts.stopsFlatten)) continue
        for (const o of [...open]) {
          if (o.strategyId === x.strategyId || o.exitT <= e.t) continue
          closeEarly(o, e.t, x.exitPrice, 'exit', x, report.changes)
          open.delete(o)
        }
      } else {
        for (const o of [...open]) {
          if (o.strategyId === x.strategyId || o.direction === x.direction || o.exitT <= e.t) continue
          closeEarly(o, e.t, x.entryPrice, 'netted', x, report.changes)
          open.delete(o)
        }
        open.add(x)
      }
    }
    for (const [id, list] of copies) trades[id] = list
  }

  report.days = new Set(report.changes.map((c) => c.day)).size
  report.netted = report.changes.filter((c) => c.kind === 'netted').length
  report.priced = report.changes.filter((c) => c.priced).length
  report.estimated = report.changes.length - report.priced
  return { lib: { meta: lib.meta, trades }, report }
}
