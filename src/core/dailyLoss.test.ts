import { describe, expect, it } from 'vitest'
import { applyDailyLossLimit, limitsInRange, suggestRange, sweepDailyLoss } from './dailyLoss'
import type { ScaledTrade } from './types'

const tr = (day: string, e: number, x: number, pnl: number, mae: number): ScaledTrade => {
  const base = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 60000
  return { strategyId: 's', entryT: base + e, exitT: base + x, day, exitDay: day, pnl, mae, mfe: Math.max(pnl, 0), win: pnl > 0 }
}

describe('applyDailyLossLimit', () => {
  it('liquidiert beim Limit und sperrt den Rest des Tages', () => {
    const trades = [
      tr('2026-01-05', 570, 600, -100, -150),
      tr('2026-01-05', 610, 640, -300, -400), // offen −100 − 400 = −500 → Limit 300 erreicht
      tr('2026-01-05', 650, 660, 500, -10), // gesperrt
      tr('2026-01-06', 570, 600, 200, -50), // neuer Tag
    ]
    const { trades: out, report } = applyDailyLossLimit(trades, 300)
    expect(report.daysHit).toEqual(['2026-01-05'])
    expect(report.cut).toBe(1)
    expect(report.skipped).toBe(1)
    expect(out).toHaveLength(3)
    expect(out[1].pnl).toBe(-200) // Tag endet bei −300
    expect(out.reduce((s, t) => s + t.pnl, 0)).toBe(-100)
  })

  it('verteilt den Verlust auf mehrere offene Trades nach MAE', () => {
    const trades = [tr('2026-01-05', 570, 700, 50, -300), tr('2026-01-05', 580, 700, 50, -100)]
    // erster Trade allein (−300) bleibt unter dem Limit, beide zusammen (−400) lösen aus
    const { trades: out } = applyDailyLossLimit(trades, 350)
    expect(out[0].pnl).toBe(-262.5)
    expect(out[1].pnl).toBe(-87.5)
    expect(out[0].mae).toBe(-262.5)
  })

  it('ohne Limit oder ohne Auslösung unverändert', () => {
    const trades = [tr('2026-01-05', 570, 600, -100, -150)]
    expect(applyDailyLossLimit(trades, undefined).trades).toBe(trades)
    expect(applyDailyLossLimit(trades, 500).trades[0].pnl).toBe(-100)
  })
})

describe('Sweep', () => {
  it('erste Zeile ohne Limit, Bereich in Schritten', () => {
    expect(limitsInRange(500, 1000, 100)).toEqual([500, 600, 700, 800, 900, 1000])
    expect(suggestRange(1000)).toEqual({ from: 500, to: 1000, step: 100 })
    expect(suggestRange(1000, 640).to).toBe(700)
    const rows = sweepDailyLoss([tr('2026-01-05', 570, 600, -100, -500)], { from: '2026-01-01', to: '2026-12-31' }, [200])
    expect(rows[0].limit).toBeUndefined()
    expect(rows[1].m.maxDrawdown).toBe(200)
  })
})
