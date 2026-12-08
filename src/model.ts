import { useMemo } from 'react'
import { buildSteps, groupByDay, scaleLegs, type DaySteps } from './core/equity'
import { computeMetrics, type Metrics } from './core/metrics'
import { clampPeriod, library } from './core/registry'
import { DEFAULT_FLATTEN, flattenLibrary, type FlattenOpts, type FlattenReport } from './core/flatten'
import type { Library } from './core/equity'
import { applyDailyLossLimit } from './core/dailyLoss'
import type { Leg, Period, Rating, Stack } from './core/types'

/* ---------- Globale Einstellungen (werden von App bei jedem Render gesetzt) ---------- */

let flatOpts: FlattenOpts = DEFAULT_FLATTEN
export function setFlattenOpts(o: FlattenOpts) {
  flatOpts = o
}
export const getFlattenOpts = () => flatOpts

/** Rating/Algo-Familie aus strategies.json, überschreibbar im Browser */
export type MetaOverrides = Record<string, { rating?: Rating | ''; algo?: string }>
const ORIGINAL_META = Object.fromEntries(Object.values(library.meta).map((m) => [m.id, { rating: m.rating, algo: m.algo }]))
export function applyMetaOverrides(ov: MetaOverrides) {
  for (const m of Object.values(library.meta)) {
    const o = ov[m.id]
    const orig = ORIGINAL_META[m.id]
    m.rating = o?.rating !== undefined ? o.rating || undefined : orig.rating
    m.algo = o?.algo !== undefined ? o.algo.trim() || undefined : orig.algo
  }
}

const flatCache = new Map<string, { lib: Library; report: FlattenReport }>()
/** Flatten-Ergebnis für die Legs (hängt nur von den aktiven Algos ab, nicht von den Mengen) */
export function flattenFor(legs: Leg[]): { lib: Library; report: FlattenReport } {
  const ids = legs.filter((l) => l.qty > 0).map((l) => l.strategyId).sort()
  const key = JSON.stringify([ids, flatOpts])
  let r = flatCache.get(key)
  if (!r) {
    r = flattenLibrary(library, ids.map((strategyId) => ({ strategyId, qty: 1 })), flatOpts)
    flatCache.set(key, r)
  }
  return r
}
/** Library für die Legs – bei mehreren Algos mit gegenseitigem Flatten auf gleichen Symbolen */
export const libFor = (legs: Leg[]): Library => (legs.length > 1 && flatOpts.enabled ? flattenFor(legs).lib : library)

export interface Item {
  key: string
  kind: 'algo' | 'stack'
  name: string
  legs: Leg[]
  stack?: Stack
  /** Daily Loss Limit des Stacks in $ */
  dll?: number
}

export function legLabel(l: Leg): string {
  const m = library.meta[l.strategyId]
  return m ? `${m.name} · ${l.qty}× ${m.instrument}` : `${l.strategyId} (fehlt)`
}

/**
 * Dynamische Positionsgröße: Größen, die der Algo im Backtest selbst wählt (Base-Size 1 = kleinste Größe).
 * null = feste Größe. Die Kontraktzahl des Legs ist der Multiplikator.
 */
export function dynamicSizes(id: string): number[] | null {
  const sizes = [...new Set((library.trades[id] ?? []).map((t) => t.size ?? 1))].sort((a, b) => a - b)
  return sizes.length > 1 ? sizes : null
}
/** z. B. "dyn. 2–4" bei Multiplikator 2 */
export function dynLabel(id: string, qty: number): string {
  const s = dynamicSizes(id)
  return s ? `dyn. ${s[0] * qty}–${s[s.length - 1] * qty}` : ''
}

export function shortLegLabel(l: Leg): string {
  const m = library.meta[l.strategyId]
  const d = m ? dynLabel(l.strategyId, l.qty) : ''
  return m ? `${l.qty}× ${m.instrument}${d ? ` (${d})` : ''}` : '?'
}

/**
 * `_deps` (Flatten-Einstellung, Meta-Overrides) nur, damit sich Items bei Änderungen neu aufbauen
 * und alle abhängigen Berechnungen neu laufen.
 */
export function buildItems(qtyOverrides: Record<string, number>, stacks: Stack[], ..._deps: unknown[]): Item[] {
  const algos: Item[] = Object.values(library.meta).map((m) => ({
    key: `algo:${m.id}`,
    kind: 'algo',
    name: m.name,
    legs: [{ strategyId: m.id, qty: qtyOverrides[m.id] ?? m.defaultQty }],
  }))
  const st: Item[] = stacks.map((s) => ({ key: `stack:${s.id}`, kind: 'stack', name: s.name, legs: s.legs, stack: s, dll: s.dailyLossLimit || undefined }))
  return [...algos, ...st]
}

/**
 * Kennzahlen im Zeitraum – beschränkt auf den Bereich, in dem alle Algos Daten haben,
 * damit z. B. Ø/Monat bei „Gesamt“ nicht durch Monate ohne Backtest verwässert wird.
 */
export function metricsFor(legs: Leg[], period: Period, dll?: number): Metrics {
  const p = clampPeriod(legs, period) ?? period
  return computeMetrics(applyDailyLossLimit(scaleLegs(libFor(legs), legs, p), dll).trades, p)
}

/** Jahre (YYYY), in denen alle Algos der Legs Daten haben */
export function yearsFor(legs: Leg[]): string[] {
  const p = clampPeriod(legs, { from: '0000-01-01', to: '9999-12-31' })
  if (!p) return []
  const out: string[] = []
  for (let y = +p.from.slice(0, 4); y <= +p.to.slice(0, 4); y++) out.push(String(y))
  return out
}

export function useMetrics(items: Item[], period: Period): Map<string, Metrics> {
  return useMemo(() => {
    const map = new Map<string, Metrics>()
    for (const it of items) map.set(it.key, metricsFor(it.legs, period, it.dll))
    return map
  }, [items, period])
}

const daysCache = new Map<string, DaySteps[]>()
/** Handelstage (DaySteps) über den gesamten Backtest, gecacht pro Leg-Kombination */
export function daysFor(legs: Leg[], dll?: number): DaySteps[] {
  const key = JSON.stringify([legs, legs.length > 1 ? flatOpts : null, dll ?? null])
  let d = daysCache.get(key)
  if (!d) {
    d = groupByDay(buildSteps(applyDailyLossLimit(scaleLegs(libFor(legs), legs), dll).trades))
    daysCache.set(key, d)
  }
  return d
}
