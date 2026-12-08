import { useMemo, useState } from 'react'
import { library } from '../core/registry'
import { checkLegsFlatBy, type SessionCheck } from '../core/session'
import type { Leg, Period } from '../core/types'
import { fmtDate } from '../format'

function useSessionCheck(legs: Leg[], period?: Period): SessionCheck {
  return useMemo(() => checkLegsFlatBy(legs, library.trades, period), [legs, period])
}

const summary = (c: SessionCheck) =>
  `${c.violations.length} von ${c.trades} Trades nicht bis ${c.flatBy} ET geschlossen` +
  ` (${c.overnight} über Nacht, ${c.late} nach ${c.flatBy})`

/** Kleines ⚠ für die Übersichtstabelle */
export function SessionBadge({ legs, period }: { legs: Leg[]; period?: Period }) {
  const c = useSessionCheck(legs, period)
  if (!c.violations.length) return null
  return (
    <span className="session-badge" title={`${summary(c)} – auf Prop-Accounts würde zwangsweise geschlossen, Cash-Accounts hätten Overnight-Margin`}>
      ⚠ {c.violations.length}
    </span>
  )
}

/** Warnbanner in der Detailansicht */
export function SessionWarning({ legs, period }: { legs: Leg[]; period?: Period }) {
  const c = useSessionCheck(legs, period)
  const [open, setOpen] = useState(false)
  if (!c.violations.length) return null
  const names = (id: string) => library.meta[id]?.name ?? id
  const multi = new Set(legs.map((l) => l.strategyId)).size > 1
  return (
    <div className="session-warning">
      <b>⚠ {summary(c)}.</b> Auf Prop-Accounts würden diese Trades zwangsweise geschlossen, auf Cash-Accounts greift die Overnight-Margin –
      die Backtest-Ergebnisse sind dafür zu optimistisch bzw. ungenau. Im Algo-Profil „Close at End of Hours“ / Closure Time vor {c.flatBy}{' '}
      setzen und neu backtesten.{' '}
      <button className="link" onClick={() => setOpen(!open)}>
        {open ? 'Trades ausblenden' : 'Trades anzeigen'}
      </button>
      {open && (
        <div className="table-wrap">
          <table className="grid compact">
            <thead>
              <tr>
                {multi && <th className="left">Algo</th>}
                <th className="left">Einstieg</th>
                <th className="left">Ausstieg</th>
                <th className="left">Art</th>
                <th className="left">Exit-Grund</th>
                <th>Punkte</th>
              </tr>
            </thead>
            <tbody>
              {c.violations.map(({ trade: t, overnight, exitTime }) => (
                <tr key={`${t.strategyId}-${t.index}-${t.entryT}`}>
                  {multi && <td className="left">{names(t.strategyId)}</td>}
                  <td className="left">{fmtDate(t.day)}</td>
                  <td className="left">
                    {fmtDate(t.exitDay)} {exitTime}
                  </td>
                  <td className="left">{overnight ? 'über Nacht' : `nach ${c.flatBy}`}</td>
                  <td className="left muted">{t.exitReason}</td>
                  <td className={t.pnlPoints >= 0 ? 'pos' : 'neg'}>{t.pnlPoints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
