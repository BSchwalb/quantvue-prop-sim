import { describe, expect, it } from 'vitest'
import type { Library } from './equity'
import { exitKind, flattenLibrary } from './flatten'
import { analyzeStack, dailyRisk, pearson } from './analysis'
import { library } from './registry'
import type { RawTrade } from './types'

const T0 = Date.UTC(2026, 0, 5) / 60000 // Montag 00:00
const raw = (id: string, dir: 'long' | 'short', e: number, x: number, ep: number, xp: number, reason: string, mae = -50, mfe = 50): RawTrade => ({
  strategyId: id, index: e, direction: dir, entryT: T0 + e, exitT: T0 + x, day: '2026-01-05', exitDay: '2026-01-05',
  pnlPoints: (xp - ep) * (dir === 'long' ? 1 : -1), maePoints: mae, mfePoints: mfe, exitReason: reason, size: 1, entryPrice: ep, exitPrice: xp,
})
const meta = (id: string, instrument = 'MNQ') => ({ id, name: id, instrument, pointValue: 2, defaultQty: 1, costPerContract: 0, file: '' })
const mk = (a: RawTrade[], b: RawTrade[], symB = 'MNQ'): Library => ({ meta: { a: meta('a'), b: meta('b', symB) }, trades: { a, b } })
const legs = [{ strategyId: 'a', qty: 1 }, { strategyId: 'b', qty: 1 }]
const ON = { enabled: true, stopsFlatten: true }

describe('exitKind', () => {
  it('ordnet Exit-Gründe ein', () => {
    expect(exitKind('tp_hit')).toBe('tp')
    expect(exitKind('sl_hit')).toBe('stop')
    expect(exitKind('time_in_trade')).toBe('flatten')
    expect(exitKind('session_close')).toBe('flatten')
  })
})

describe('flattenLibrary', () => {
  it('Zeit-Exit flattet den offenen Trade des anderen Algos zum Exit-Preis', () => {
    const lib = mk([raw('a', 'long', 570, 600, 100, 110, 'time_in_trade')], [raw('b', 'long', 580, 660, 105, 140, 'tp_hit')])
    const { lib: out, report } = flattenLibrary(lib, legs, ON)
    expect(report.changes).toHaveLength(1)
    expect(report.priced).toBe(1)
    const b = out.trades.b[0]
    expect(b.exitT).toBe(T0 + 600)
    expect(b.pnlPoints).toBe(5) // 110 - 105
    expect(out.trades.a[0].pnlPoints).toBe(10)
    // Original bleibt unverändert
    expect(lib.trades.b[0].pnlPoints).toBe(35)
  })

  it('Take-Profit flattet nie, Stop nur wenn aktiviert', () => {
    const tp = mk([raw('a', 'long', 570, 600, 100, 110, 'tp_hit')], [raw('b', 'long', 580, 660, 105, 140, 'tp_hit')])
    expect(flattenLibrary(tp, legs, ON).report.changes).toHaveLength(0)
    const sl = mk([raw('a', 'long', 570, 600, 100, 90, 'sl_hit')], [raw('b', 'long', 580, 660, 105, 140, 'tp_hit')])
    expect(flattenLibrary(sl, legs, ON).report.changes).toHaveLength(1)
    expect(flattenLibrary(sl, legs, { enabled: true, stopsFlatten: false }).report.changes).toHaveLength(0)
  })

  it('Einstieg in Gegenrichtung nettet den offenen Trade', () => {
    const lib = mk([raw('a', 'long', 570, 660, 100, 130, 'tp_hit')], [raw('b', 'short', 600, 620, 120, 110, 'tp_hit')])
    const { lib: out, report } = flattenLibrary(lib, legs, ON)
    expect(report.netted).toBe(1)
    expect(out.trades.a[0].pnlPoints).toBe(20) // zum Einstiegspreis von b
    expect(out.trades.a[0].exitT).toBe(T0 + 600)
  })

  it('verschiedene Symbole beeinflussen sich nicht, Ergebnis bleibt in der MAE/MFE-Spanne', () => {
    const lib = mk([raw('a', 'long', 570, 600, 100, 110, 'time_in_trade')], [raw('b', 'long', 580, 660, 105, 140, 'tp_hit')], 'NQ')
    expect(flattenLibrary(lib, legs, ON).report.changes).toHaveLength(0)
    const clamp = mk([raw('a', 'long', 570, 600, 100, 30, 'time_in_trade')], [raw('b', 'long', 580, 660, 105, 140, 'tp_hit', -20)])
    expect(flattenLibrary(clamp, legs, ON).lib.trades.b[0].pnlPoints).toBe(-20)
  })

  it('zwei QORB-Profile auf NQ teilen sich das Symbol', () => {
    const l = [{ strategyId: 'qorb_qv_jn', qty: 1 }, { strategyId: 'qorb_qv_trofe', qty: 1 }]
    const { report } = flattenLibrary(library, l, ON)
    expect(report.sharedTrades).toBe(733)
    expect(report.changes.length).toBeLessThan(report.sharedTrades)
  })
})

describe('Analyse', () => {
  it('pearson', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1)
    expect(pearson([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1)
  })

  it('dailyRisk: Drawdown inkl. MAE pro Tag', () => {
    const base = Date.UTC(2026, 0, 5) / 60000
    const t = (d: number, pnl: number, mae: number) => ({
      strategyId: 'x', entryT: base + d * 1440 + 600, exitT: base + d * 1440 + 610,
      day: new Date((base + d * 1440) * 60000).toISOString().slice(0, 10), exitDay: new Date((base + d * 1440) * 60000).toISOString().slice(0, 10),
      pnl, mae, mfe: Math.max(pnl, 0), win: pnl > 0,
    })
    const d = dailyRisk([t(0, 100, -10), t(1, -50, -80)], { from: '2026-01-05', to: '2026-01-07' })
    expect(d.days).toEqual(['2026-01-05', '2026-01-06', '2026-01-07'])
    expect(d.pnl).toEqual([100, -50, 0])
    expect(d.dd).toEqual([10, 80, 50])
  })

  it('zweites QORB-Profil: gleiches Symbol, kein neuer Slot, stärker korreliert als OmegaES', () => {
    const a = analyzeStack(library, [{ strategyId: 'qorb_qv_jn', qty: 1 }], [{ strategyId: 'qorb_qv_trofe', qty: 1 }, { strategyId: 'rhino_omegaes_nostrongexp', qty: 1 }],
      { from: '2025-01-01', to: '2025-12-31' }, ON, 4)
    const trofe = a.candidates.find((c) => c.leg.strategyId === 'qorb_qv_trofe')!
    const es = a.candidates.find((c) => c.leg.strategyId === 'rhino_omegaes_nostrongexp')!
    expect(trofe.sameSymbol).toBe(true)
    expect(trofe.newSlot).toBe(false)
    expect(es.newSlot).toBe(true)
    expect(es.corrPnl).toBeLessThan(trofe.corrPnl)
  })
})
