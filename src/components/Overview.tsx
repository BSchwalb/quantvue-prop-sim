import { useState } from 'react'
import type { Metrics } from '../core/metrics'
import { library } from '../core/registry'
import { fmtDate, num2, pct, ratio, usd } from '../format'

const shortMonth = (d: string) => `${d.slice(5, 7)}/${d.slice(2, 4)}`
import { dynLabel, dynamicSizes, shortLegLabel, type Item, type MetaOverrides } from '../model'
import { familiesOf } from '../core/analysis'
import { RATINGS, RatingSelect } from '../ratings'
import type { Rating } from '../core/types'
import { SessionBadge } from './SessionWarning'

type SortKey = 'name' | 'trades' | 'netProfit' | 'maxDrawdown' | 'avgMonthly' | 'monthlyToDD' | 'winRate' | 'profitFactor' | 'worstDay'

const COLS: { key: SortKey; label: string; title?: string }[] = [
  { key: 'netProfit', label: 'Gewinn' },
  { key: 'maxDrawdown', label: 'Max DD', title: 'Vom realisierten Höchststand bis zum Tiefpunkt inkl. offener Buchverluste (MAE)' },
  { key: 'avgMonthly', label: 'Ø / Monat' },
  { key: 'monthlyToDD', label: 'Monat / DD', title: 'Ø Monatsgewinn geteilt durch Max DD' },
  { key: 'trades', label: 'Trades' },
  { key: 'winRate', label: 'Win %' },
  { key: 'profitFactor', label: 'PF' },
  { key: 'worstDay', label: 'Schlechtester Tag' },
]

interface Props {
  items: Item[]
  metrics: Map<string, Metrics>
  qtyOverrides: Record<string, number>
  setQty: (id: string, qty: number) => void
  onOpen: (key: string) => void
  setMeta: (id: string, patch: MetaOverrides[string]) => void
}

