#!/usr/bin/env node
// Prüft einen QuantVue-Backtest-Export: sind alle Trades bis 15:55 ET ihres Handelstags geschlossen?
// Der Handelstag beginnt um 18:00 ET am Vortag (Tokyo-/London-Session zählt zum nächsten Tag).
// Nutzung:
//   node scripts/check-flat.mjs <pfad.csv> [weitere.csv ...] [--flat-by 15:55]
// Gleiche Regel wie src/core/session.ts (FLAT_BY). Exit-Code 2, wenn Verstöße gefunden wurden.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const FLAT_BY = '15:55'
export const SESSION_OPEN = '18:00'

const toMin = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16)) / 60000
const hm = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5)

/** Liefert { trades, violations: [{ row, entry, exit, reason, overnight }] } */
export function checkCsv(csv, flatBy = FLAT_BY) {
  const lines = csv.trim().split(/\r?\n/)
  const head = lines[0].split(',').map((h) => h.trim())
  const iEntry = head.indexOf('entry_date')
  const iExit = head.indexOf('exit_date')
  const iReason = head.indexOf('exit_reason')
  const iNr = head.indexOf('#')
  if (iEntry < 0 || iExit < 0) throw new Error('CSV-Spalten entry_date/exit_date fehlen')
  const violations = []
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    const c = line.split(',')
    const entry = c[iEntry].trim()
    const exit = c[iExit].trim()
    const e = toMin(entry)
    const midnight = e - (((e % 1440) + 1440) % 1440)
    const tradingDay = entry.slice(11, 16) >= SESSION_OPEN ? midnight + 1440 : midnight
    const x = toMin(exit)
    const overnight = x >= tradingDay + hm(SESSION_OPEN)
    if (x > tradingDay + hm(flatBy)) {
      violations.push({ row: iNr >= 0 ? c[iNr] : '', entry, exit, reason: iReason >= 0 ? c[iReason] : '', overnight })
    }
  }
  return { trades: lines.length - 1, violations }
}

/** Gibt die Warnung aus; true = Verstöße gefunden */
export function report(label, result, flatBy = FLAT_BY) {
  const v = result.violations
  if (!v.length) {
    console.log(`✓ ${label}: alle ${result.trades} Trades bis ${flatBy} ET ihres Handelstags geschlossen`)
    return false
  }
  const overnight = v.filter((x) => x.overnight).length
  console.warn(
    `⚠ ${label}: ${v.length} von ${result.trades} Trades NICHT bis ${flatBy} ET geschlossen ` +
      `(${overnight} über Nacht, ${v.length - overnight} nach ${flatBy}). ` +
      'Prop-Accounts würden zwangsweise schließen, Cash-Accounts hätten Overnight-Margin.',
  )
  for (const x of v.slice(0, 10)) console.warn(`   #${x.row} ${x.entry} -> ${x.exit} (${x.reason}${x.overnight ? ', über Nacht' : ''})`)
  if (v.length > 10) console.warn(`   … und ${v.length - 10} weitere`)
  return true
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  let flatBy = FLAT_BY
  const files = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--flat-by') flatBy = args[++i]
    else files.push(args[i])
  }
  if (!files.length) {
    console.error('Nutzung: node scripts/check-flat.mjs <pfad.csv> [weitere.csv ...] [--flat-by 15:55]')
    process.exit(1)
  }
  let bad = false
  for (const f of files) bad = report(path.basename(f), checkCsv(fs.readFileSync(f, 'utf8'), flatBy), flatBy) || bad
  process.exit(bad ? 2 : 0)
}
