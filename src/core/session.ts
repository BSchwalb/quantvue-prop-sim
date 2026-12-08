import type { Leg, Period, RawTrade } from './types'

/**
 * Bis zu dieser Uhrzeit (Exchange-Zeit ET) müssen alle Trades eines Tages geschlossen sein.
 * Grund: Prop-Firmen erzwingen Flat vor dem Close, Cash-Accounts hätten sonst Overnight-Margin.
 */
export const FLAT_BY = '15:55'

/** "15:55" -> Minuten seit Mitternacht */
export function hhmmToMinute(s: string): number {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}

/** Minute des Tages eines Zeitpunkts (Minuten seit Epoch, Exchange-Lokalzeit) */
export function minuteOfDay(t: number): number {
  return ((Math.floor(t) % 1440) + 1440) % 1440
}

const hhmm = (t: number) => {
  const m = minuteOfDay(t)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export interface SessionViolation {
  trade: RawTrade
  /** über Nacht gehalten (Ausstieg an einem späteren Tag) */
  overnight: boolean
  /** Ausstiegszeit HH:MM */
  exitTime: string
}

export interface SessionCheck {
  flatBy: string
  trades: number
  violations: SessionViolation[]
  overnight: number
  late: number
}

/**
 * Findet Trades, die nicht bis `flatBy` am Einstiegstag geschlossen sind:
 * Ausstieg an einem späteren Tag (über Nacht) oder am selben Tag nach `flatBy`.
 */
export function checkFlatBy(trades: RawTrade[], flatBy: string = FLAT_BY): SessionCheck {
  const limit = hhmmToMinute(flatBy)
  const violations: SessionViolation[] = []
  for (const t of trades) {
    const overnight = t.exitDay !== t.day
    if (overnight || minuteOfDay(t.exitT) > limit) violations.push({ trade: t, overnight, exitTime: hhmm(t.exitT) })
  }
  const overnight = violations.filter((v) => v.overnight).length
  return { flatBy, trades: trades.length, violations, overnight, late: violations.length - overnight }
}

/** Prüfung für alle Algos der Legs, optional auf einen Zeitraum (Einstiegstag) beschränkt */
export function checkLegsFlatBy(
  legs: Leg[],
  tradesById: Record<string, RawTrade[]>,
  period?: Period,
  flatBy: string = FLAT_BY,
): SessionCheck {
  const ids = [...new Set(legs.map((l) => l.strategyId))]
  const all = ids.flatMap((id) => tradesById[id] ?? [])
  const inPeriod = period ? all.filter((t) => t.day >= period.from && t.day <= period.to) : all
  return checkFlatBy(
    [...inPeriod].sort((a, b) => a.entryT - b.entryT),
    flatBy,
  )
}