export function Overview({ items, metrics, qtyOverrides, setQty, onOpen, setMeta }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'monthlyToDD', dir: -1 })
  const [filter, setFilter] = useState<Rating | 'all' | 'none'>('all')

  const val = (it: Item, k: SortKey): number | string => (k === 'name' ? it.name : (metrics.get(it.key)?.[k] ?? 0))
  const sorted = (list: Item[]) =>
    [...list].sort((a, b) => {
      const x = val(a, sort.key)
      const y = val(b, sort.key)
      return (typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number)) * sort.dir
    })

  const head = (
    <tr>
      <th className="left" onClick={() => setSort({ key: 'name', dir: sort.key === 'name' ? (-sort.dir as 1 | -1) : 1 })}>Name</th>
      <th className="left">Kontrakte</th>
      <th className="left" title="Ausgewerteter Zeitraum – beschränkt auf den Bereich, in dem alle Algos Daten haben">Daten</th>
      {COLS.map((c) => (
        <th
          key={c.key}
          title={c.title}
          className={sort.key === c.key ? 'sorted' : ''}
          onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? (-sort.dir as 1 | -1) : -1 })}
        >
          {c.label}
          {sort.key === c.key ? (sort.dir === -1 ? ' ↓' : ' ↑') : ''}
        </th>
      ))}
    </tr>
  )

  const row = (it: Item) => {
    const m = metrics.get(it.key)
    if (!m) return null
    const algoId = it.kind === 'algo' ? it.legs[0].strategyId : null
    const meta = algoId ? library.meta[algoId] : null
    return (
      <tr key={it.key} onClick={() => onOpen(it.key)} className="clickable">
        <td className="left name">
          <div className="name-cell">
            {meta && <RatingSelect meta={meta} onChange={(rating) => setMeta(meta.id, { rating })} />}
            <span>{it.name}</span>
            <SessionBadge legs={it.legs} period={m.trades ? m.period : undefined} />
          </div>
          <small className="muted">
            {meta ? (meta.algo ?? 'Algo-Familie fehlt') : `${familiesOf(library, it.legs).length} Algo-Slots · ${it.legs.length} Profile${it.dll ? ` · DLL ${usd(it.dll)}` : ''}`}
          </small>
        </td>
        <td className="left">
          {meta ? (
            <span className="qty" onClick={(e) => e.stopPropagation()}>
              <input
                type="number"
                min={1}
                value={qtyOverrides[meta.id] ?? meta.defaultQty}
                onChange={(e) => setQty(meta.id, Math.max(1, Number(e.target.value) || 1))}
              />
              × {meta.instrument}
              {dynamicSizes(meta.id) && (
                <small
                  className="muted"
                  title={`Dynamische Größe: der Algo handelt selbst ${dynamicSizes(meta.id)!.join(' oder ')} Kontrakte (Base-Size ${dynamicSizes(meta.id)![0]}). Die Zahl links ist der Multiplikator.`}
                >
                  {dynLabel(meta.id, qtyOverrides[meta.id] ?? meta.defaultQty)}
                </small>
              )}
            </span>
          ) : (
            <span className="muted">{it.legs.map(shortLegLabel).join(' + ')}</span>
          )}
        </td>
        <td className="left muted small">{m.trades ? `${shortMonth(m.period.from)}–${shortMonth(m.period.to)}` : 'keine Daten'}</td>
        <td className={m.netProfit >= 0 ? 'pos' : 'neg'}>{usd(m.netProfit)}</td>
        <td title={`am ${fmtDate(m.maxDrawdownDay)} · nur realisiert: ${usd(m.maxDrawdownClosed)}`}>{usd(m.maxDrawdown)}</td>
        <td>{usd(m.avgMonthly)}</td>
        <td className="key">{ratio(m.monthlyToDD)}</td>
        <td>{m.trades}</td>
        <td>{pct(m.winRate)}</td>
        <td>{num2(m.profitFactor)}</td>
        <td className="neg" title={fmtDate(m.worstDayDate)}>{usd(m.worstDay)}</td>
      </tr>
    )
  }

  const algos = items.filter((i) => {
    if (i.kind !== 'algo') return false
    const r = library.meta[i.legs[0].strategyId]?.rating
    return filter === 'all' || (filter === 'none' ? !r : r === filter)
  })
  const stacks = items.filter((i) => i.kind === 'stack')

  return (
    <div className="card">
      <div className="toolbar">
        <span className="muted small">Rating</span>
        <div className="segmented" role="group" aria-label="Rating-Filter">
          {(
            [
              ['all', 'Alle'],
              ...RATINGS.map((r) => [r.key, r.label]),
              ['none', 'ohne'],
            ] as [typeof filter, string][]
          ).map(([k, l]) => (
            <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)} title={RATINGS.find((r) => r.key === k)?.desc}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>{head}</thead>
          <tbody>
            <tr className="section">
              <td colSpan={11}>Strategien ({algos.length})</td>
            </tr>
            {sorted(algos).map(row)}
            <tr className="section">
              <td colSpan={11}>Stacks ({stacks.length})</td>
            </tr>
            {sorted(stacks).map(row)}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Zeile anklicken für Details. Die Kontraktzahl der Strategien ist direkt in der Tabelle änderbar (gilt für die Einzelansicht, Stacks
        haben eigene Mengen). Rating direkt am Namen wählen (wird im Browser gespeichert); Algo-Familie in der Detailansicht. Max DD = Höchststand bis Tiefpunkt inkl. offener Buchverluste; bei gleichzeitig offenen Trades werden die MAEs
        als gleichzeitig angenommen (Worst Case). Kosten: pro Kontrakt und Roundtrip abgezogen. ⚠ = Trades, die nicht bis 15:55 ET
        geschlossen sind (über Nacht oder später) – Details in der Einzelansicht.
      </p>
    </div>
  )
}
