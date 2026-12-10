import { useMemo, useState } from 'react'
import { stackTrades } from '../core/analysis'
import { applyDailyLossLimit, limitsInRange, riskProfile, suggestRange, sweepDailyLoss, type DllRow } from '../core/dailyLoss'
import type { FlattenOpts } from '../core/flatten'
import { clampPeriod, library } from '../core/registry'
import type { Leg, Period } from '../core/types'
import { fmtDate, num2, ratio, usd } from '../format'

interface Props {
  legs: Leg[]
  period: Period
  flat: FlattenOpts
  dll?: number
  onApply: (limit: number | undefined) => void
}

type Verdict = 'good' | 'bad' | 'none'

function verdictOf(r: DllRow, base: DllRow): Verdict {
  if (!r.report.daysHit.length) return 'none'
  const dRatio = r.m.monthlyToDD - base.m.monthlyToDD
  if (dRatio > 1e-9 && (r.m.netProfit >= base.m.netProfit || r.m.maxDrawdown < base.m.maxDrawdown)) return 'good'
  return dRatio < -1e-9 ? 'bad' : 'none'
}

const sign = (d: number, fmt: (n: number) => string, invert = false) => {
  if (Math.abs(d) < 1e-9) return <small className="muted"> ±0</small>
  const good = invert ? d < 0 : d > 0
  return <small className={good ? 'pos' : 'neg'}> {(d > 0 ? '+' : '−') + fmt(Math.abs(d))}</small>
}

