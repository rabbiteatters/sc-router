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
1. Upload one or more screenshots of the accepted package missions.
2. OCR scans the screenshots and creates candidate location rows.
3. Manually correct the mission name, pickup, delivery, and system fields. OCR cannot reliably infer the role of each location from arbitrary screenshots.
4. Set your starting location.
5. Select **Build best route**.
6. Optionally enter relative travel costs for location pairs. The values are saved in this browser's local storage.
7. Tick a mission's Done checkbox after its delivery is complete. Export the mission list as CSV when needed.

## Important accuracy notes
- This MVP does not connect to Star Citizen, RSI, game telemetry, or a live Stanton/Nyx location database.
- The initial sample missions are clearly illustrative; delete or edit them before planning a real run.
- The optimiser uses a greedy nearest-next-stop heuristic with pickup-before-delivery precedence. It is not a globally optimal vehicle-routing solver.
- Unspecified travel legs use a default cost of 100. Add your own travel-cost estimates to influence the route. Costs are symmetric in this version.
- It does not yet model quantum travel restrictions, planetary approach/landing time, hangar delays, hostile areas, mission expiry, or package size.
- Screenshot OCR is review-first: game UI scale, resolution, language, and image compression affect recognition.
- Images are processed in the browser. No screenshot upload server is included.

## Project structure
- `src/App.jsx` — OCR, mission editing, route optimisation, local persistence
- `src/style.css` — interface styling
- `src/main.jsx` — React entry point
- `index.html` — page shell

## Next useful upgrade
Add a verified in-game location catalogue and directed travel-time matrix (quantum and surface legs separately). That would allow the route planner to produce much more meaningful routes than generic location-name sorting.
