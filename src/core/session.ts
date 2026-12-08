import type { Leg, Period, RawTrade } from './types'

/**
 * Bis zu dieser Uhrzeit (Exchange-Zeit ET) müssen alle Trades eines Tages geschlossen sein.
 * Grund: Prop-Firmen erzwingen Flat vor dem Close, Cash-Accounts hätten sonst Overnight-Margin.
 */
export const FLAT_BY = '15:55'

/**
 * Beginn des Futures-Handelstags (ET). Trades ab 18:00 (z. B. Tokyo-/London-Session) gehören
 * zum Handelstag des nächsten Kalendertags und müssen erst dort bis FLAT_BY geschlossen sein.
 */
export const SESSION_OPEN = '18:00'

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
  /** über die tägliche Pause (ab 18:00 ET) hinaus gehalten */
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
 * Findet Trades, die nicht bis `flatBy` ihres Handelstags geschlossen sind. Der Handelstag beginnt
 * um 18:00 ET am Vortag: ein Einstieg um 20:15 hat bis 15:55 des nächsten Kalendertags Zeit.
 * - nach `flatBy`, aber vor 18:00 → „nach 15:55“
 * - ab 18:00 (in den nächsten Handelstag hinein) → „über Nacht“
 */
export function checkFlatBy(trades: RawTrade[], flatBy: string = FLAT_BY): SessionCheck {
  const limit = hhmmToMinute(flatBy)
  const open = hhmmToMinute(SESSION_OPEN)
  const violations: SessionViolation[] = []
  for (const t of trades) {
    const midnight = t.entryT - minuteOfDay(t.entryT)
    // Mitternacht des Handelstags: Einstiege ab 18:00 zählen zum nächsten Kalendertag
    const tradingDay = minuteOfDay(t.entryT) >= open ? midnight + 1440 : midnight
    if (t.exitT <= tradingDay + limit) continue
    const overnight = t.exitT >= tradingDay + open
    violations.push({ trade: t, overnight, exitTime: hhmm(t.exitT) })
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
