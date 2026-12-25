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
- **Faction reputation:** a separate page. Press Print Screen while Reputation & Career is open and auto scan reads the faction, track, standing, rank, and bar fill. You can also use Scan latest, drop, paste, or choose images. **Scan settings** holds the screenshot folder, the auto scan switch, how many minutes back to look, and the most images per scan. Every track shows its ranks on one line, with the current rank's percentage and estimated rep underneath, and a list of updates that open to show the values before and after. Rep is estimated from the bar fill and the rank thresholds in `src/lib/repRanks.ts`. Star a faction to keep it at the top.
- **Language packs (Settings, top right):** pick a common community pack (StarStrings, ScCompLangPack and its remixes, Dymerz translations), import a `global.ini` from your computer, or paste another GitHub link (repo, folder, file or raw URL). Contract titles and givers render the way the game shows them, OCR matches pack titles back to their contract, translated objective lines are read, and screenshots use the pack's OCR language.
- **Share:** snapshot links plus live edit / run / view links

## Run

```bash
npm install
npm run dev
```

The package router opens at `/sc-router/`. Faction reputation is a separate page at `/sc-reputation/`, or `/sc-router/reputation.html` on the published site.

On the published site, faction reputation needs a screenshot folder chosen in Scan settings (Chrome or Edge) before auto scan and Scan latest work. The local server uses `Pictures\Star Citizen` until you choose another. Game icons and dossier descriptions are read from the local Star Citizen install, so the published site shows the logo cropped from your screenshot instead. Scans are saved in the browser separately for each address.

Refresh the bundled SCMDB delivery templates with `npm run fetch-scmdb` (Node 22.18+).

## Credits

- Routing approach adapted from ideas in SuperCargo (`src/shared/route.ts`)
- UX patterns (capacity, Gm summary) from sc-hauling.tools
- Coordinates from [UEXcorp](https://uexcorp.space) snapshots bundled in SuperCargo
- Contract data from [SCMDB](https://scmdb.net/)

Unofficial Star Citizen community tool — not affiliated with CIG/RSI.
