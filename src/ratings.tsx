import type { Rating, StrategyMeta } from './core/types'

export const RATINGS: { key: Rating; label: string; desc: string }[] = [
  {
    key: 'official',
    label: 'QV Official',
    desc: 'Von QuantVue bereitgestellt bzw. Grundkonfiguration – höchstes Vertrauen, dass es auch im nächsten Jahr läuft',
  },
  {
    key: 'safe',
    label: 'Safe',
    desc: 'Kein offizieller Algo, aber nur minimale Anpassungen – Risikoprofil zwischen QV Official und Optimized',
  },
  {
    key: 'optimized',
    label: 'Optimized',
    desc: 'Wenige, nachvollziehbare Anpassungen (z. B. ORB nur die ersten 25 statt 45 Minuten)',
  },
  {
    key: 'heavy',
    label: 'Heavy Fitted',
    desc: 'Viele/spitze Anpassungen (z. B. 8-Min-Timeframe, Fenster 9:32–9:47) – mit wenig Kapital laufen lassen und Performance beobachten',
  },
]

export const ratingLabel = (r?: Rating) => RATINGS.find((x) => x.key === r)?.label ?? 'ohne Rating'

export function RatingBadge({ rating }: { rating?: Rating }) {
  const r = RATINGS.find((x) => x.key === rating)
  return (
    <span className={`badge rating-${rating ?? 'none'}`} title={r?.desc ?? 'Noch kein Rating vergeben'}>
      {r?.label ?? '–'}
    </span>
  )
}

/** Kompakte Auswahl, die wie ein Badge aussieht */
export function RatingSelect({ meta, onChange }: { meta: StrategyMeta; onChange: (r: Rating | '') => void }) {
  return (
    <select
      className={`badge rating-${meta.rating ?? 'none'}`}
      value={meta.rating ?? ''}
      title={RATINGS.find((x) => x.key === meta.rating)?.desc ?? 'Rating vergeben'}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value as Rating | '')}
    >
      <option value="">– Rating –</option>
      {RATINGS.map((r) => (
        <option key={r.key} value={r.key}>
          {r.label}
        </option>
      ))}
    </select>
  )
}
