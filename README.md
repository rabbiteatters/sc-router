# Star Citizen Package Route Planner

A desktop-first, local-browser prototype for collecting package mission details from screenshots, editing them, and generating a pickup-before-delivery route.

## Requirements
- Node.js 20 LTS or newer
- npm
- Internet access on first OCR run (Tesseract.js downloads its English language data)

## Run locally
1. Extract the ZIP.
2. Open a terminal in the project folder.
3. Run `npm install`.
4. Run `npm run dev`.
5. Open the local URL printed by Vite (normally http://localhost:5173).

## Production build
- `npm run build`
- `npm run preview`

## How to use
1. Upload full-resolution screenshots of the Contracts page with one selected mission per screenshot.
2. The scanner reads only the selected mission. It creates one row for each package by pairing **Deliver** and **Collect** objectives. You can also paste contract text.
3. In the review panel, compare each row with the screenshot, edit uncertain fields, and inspect the OCR text if needed. Click **Import these packages** when correct.
4. Set your starting location and select **Build best route**.
5. Add relative travel costs for location pairs if available. Mark missions complete after delivery.

## GitHub Desktop update
1. Extract this ZIP into a temporary folder.
2. In GitHub Desktop choose **Repository → Show in Explorer**.
3. Copy the extracted project contents into that repository folder, replacing matching files; keep its existing `.git` folder.
4. Return to GitHub Desktop; commit the changes and click **Push origin**.
5. Check **Actions** on GitHub. The workflow deploys to `https://rabbiteatters.github.io/sc-router/`.

## Important accuracy notes
- This MVP does not connect to Star Citizen, RSI, game telemetry, or a live Stanton/Nyx location database.
- The initial sample missions are clearly illustrative; delete or edit them before planning a real run.
- The optimiser uses a greedy nearest-next-stop heuristic with pickup-before-delivery precedence. It is not a globally optimal vehicle-routing solver.
- Unspecified travel legs use a default cost of 100. Add your own travel-cost estimates to influence the route. Costs are symmetric in this version.
- It does not yet model quantum travel restrictions, planetary approach/landing time, hangar delays, hostile areas, mission expiry, or package size.
- OCR is tuned for 1920×1080 English Contracts screenshots matching the supplied layout. UI scaling, scrolling, blur and clipping may still produce incomplete rows; confirm every row.
- Images are processed in the browser. No screenshot upload server is included.

## Project structure
- `src/App.jsx` — OCR, mission editing, route optimisation, local persistence
- `src/style.css` — interface styling
- `src/main.jsx` — React entry point
- `index.html` — page shell

## Next useful upgrade
Add a verified in-game location catalogue and directed travel-time matrix (quantum and surface legs separately). That would allow the route planner to produce much more meaningful routes than generic location-name sorting.
