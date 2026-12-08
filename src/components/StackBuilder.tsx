import { useMemo, useRef, useState } from 'react'
import { library } from '../core/registry'
import type { Period, Stack } from '../core/types'
import { downloadJson } from '../store'
import { dynLabel, dynamicSizes, metricsFor, shortLegLabel, type Item } from '../model'
import { EquityCharts, Kpis } from './Detail'
import { familyOf } from '../core/analysis'
import type { FlattenOpts } from '../core/flatten'
import { RatingBadge } from '../ratings'
import { StackInsights } from './StackInsights'
import { DailyLossCheck } from './DailyLossCheck'
import { usd } from '../format'

interface Props {
  builtin: Stack[]
  user: Stack[]
  period: Period
  /** nur als Abhängigkeit: ändert sich bei Rating/Algo-Familie/Flatten */
  items: Item[]
  flat: FlattenOpts
  setFlat: (f: FlattenOpts) => void
  slotLimit: number
  setSlotLimit: (n: number) => void
  onSave: (s: Stack) => void
  onDelete: (id: string) => void
  onImport: (stacks: Stack[]) => void
}

const newId = () => 'u' + Date.now().toString(36)

function emptyStack(): Stack {
  return {
    id: newId(),
    name: 'Neuer Stack',
    legs: Object.values(library.meta).map((m) => ({ strategyId: m.id, qty: m.defaultQty })),
  }
}