export function DailyLossCheck({ legs, period, flat, dll, onApply }: Props) {
  const p = useMemo(() => clampPeriod(legs, period, library), [legs, period])
  // Trades ohne Limit (nach Flatten) – Grundlage für alles
  const trades = useMemo(() => (p ? stackTrades(library, legs, p, flat) : []), [legs, p, flat])
  const current = useMemo(() => (dll ? applyDailyLossLimit(trades, dll).report : null), [trades, dll])
  const [range, setRange] = useState<{ from: number; to: number; step: number } | null>(null)
  const [result, setResult] = useState<{ key: string; rows: DllRow[] } | null>(null)
  const key = JSON.stringify([legs, p, flat, range])
  const shown = result && result.key === key ? result : null

  if (!p || !trades.length) return null

  const run = (r: { from: number; to: number; step: number }) => {
    setRange(r)
    const k = JSON.stringify([legs, p, flat, r])
    setResult({ key: k, rows: sweepDailyLoss(trades, p, limitsInRange(r.from, r.to, r.step)) })
  }
  const start = () => {
    if (range) return run(range)
    const r = riskProfile(trades, p)
    run(suggestRange(r.avgYearDD, r.worstDayLoss))
  }

  const rows = shown?.rows ?? []
  const base = rows[0]
  const tested = rows.slice(1)
  // Empfehlung: bestes Monat/DD unter den Limits, die in allen Jahren mindestens gleich gut sind; sonst bestes überhaupt
  const better = tested.filter((r) => base && verdictOf(r, base) === 'good')
  const robust = better.filter((r) => r.yearsBetter === r.years)
  const pick = [...(robust.length ? robust : better)].sort((a, b) => b.m.monthlyToDD - a.m.monthlyToDD)[0]

  return (
    <>
      <h3>Daily Loss Limit</h3>
      <div className="dll-head">
        <span className="muted small">
          {dll
            ? current?.daysHit.length
              ? `Aktuell ${usd(dll)}: an ${current.daysHit.length} Tagen ausgelöst (${current.cut} Trades liquidiert, ${current.skipped} nicht eröffnet) – in allen Kennzahlen oben enthalten.`
              : `Aktuell ${usd(dll)}: im Zeitraum nie ausgelöst.`
            : 'Kein Limit gesetzt.'}
        </span>
        <button onClick={start}>{shown ? 'Neu berechnen' : 'Daily Loss Limit prüfen'}</button>
        {range && (
          <span className="dll-range">
            <label>
              von <input type="number" min={1} step={range.step} value={range.from} onChange={(e) => setRange({ ...range, from: Number(e.target.value) || 0 })} />
            </label>
            <label>
              bis <input type="number" min={1} step={range.step} value={range.to} onChange={(e) => setRange({ ...range, to: Number(e.target.value) || 0 })} />
            </label>
            <label>
              Schritt <input type="number" min={1} value={range.step} onChange={(e) => setRange({ ...range, step: Number(e.target.value) || 0 })} />
            </label>
            {!shown && result && <span className="muted small">geändert – „Neu berechnen“</span>}
          </span>
        )}
      </div>

      {shown && base && (
        <>
          <p className={pick ? 'dll-pick' : 'dll-pick none'}>
            {pick ? (
              <>
                Empfehlung: <b>{usd(pick.limit!)}</b> – Monat/DD {ratio(base.m.monthlyToDD)} → <b>{ratio(pick.m.monthlyToDD)}</b>, Max DD{' '}
                {usd(-base.m.maxDrawdown)} → {usd(-pick.m.maxDrawdown)}, Gewinn {sign(pick.m.netProfit - base.m.netProfit, usd)}, in {pick.yearsBetter}/
                {pick.years} Jahren mindestens gleich gut{' '}
                <button className="ghost small" onClick={() => onApply(pick.limit)}>
                  übernehmen
                </button>
              </>
            ) : (
              'Kein Limit im geprüften Bereich verbessert Monat/DD – ohne Limit (oder ein Limit oberhalb des Bereichs) ist besser.'
            )}
          </p>
          <div className="table-wrap">
            <table className="grid compact stacked">
              <thead>
                <tr>
                  <th className="left">Limit</th>
                  <th title="Tage, an denen das Limit ausgelöst hat">Ausgelöst</th>
                  <th title="liquidierte / wegen Sperre nicht eröffnete Trades">Trades gekappt / gesperrt</th>
                  <th>Gewinn</th>
                  <th>Max DD inkl. MAE</th>
                  <th>Ø / Monat</th>
                  <th>Monat / DD</th>
                  <th>Schlechtester Tag</th>
                  <th title="Jahre, in denen Monat/DD mit Limit mindestens so gut ist wie ohne – schützt vor einem Zufallstreffer">Jahre ≥</th>
                  <th className="left">Bewertung</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const v = r === base ? 'none' : verdictOf(r, base)
                  const isCur = (r.limit ?? 0) === (dll ?? 0)
                  return (
                    <tr key={r.limit ?? 0} className={`${r === pick ? 'picked' : ''} ${isCur ? 'current' : ''}`}>
                      <td className="left">
                        <b>{r.limit ? usd(r.limit) : 'ohne Limit'}</b>
                        {isCur && <small className="muted"> · aktuell</small>}
                      </td>
                      <td title={r.report.daysHit.map(fmtDate).join('\n')}>{r === base ? '–' : r.report.daysHit.length}</td>
                      <td>{r === base ? '–' : `${r.report.cut} / ${r.report.skipped}`}</td>
                      <td>
                        {usd(r.m.netProfit)}
                        {r !== base && sign(r.m.netProfit - base.m.netProfit, usd)}
                      </td>
                      <td>
                        {usd(-r.m.maxDrawdown)}
                        {r !== base && sign(r.m.maxDrawdown - base.m.maxDrawdown, usd, true)}
                      </td>
                      <td>{usd(r.m.avgMonthly)}</td>
                      <td className="key">
                        {ratio(r.m.monthlyToDD)}
                        {r !== base && sign(r.m.monthlyToDD - base.m.monthlyToDD, num2)}
                      </td>
                      <td className="neg" title={fmtDate(r.m.worstDayDate)}>
                        {usd(r.m.worstDay)}
                      </td>
                      <td>{r === base ? '–' : `${r.yearsBetter}/${r.years}`}</td>
                      <td className="left">
                        {r !== base && (
                          <span className={`verdict ${v === 'good' ? 'good' : v === 'bad' ? 'bad' : 'ok'}`}>
                            {v === 'good' ? 'besser' : v === 'bad' ? 'schlechter' : r.report.daysHit.length ? 'neutral' : 'nie ausgelöst'}
                          </span>
                        )}
                      </td>
                      <td>
                        {!isCur && (
                          <button className="ghost" onClick={() => onApply(r.limit)}>
                            übernehmen
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="hint">
        Accountweit wie bei Tradovate: erreicht der Tagesverlust ab Tagesbeginn (realisiert + offene Verluste) das Limit, werden alle Trades sofort
        geschlossen und für den Rest des Tages keine neuen eröffnet. Offene Verluste = MAE aller offenen Trades gleichzeitig (Worst Case), Liquidation
        genau beim Limit ohne Slippage. „Besser“ = Monat/DD steigt und Gewinn steigt oder Max DD sinkt. Die Empfehlung bevorzugt Limits, die in jedem
        Jahr mindestens gleich gut sind. Vorgeschlagener Bereich: 50–100 % des Ø Max DD pro Jahr, höchstens bis zum größten Tagesverlust.
      </p>
    </>
  )
}
