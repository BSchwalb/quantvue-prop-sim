import { describe, expect, it } from 'vitest'
import { toMinutes } from './parse'
import { checkFlatBy, checkLegsFlatBy, minuteOfDay } from './session'
import type { RawTrade } from './types'

const t = (entry: string, exit: string, strategyId = 'x'): RawTrade => ({
  strategyId,
  index: 1,
  direction: 'long',
  entryT: toMinutes(entry),
  exitT: toMinutes(exit),
  day: entry.slice(0, 10),
  exitDay: exit.slice(0, 10),
  pnlPoints: 1,
  maePoints: 0,
  mfePoints: 0,
  exitReason: 'tp_hit',
  size: 1,
  entryPrice: NaN,
  exitPrice: NaN,
})

describe('checkFlatBy', () => {
  it('lässt Trades bis einschließlich 15:55 durch', () => {
    const r = checkFlatBy([t('2026-01-05 09:35', '2026-01-05 14:00'), t('2026-01-05 10:00', '2026-01-05 15:55')])
    expect(r.violations).toHaveLength(0)
  })

  it('meldet Ausstiege nach 15:55 am selben Tag', () => {
    const r = checkFlatBy([t('2026-01-09 10:00', '2026-01-09 16:56')])
    expect(r.late).toBe(1)
    expect(r.overnight).toBe(0)
    expect(r.violations[0].exitTime).toBe('16:56')
  })

  it('meldet Trades über Nacht, auch wenn der Ausstieg früh am Morgen liegt', () => {
    const r = checkFlatBy([t('2026-01-05 11:40', '2026-01-06 07:16')])
    expect(r.overnight).toBe(1)
    expect(r.late).toBe(0)
  })

  it('Abend-Session (Tokyo): Einstieg ab 18:00 gehört zum nächsten Handelstag', () => {
    const r = checkFlatBy([t('2024-02-18 20:40', '2024-02-19 03:20'), t('2024-01-25 18:56', '2024-01-25 19:12')])
    expect(r.violations).toHaveLength(0)
  })

  it('Abend-Session: Halten über 15:55 bzw. 18:00 des Handelstags ist ein Verstoß', () => {
    const r = checkFlatBy([t('2026-01-05 20:00', '2026-01-06 16:30'), t('2026-01-05 20:00', '2026-01-06 19:00')])
    expect(r.late).toBe(1)
    expect(r.overnight).toBe(1)
  })

  it('Einstieg kurz vor 18:00 ist noch der alte Handelstag', () => {
    expect(checkFlatBy([t('2026-01-05 16:30', '2026-01-05 16:40')]).late).toBe(1)
  })

  it('respektiert eine andere Flat-Zeit', () => {
    expect(checkFlatBy([t('2026-01-05 10:00', '2026-01-05 15:00')], '14:30').violations).toHaveLength(1)
  })
})

describe('checkLegsFlatBy', () => {
  it('prüft alle Algos eines Stacks im Zeitraum', () => {
    const trades = {
      a: [t('2025-12-01 10:00', '2025-12-02 05:00', 'a'), t('2026-02-02 10:00', '2026-02-03 05:00', 'a')],
      b: [t('2026-02-03 10:00', '2026-02-03 11:00', 'b')],
    }
    const legs = [
      { strategyId: 'a', qty: 1 },
      { strategyId: 'b', qty: 2 },
    ]
    expect(checkLegsFlatBy(legs, trades).violations).toHaveLength(2)
    expect(checkLegsFlatBy(legs, trades, { from: '2026-01-01', to: '2026-12-31' }).violations).toHaveLength(1)
  })
})

describe('minuteOfDay', () => {
  it('rechnet Minuten seit Mitternacht', () => {
    expect(minuteOfDay(toMinutes('2026-01-05 15:55'))).toBe(955)
  })
})
