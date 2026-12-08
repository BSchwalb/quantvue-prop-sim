import { useMemo, useState } from 'react'
import { analyzeStack, evalLegs, type CandidateStat, type Snapshot } from '../core/analysis'
import type { FlattenOpts } from '../core/flatten'
import { clampPeriod, library } from '../core/registry'
import type { Leg, Period, Rating } from '../core/types'
import { fmtDate, num2, pct, ratio, usd } from '../format'
import { flattenFor, shortLegLabel } from '../model'
import { RatingBadge, RATINGS, ratingLabel } from '../ratings'

interface Props {
  legs: Leg[]
  candidates: Leg[]
  period: Period
  flat: FlattenOpts
  slotLimit: number
  dll?: number
  /** ändert sich bei Rating/Algo-Familie */
  deps: unknown
  onAdd: (id: string) => void
  onRemove: (id: string) => void
}

const name = (id: string) => library.meta[id]?.name ?? id
const corrFmt = (v: number) => num2(v)
/** Zelle einfärben: positiv korreliert = orange, negativ = grün */
const corrStyle = (v: number) => ({
  background: `color-mix(in srgb, ${v >= 0 ? 'var(--neg)' : 'var(--pos)'} ${Math.round(Math.min(1, Math.abs(v)) * 55)}%, transparent)`,
})
const delta = (a: number, b: number, fmt: (n: number) => string, invert = false) => {
  const d = a - b
  if (Math.abs(d) < 1e-9) return <small className="muted"> ±0</small>
  const good = invert ? d < 0 : d > 0
  return (
    <small className={good ? 'pos' : 'neg'}>
      {' '}
      {d > 0 ? '+' : '−'}
      {fmt(Math.abs(d))}
    </small>
  )
}
const VERDICT: Record<CandidateStat['verdict'], { label: string; title: string }> = {
  good: { label: 'passt', title: 'Monat/DD steigt, keine starken Warnsignale' },
  ok: { label: 'prüfen', title: 'Monat/DD etwa gleich oder Warnsignale (Korrelation, Slot-Limit)' },
  bad: { label: 'passt nicht', title: 'Monat/DD sinkt deutlich oder kein zusätzlicher Gewinn' },
}

export function StackInsights({ legs, candidates, period, flat, slotLimit, dll, deps, onAdd, onRemove }: Props) {
  const a = useMemo(
    () => analyzeStack(library, legs, candidates, period, flat, slotLimit, dll),
    [legs, candidates, period, flat, slotLimit, dll, deps],
  )
  const p = a.period

  return (
    <>
      {legs.length > 1 && p && <Members a={a} onRemove={onRemove} />}
      {legs.length > 1 && p && <Flattening legs={legs} period={p} flat={flat} />}
      {legs.length > 1 && <Matrix ids={a.matrix.ids} pnl={a.matrix.pnl} dd={a.matrix.dd} />}
      <Recommendations list={a.candidates} slotLimit={slotLimit} families={a.families.length} onAdd={onAdd} />
    </>
  )
}