export function StackBuilder({ builtin, user, period, items, flat, setFlat, slotLimit, setSlotLimit, onSave, onDelete, onImport }: Props) {
  const [draft, setDraft] = useState<Stack>(() => emptyStack())
  // Strategien, die im Entwurf aktiv sind (qty > 0); qty bleibt beim Abwählen erhalten
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(Object.keys(library.meta).map((id) => [id, true])),
  )
  const fileRef = useRef<HTMLInputElement>(null)

  const activeLegs = useMemo(() => draft.legs.filter((l) => enabled[l.strategyId] && l.qty > 0), [draft, enabled])
  // items als Abhängigkeit: Neuberechnung bei geänderter Flatten-Einstellung
  const m = useMemo(() => metricsFor(activeLegs, period, draft.dailyLossLimit), [activeLegs, period, items, draft.dailyLossLimit])
  const families = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const l of activeLegs) {
      const f = familyOf(library.meta[l.strategyId])
      map.set(f, [...(map.get(f) ?? []), library.meta[l.strategyId].name])
    }
    return [...map]
  }, [activeLegs, items])
  const isUserStack = user.some((u) => u.id === draft.id)

  const load = (s: Stack, asCopy: boolean) => {
    const legs = Object.values(library.meta).map((meta) => {
      const leg = s.legs.find((l) => l.strategyId === meta.id)
      return { strategyId: meta.id, qty: leg?.qty ?? meta.defaultQty }
    })
    setEnabled(Object.fromEntries(Object.keys(library.meta).map((id) => [id, s.legs.some((l) => l.strategyId === id)])))
    setDraft({ id: asCopy ? newId() : s.id, name: asCopy ? `${s.name} (Kopie)` : s.name, legs, dailyLossLimit: s.dailyLossLimit })
  }

  const save = () =>
    onSave({ id: draft.id, name: draft.name.trim() || 'Stack', legs: activeLegs, ...(draft.dailyLossLimit ? { dailyLossLimit: draft.dailyLossLimit } : {}) })

  const importFile = async (f: File) => {
    try {
      const data = JSON.parse(await f.text())
      if (!Array.isArray(data)) throw new Error('Kein Array')
      onImport(data.filter((s) => s && s.id && s.name && Array.isArray(s.legs)))
    } catch (e) {
      alert('Import fehlgeschlagen: ' + (e as Error).message)
    }
  }

  return (
    <div className="builder">
      <aside className="card">
        <h3>Gespeicherte Stacks</h3>
        <ul className="stack-list">
          {builtin.map((s) => (
            <li key={s.id}>
              <div>
                <b>{s.name}</b>
                <small className="muted">{s.legs.map(shortLegLabel).join(' + ')} · im Repo</small>
              </div>
              <button className="ghost" onClick={() => load(s, true)}>
                Kopieren
              </button>
            </li>
          ))}
          {user.map((s) => (
            <li key={s.id} className={s.id === draft.id ? 'active' : ''}>
              <div>
                <b>{s.name}</b>
                <small className="muted">{s.legs.map(shortLegLabel).join(' + ')}
                  {s.dailyLossLimit ? ` · DLL ${usd(s.dailyLossLimit)}` : ''} · im Browser</small>
              </div>
              <span className="row-actions">
                <button className="ghost" onClick={() => load(s, false)}>
                  Bearbeiten
                </button>
                <button className="ghost danger" onClick={() => confirm(`„${s.name}“ löschen?`) && onDelete(s.id)}>
                  ✕
                </button>
              </span>
            </li>
          ))}
        </ul>
        <div className="row-actions wrap">
          <button
            className="ghost"
            onClick={() => {
              setDraft(emptyStack())
              setEnabled(Object.fromEntries(Object.keys(library.meta).map((id) => [id, true])))
            }}
          >
            + Neuer Stack
          </button>
          <button className="ghost" onClick={() => downloadJson('stacks.json', user)} disabled={!user.length}>
            Export
          </button>
          <button className="ghost" onClick={() => fileRef.current?.click()}>
            Import
          </button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        </div>
        <p className="hint">Selbst angelegte Stacks werden in diesem Browser gespeichert. Mit Export sicherst du sie als JSON.</p>
      </aside>

      <section className="card">
        <div className="builder-head">
          <input className="title-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <button onClick={save} disabled={!activeLegs.length}>
            {isUserStack ? 'Speichern' : 'Als Stack speichern'}
          </button>
        </div>
        <table className="grid compact legs">
          <thead>
            <tr>
              <th className="left">Algo</th>
              <th className="left">Rating</th>
              <th className="left" title="Profile derselben Familie belegen zusammen einen Algo-Slot">Algo-Familie</th>
              <th className="left">Instrument</th>
              <th>Kontrakte</th>
            </tr>
          </thead>
          <tbody>
            {draft.legs.map((l, i) => {
              const meta = library.meta[l.strategyId]
              return (
                <tr key={l.strategyId} className={enabled[l.strategyId] ? '' : 'disabled'}>
                  <td className="left">
                    <label>
                      <input
                        type="checkbox"
                        checked={!!enabled[l.strategyId]}
                        onChange={(e) => setEnabled({ ...enabled, [l.strategyId]: e.target.checked })}
                      />{' '}
                      {meta.name}
                    </label>
                  </td>
                  <td className="left">
                    <RatingBadge rating={meta.rating} />
                  </td>
                  <td className="left muted">{meta.algo ?? <i title="In der Detailansicht festlegen">{meta.name}</i>}</td>
                  <td className="left muted">
                    {meta.instrument} · ${meta.pointValue}/Pkt
                    {dynamicSizes(meta.id) && (
                      <span title="Dynamische Größe: Kontrakte pro Trade = Größe im Backtest × Multiplikator"> · {dynLabel(meta.id, l.qty)}</span>
                    )}
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      value={l.qty}
                      disabled={!enabled[l.strategyId]}
                      onChange={(e) => {
                        const legs = [...draft.legs]
                        legs[i] = { ...l, qty: Math.max(1, Number(e.target.value) || 1) }
                        setDraft({ ...draft, legs })
                      }}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="slots">
          <span className={families.length > slotLimit ? 'slot-count over' : 'slot-count'}>
            Algo-Slots {families.length} / {slotLimit}
          </span>
          {families.map(([f, names]) => (
            <span key={f} className="chip" title={names.join('\n')}>
              {f}
              {names.length > 1 && <b> ×{names.length}</b>}
            </span>
          ))}
          <label className="dll-input" title="Accountweites Daily Loss Limit (Tradovate): bei Erreichen werden alle Trades geschlossen, Rest des Tages gesperrt">
            Daily Loss Limit ${' '}
            <input
              type="number"
              min={0}
              step={50}
              placeholder="ohne"
              value={draft.dailyLossLimit ?? ''}
              onChange={(e) => setDraft({ ...draft, dailyLossLimit: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })}
            />
          </label>
          <label className="muted small">
            Slot-Limit{' '}
            <input type="number" min={1} max={20} value={slotLimit} onChange={(e) => setSlotLimit(Math.max(1, Number(e.target.value) || 1))} />
          </label>
        </div>
        <div className="flat-opts">
          <label title="Algos auf demselben Symbol teilen sich die Position: ein Flatten-Exit (Zeit, Session-Ende, Invalidation …) schließt auch die offenen Trades der anderen Algos, ein Einstieg in Gegenrichtung nettet sie">
            <input type="checkbox" checked={flat.enabled} onChange={(e) => setFlat({ ...flat, enabled: e.target.checked })} /> Gleiches Symbol: gegenseitiges
            Flatten simulieren
          </label>
          <label className={flat.enabled ? '' : 'muted'} title="Take-Profit-Limits schließen nie fremde Trades. Stops nur, wenn aktiviert.">
            <input type="checkbox" disabled={!flat.enabled} checked={flat.stopsFlatten} onChange={(e) => setFlat({ ...flat, stopsFlatten: e.target.checked })} />{' '}
            Stop-Loss flattet ebenfalls
          </label>
          <span className="muted small">gilt für alle Stacks (Übersicht, Simulation, Monte Carlo)</span>
        </div>
        {activeLegs.length ? (
          <>
            <Kpis m={m} />
            <EquityCharts m={m} height={220} />
            <DailyLossCheck
              legs={activeLegs}
              period={period}
              flat={flat}
              dll={draft.dailyLossLimit}
              onApply={(limit) => setDraft({ ...draft, dailyLossLimit: limit })}
            />
            <StackInsights
              dll={draft.dailyLossLimit}
              legs={activeLegs}
              candidates={draft.legs.filter((l) => !enabled[l.strategyId])}
              period={period}
              flat={flat}
              slotLimit={slotLimit}
              deps={items}
              onAdd={(id) => setEnabled({ ...enabled, [id]: true })}
              onRemove={(id) => setEnabled({ ...enabled, [id]: false })}
            />
          </>
        ) : (
          <p className="muted">Mindestens einen Algo auswählen.</p>
        )}
      </section>
    </div>
  )
}
