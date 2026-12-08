# Prop Sim – Hinweise für Claude

Web-App (Vite + React + TypeScript), läuft komplett im Browser, Deployment über Vercel (Push auf `main`).
Sprache der App und der Kommunikation: Deutsch.

**Git:** Änderungen immer direkt auf `main` pushen (ausdrücklicher Wunsch des Users), damit sie sofort live gehen. Vorher `npm test && npm run build`.

## Neue Backtests hochgeladen

1. **Immer nachfragen**, bevor importiert wird:
   - Instrument (z. B. MNQ, MES, M2K, NQ, ES …) – Mini-Backtests werden als **Micro** angelegt (NQ → MNQ, ES → MES …), außer der User will ausdrücklich Mini (`--mini`)
   - Kontraktzahl (Standard-Qty), mit der der Algo gehandelt wird – Standard: **1 Micro**
   - Name/Bezeichnung, falls aus dem Dateinamen nicht eindeutig
   - Kosten pro Kontrakt und Roundtrip inkl. Slippage: **Micro $2, Mini $20** (Import-Skript setzt das automatisch), außer der User sagt etwas anderes
   - Bei Mini vs. Micro (z. B. RTY vs. M2K) im Zweifel nachfragen
   - **Rating** (`official` = QV Official, `safe` = Safe (kein offizieller Algo, nur minimale Anpassungen), `optimized` = Optimized, `heavy` = Heavy Fitted) und **Algo-Familie** (z. B. QORB, Omega NQ, Q-Chronos – bestimmt den Algo-Slot)
2. **Flat-Regel prüfen (Pflicht, sofort beim Upload, auch vor dem Import):** Alle Trades müssen bis **15:55 ET ihres Handelstags** geschlossen sein – keine Trades über die tägliche Pause, keine Ausstiege nach 15:55. Der Handelstag beginnt um 18:00 ET am Vortag: Abend-Sessions (Tokyo, London) ab 18:00 sind erlaubt und zählen zum nächsten Tag. Grund: Prop-Firmen schließen zwangsweise, Cash-Accounts hätten Overnight-Margin.
   ```bash
   node scripts/check-flat.mjs <upload.csv>
   ```
   Bei Verstößen dem User **direkt Bescheid geben** (Anzahl, über Nacht vs. nach 15:55, Beispiele mit Datum/Exit-Grund) und empfehlen, im Algo-Profil „Close at End of Hours“ bzw. eine Closure Time vor 15:55 zu setzen und neu zu backtesten. Importieren nur, wenn der User das trotzdem will. Die App zeigt solche Backtests mit ⚠ an (Logik: `src/core/session.ts`, `FLAT_BY`).
3. Import:
   ```bash
   node scripts/import-backtest.mjs --file <upload.csv> --id <id> --name "<Name>" --instrument NQ --qty 1 --algo "QORB" --rating official
   ```
4. Stacks verwaltet der User selbst in der App (Stack-Builder, im Browser gespeichert). `src/data/stacks.json` bleibt leer – keine fest hinterlegten Stacks anlegen, außer der User verlangt es ausdrücklich. Wenn der User einen Stack nennt: Zahlen liefern und ggf. eine Import-JSON bereitstellen.
5. `npm test && npm run build`, dann committen und direkt auf `main` pushen.

## Konventionen

- CSV-Werte (`pnl_points`, `mae`, `mfe`) sind Punkte pro 1 Kontrakt; Skalierung erfolgt über `quantity` (dynamische Positionsgröße, die der Algo im Backtest selbst wählt, Standard 1; `Leg.qty` ist der Multiplikator auf die Base-Size) `× Leg.qty × pointValue`, Kosten ebenso pro Kontrakt.
- Backtest-Exporte sind normalerweise Minis (NQ, ES …) – das Symbol steht im Dateinamen. In der App werden sie als Micro (MNQ, MES …) mit Standard 1 Kontrakt geführt; das Import-Skript rechnet automatisch um (gleiche Preise, Punktwert/10, Kosten $2).
- Max Drawdown = Höchststand (realisiert) bis Tiefpunkt inkl. offener Buchverluste (MAE). Überlappende Trades: MAEs werden als gleichzeitig angenommen (Worst Case).
- Kernkennzahl: Ø Monatsgewinn / Max DD (immer inkl. MAE).
- Mehrere Algos auf demselben Symbol: gegenseitiges Flatten (`src/core/flatten.ts`), global ein-/ausschaltbar im Stack-Builder.
- Zeiträume werden pro Algo/Stack auf den Datenbereich beschränkt (`clampPeriod`): Stack = Schnittmenge der Algos; Beginn = Monatserster des ersten Trades, Ende = Datenende, wenn der letzte Trade < 45 Tage davor liegt.
- Backtest-Updates: neue CSV per Import-Skript mit gleicher `--id` einspielen (überschreibt Datei + Metadaten, Instrument/Qty/Kosten mitgeben).
- Rechenlogik gehört in `src/core/` (reine Funktionen, mit Tests in `*.test.ts`), UI in `src/components/`.
- Projektplan: `docs/PLAN.md`.