function Members({ a, onRemove }: { a: ReturnType<typeof analyzeStack>; onRemove: (id: string) => void }) {
  const full = a.full!
  // Gewinn- und Risikoanteil nach Rating (Risiko = Max DD allein)
  const mix = new Map<Rating | undefined, { net: number; dd: number }>()
  let ddSum = 0
  for (const m of a.members) {
    const r = library.meta[m.leg.strategyId]?.rating
    const e = mix.get(r) ?? { net: 0, dd: 0 }
    e.net += m.net
    e.dd += m.solo.maxDrawdown
    ddSum += m.solo.maxDrawdown
    mix.set(r, e)
  }
  const order: (Rating | undefined)[] = [...RATINGS.map((r) => r.key), undefined]
  return (
    <>
      <h3>Nach Backtest</h3>
      <div className="table-wrap">
        <table className="grid compact">
          <thead>
            <tr>
              <th className="left">Backtest</th>
              <th className="left">Rating</th>
              <th>Trades</th>
              <th>Gewinn im Stack</th>
              <th>Anteil</th>
              <th title="Max DD inkl. MAE, wenn der Algo allein läuft">Max DD allein</th>
              <th title="Ø Monatsgewinn / Max DD des Algos allein">Monat/DD allein</th>
              <th title="Korrelation der Tagesergebnisse mit dem Rest des Stacks">Korr. P&amp;L</th>
              <th title="Korrelation der Drawdown-Verläufe (inkl. MAE) mit dem Rest des Stacks">Korr. DD</th>
              <th title="Trades, die durch einen anderen Algo auf demselben Symbol vorzeitig geschlossen wurden">Geflattet</th>
              <th title="Monat/DD des Stacks ohne diesen Algo (Differenz zum ganzen Stack)">Ohne: Monat/DD</th>
              <th title="Max DD inkl. MAE des Stacks ohne diesen Algo">Ohne: Max DD</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {a.members.map((m) => (
              <tr key={m.leg.strategyId}>
                <td className="left">
                  {name(m.leg.strategyId)} <small className="muted">· {shortLegLabel(m.leg)}</small>
                </td>
                <td className="left">
                  <RatingBadge rating={library.meta[m.leg.strategyId]?.rating} />
                </td>
                <td>{m.trades}</td>
                <td className={m.net >= 0 ? 'pos' : 'neg'}>{usd(m.net)}</td>
                <td>{pct(m.share)}</td>
                <td className="neg">{usd(-m.solo.maxDrawdown)}</td>
                <td>{ratio(m.solo.monthlyToDD)}</td>
                <td style={corrStyle(m.corrPnl)}>{corrFmt(m.corrPnl)}</td>
                <td style={corrStyle(m.corrDD)}>{corrFmt(m.corrDD)}</td>
                <td>{m.flattened || <span className="muted">–</span>}</td>
                <td title="Positiv = der Stack wäre ohne diesen Algo besser (gemessen an Monat/DD)">
                  {ratio(m.without.monthlyToDD)}
                  {delta(m.without.monthlyToDD, full.monthlyToDD, num2)}
                </td>
                <td>
                  {usd(-m.without.maxDrawdown)}
                  {delta(m.without.maxDrawdown, full.maxDrawdown, usd, true)}
                </td>
                <td>
                  <button className="ghost" title="Aus dem Entwurf entfernen" onClick={() => onRemove(m.leg.strategyId)}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Rating-Mix (Anteil am Gewinn · am Risiko):{' '}
        {order
          .filter((r) => mix.has(r))
          .map((r) => {
            const e = mix.get(r)!
            return `${ratingLabel(r)} ${pct(full.netProfit ? e.net / full.netProfit : 0)} · ${pct(ddSum ? e.dd / ddSum : 0)}`
          })
          .join('  |  ')}
        . „Ohne“ zeigt, wie der Stack ohne den Algo aussähe: steigt Monat/DD ohne ihn, kostet er mehr DD, als er bringt.
      </p>
    </>
  )
}

function Flattening({ legs, period, flat }: { legs: Leg[]; period: Period; flat: FlattenOpts }) {
  const [open, setOpen] = useState(false)
  const data = useMemo(() => {
    const p = clampPeriod(legs, period) ?? period
    const rep = flattenFor(legs).report
    const changes = rep.changes.filter((c) => c.day >= p.from && c.day <= p.to)
    const withF = evalLegs(library, legs, p, { ...flat, enabled: true })
    const without = evalLegs(library, legs, p, { ...flat, enabled: false })
    return { rep, changes, withF, without }
    // flattenFor nutzt die globale Einstellung; flat als Abhängigkeit
  }, [legs, period, flat])
  if (!data.rep.sharedTrades) return null
  const { changes, withF, without } = data
  const qty = Object.fromEntries(legs.map((l) => [l.strategyId, l.qty]))
  const rows: [string, (s: typeof withF) => number, (n: number) => string][] = [
    ['Gewinn', (s) => s.netProfit, usd],
    ['Max DD inkl. MAE', (s) => -s.maxDrawdown, usd],
    ['Max DD realisiert', (s) => -s.maxDrawdownClosed, usd],
    ['Monat / DD', (s) => s.monthlyToDD, ratio],
    ['Win %', (s) => s.winRate, pct],
    ['Ø Gewinn / Trade', (s) => (s.trades ? s.netProfit / s.trades : 0), usd],
  ]
  return (
    <>
      <h3>Early Flattening (gleiches Symbol)</h3>
      {!flat.enabled && <p className="hint">Simulation ist ausgeschaltet – der Stack wird ohne gegenseitiges Flatten gerechnet. Vergleich zur Info:</p>}
      <div className="stat-row">
        <div>
          <span>Trades geändert</span>
          <b>
            {changes.length} von {withF.trades}
          </b>
        </div>
        <div>
          <span>Tage betroffen</span>
          <b>{new Set(changes.map((c) => c.day)).size}</b>
        </div>
        <div>
          <span>Genettet (Gegenrichtung)</span>
          <b>{changes.filter((c) => c.kind === 'netted').length}</b>
        </div>
        <div>
          <span>Bewertet über Preis</span>
          <b>{changes.filter((c) => c.priced).length}</b>
        </div>
        <div>
          <span>Geschätzt</span>
          <b>{changes.filter((c) => !c.priced).length}</b>
        </div>
      </div>
      <div className="table-wrap">
        <table className="grid compact">
          <thead>
            <tr>
              <th className="left">Stack</th>
              <th>Mit Flatten</th>
              <th>Ohne</th>
              <th>Differenz</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, f, fmt]) => {
              const x = f(withF)
              const y = f(without)
              const d = x - y
              return (
                <tr key={label}>
                  <td className="left">{label}</td>
                  <td>{fmt(x)}</td>
                  <td>{fmt(y)}</td>
                  <td className={Math.abs(d) < 1e-9 ? 'muted' : d > 0 ? 'pos' : 'neg'}>
                    {Math.abs(d) < 1e-9 ? '±0' : (d > 0 ? '+' : '') + (fmt === pct ? `${num2(d * 100)} Pkt` : fmt(d))}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {changes.length > 0 && (
        <>
          <button className="ghost small" onClick={() => setOpen(!open)}>
            {open ? '▾' : '▸'} {changes.length} geänderte Trades
          </button>
          {open && (
            <div className="table-wrap">
              <table className="grid compact">
                <thead>
                  <tr>
                    <th className="left">Tag</th>
                    <th className="left">Trade von</th>
                    <th className="left">geschlossen durch</th>
                    <th className="left">Art</th>
                    <th>Punkte vorher → nachher</th>
                    <th>Effekt</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c) => (
                    <tr key={`${c.strategyId}-${c.index}`}>
                      <td className="left">{fmtDate(c.day)}</td>
                      <td className="left">{name(c.strategyId)}</td>
                      <td className="left">{name(c.byStrategyId)}</td>
                      <td className="left muted">
                        {c.kind === 'netted' ? 'Gegenrichtung' : 'Flatten-Exit'}
                        {c.priced ? '' : ' · geschätzt'}
                      </td>
                      <td>
                        {num2(c.pnlBefore)} → {num2(c.pnlAfter)}
                      </td>
                      {(() => {
                        const d = (c.pnlAfter - c.pnlBefore) * (qty[c.strategyId] ?? 0) * (library.meta[c.strategyId]?.pointValue ?? 0)
                        return <td className={d >= 0 ? 'pos' : 'neg'}>{usd(d)}</td>
                      })()}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <p className="hint">
        Algos auf demselben Symbol teilen sich die Position. Schließt ein Algo per Zeit-Exit, Session-Ende, Invalidation o. Ä., werden die offenen
        Trades der anderen Algos auf dem Symbol zum selben Preis mitgeschlossen; Take-Profit-Limits schließen nie fremde Trades
        {flat.stopsFlatten ? ', Stops schon' : ', Stops ebenfalls nicht'}. Ein Einstieg in Gegenrichtung nettet offene Trades. MNQ und NQ gelten als
        unterschiedliche Symbole. Der MAE geflatteter Trades bleibt konservativ erhalten (Zeitpunkt unbekannt).
      </p>
    </>
  )
}

function Matrix({ ids, pnl, dd }: { ids: string[]; pnl: number[][]; dd: number[][] }) {
  return (
    <>
      <h3>Korrelation</h3>
      <div className="table-wrap">
        <table className="grid compact matrix">
          <thead>
            <tr>
              <th className="left" />
              {ids.map((id, i) => (
                <th key={id} title={name(id)}>
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ids.map((id, i) => (
              <tr key={id}>
                <td className="left">
                  <b>{i + 1}</b> {name(id)}
                </td>
                {ids.map((jd, j) =>
                  i === j ? (
                    <td key={jd} className="muted">
                      –
                    </td>
                  ) : (
                    <td
                      key={jd}
                      style={corrStyle(j > i ? pnl[i][j] : dd[i][j])}
                      title={`${name(id)} ↔ ${name(jd)}\nTages-P&L: ${corrFmt(pnl[i][j])}\nDrawdown: ${corrFmt(dd[i][j])}`}
                    >
                      {corrFmt(j > i ? pnl[i][j] : dd[i][j])}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Oben rechts: Korrelation der Tagesergebnisse. Unten links: Korrelation der Drawdown-Verläufe inkl. MAE (verlieren die Algos gleichzeitig?).
        Ab ca. 0,5 sind zwei Algos stark gekoppelt; Werte um 0 oder negativ gleichen sich aus.
      </p>
    </>
  )
}

function Recommendations({
  list,
  slotLimit,
  families,
  onAdd,
}: {
  list: CandidateStat[]
  slotLimit: number
  families: number
  onAdd: (id: string) => void
}) {
  if (!list.length) return null
  return (
    <>
      <h3>Empfehlungen – was passt noch dazu?</h3>
      <div className="table-wrap">
        <table className="grid compact">
          <thead>
            <tr>
              <th className="left">Kandidat</th>
              <th className="left">Rating</th>
              <th className="left" title={`Algo-Slots belegt: ${families} / ${slotLimit}`}>
                Slot
              </th>
              <th title="Korrelation der Tagesergebnisse mit dem Stack">Korr. P&amp;L</th>
              <th title="Korrelation der Drawdown-Verläufe (inkl. MAE) mit dem Stack">Korr. DD</th>
              <th title="Anteil seiner Trades, die gleichzeitig mit Stack-Trades offen sind">Gleichz. offen</th>
              <th title="Summe des Kandidaten an den 10 schlechtesten Tagen des Stacks – positiv = fängt Verlusttage ab">An Stack-Verlusttagen</th>
              <th title="Zusätzlicher Max DD inkl. MAE im Verhältnis zu seinem eigenen Max DD. ≤ 0 % = senkt den Stack-DD">DD-Zuwachs</th>
              <th>Max DD neu</th>
              <th>Ø / Monat neu</th>
              <th>Monat / DD neu</th>
              <th className="left">Bewertung</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((c) => {
              const meta = library.meta[c.leg.strategyId]
              const w: Snapshot = c.with
              return (
                <tr key={c.leg.strategyId} className={`verdict-${c.verdict}`}>
                  <td className="left">
                    {meta.name} <small className="muted">· {shortLegLabel(c.leg)}</small>
                  </td>
                  <td className="left">
                    <RatingBadge rating={meta.rating} />
                  </td>
                  <td className="left">
                    {c.newSlot ? (
                      <span className={c.exceedsSlots ? 'neg' : ''} title={c.exceedsSlots ? 'Überschreitet das Slot-Limit' : 'Belegt einen neuen Slot'}>
                        neu{c.exceedsSlots ? ' ⚠' : ''}
                      </span>
                    ) : (
                      <span className="pos" title="Gleiche Algo-Familie wie ein Stack-Algo – kein zusätzlicher Slot">
                        frei
                      </span>
                    )}
                  </td>
                  <td style={corrStyle(c.corrPnl)}>{corrFmt(c.corrPnl)}</td>
                  <td style={corrStyle(c.corrDD)}>{corrFmt(c.corrDD)}</td>
                  <td>
                    {pct(c.overlap)}
                    {c.sameSymbol && <small className="muted" title="gleiches Symbol wie ein Stack-Algo"> ⇄</small>}
                  </td>
                  <td className={c.worstDays.cand >= 0 ? 'pos' : 'neg'} title={`Stack an diesen Tagen: ${usd(c.worstDays.stack)}`}>
                    {usd(c.worstDays.cand)}
                  </td>
                  <td className={c.ddAbsorb <= 0 ? 'pos' : c.ddAbsorb > 0.7 ? 'neg' : ''}>{pct(c.ddAbsorb)}</td>
                  <td>
                    {usd(-w.maxDrawdown)}
                    {delta(w.maxDrawdown, c.base.maxDrawdown, usd, true)}
                  </td>
                  <td>
                    {usd(w.avgMonthly)}
                    {delta(w.avgMonthly, c.base.avgMonthly, usd)}
                  </td>
                  <td className="key">
                    {ratio(w.monthlyToDD)}
                    {delta(w.monthlyToDD, c.base.monthlyToDD, num2)}
                  </td>
                  <td className="left">
                    <span className={`verdict ${c.verdict}`} title={VERDICT[c.verdict].title}>
                      {VERDICT[c.verdict].label}
                    </span>
                    {c.warnings.length > 0 && <small className="muted"> {c.warnings.join(' · ')}</small>}
                  </td>
                  <td>
                    <button className="ghost" onClick={() => onAdd(c.leg.strategyId)}>
                      + dazu
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Jeder nicht gewählte Algo wird testweise mit der eingestellten Kontraktzahl zum Stack addiert (inkl. Flatten bei gleichem Symbol) und auf dem
        gemeinsamen Datenbereich verglichen. Sortiert nach Änderung von Monat/DD. „DD-Zuwachs“ zeigt, wie viel seines eigenen Drawdowns im Stack
        tatsächlich ankommt – je kleiner, desto besser ergänzt er das Drawdown-Profil. Alle Drawdowns inkl. offener Verluste (MAE).
      </p>
    </>
  )
}
