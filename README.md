# SC Package Router

Web planner for Star Citizen courier / delivery contracts — multi-mission routes for small hand-held packages under your ship's capacity.

Rebuilt from SC Hauling Companion. Inspired by [SuperCargo](https://github.com/AquatikJustice/SuperCargo) (capacitated pickup-and-delivery routing) and [sc-hauling.tools](https://sc-hauling.tools/) (run config, distance in Gm).

## Features

- **Packages, not crates:** every amount is a package count. A hand-held package is 1/8 SCU, so capacity = hold SCU × **packages per SCU** (default 8). Lower it when a ship's grid can't snap packages tightly.
- **Live APIs:** ships from [UEX](https://api.uexcorp.uk/2.0/) (modular cargo from Erkul / Star Citizen Wiki); locations from UEX terminals + scunpacked coords; LIVE / PTU channel switch
- **Courier contracts:** Local / Planetary / Stellar / Interstellar Delivery, contractor ranks (Applicant → Elite Contractor), givers and demo contracts from [SCMDB](https://scmdb.net/)
- **No skipped stops:** every pickup and drop-off is routed; trips split only when packages exceed the hold
- **Route runner:** step through stops, mark loads/unloads, amend the package count picked up on site, Calculate rest, rearrange
- **OCR / paste:** screenshot drop, Ctrl+V, multi-screenshot batches, or paste contract text (browser-local Tesseract). Reads `Deliver … to …` / `Collect … from …` objectives plus the briefing's pickup / drop-off lines.
- **Faction reputation:** a separate local page. Print Screen while Reputation & Career is open, or use Scan latest, drop, or paste. OCR reads the faction, reputation track, standing, rank, and bar fill. Icons come from the local Star Citizen install when it is available, and otherwise from the selected list row. Each entry is tagged Guild or Faction. A faction is also tagged with the guild it belongs to, and a guild is tagged with the factions that belong to it. The left panel lists faction and guild cards of the same height, each with its current rank. Star a faction to keep it at the top. Clicking a card opens that faction on the right, with a dossier description and the rank ladder. Scan latest and Scan screenshot sit at the top right of the page. Standing such as Neutral or Hostile sits under the faction, and each track shows its rank number. The progress colour changes as the rank and bar rise. Tracks such as Standing and Hauling stay separate.
- **Language packs (Settings, top right):** pick a common community pack (StarStrings, ScCompLangPack and its remixes, Dymerz translations), import a `global.ini` from your computer, or paste another GitHub link (repo, folder, file or raw URL). Contract titles and givers render the way the game shows them, OCR matches pack titles back to their contract, translated objective lines are read, and screenshots use the pack's OCR language.
- **Share:** snapshot links plus live edit / run / view links

## Run

```bash
npm install
npm run dev
```

The package router opens at `/sc-router/`. Faction reputation is a separate page at `/sc-reputation/`.

Refresh the bundled SCMDB delivery templates with `npm run fetch-scmdb` (Node 22.18+).

## Credits

- Routing approach adapted from ideas in SuperCargo (`src/shared/route.ts`)
- UX patterns (capacity, Gm summary) from sc-hauling.tools
- Coordinates from [UEXcorp](https://uexcorp.space) snapshots bundled in SuperCargo
- Contract data from [SCMDB](https://scmdb.net/)

Unofficial Star Citizen community tool — not affiliated with CIG/RSI.
