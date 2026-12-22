# SC Package Route Planner

Desktop browser planner for Star Citizen package contracts. Uses a screenshot OCR popup modeled around the user's SC Hauling Companion workflow.

## Start locally

Install Node.js 20+, then in this folder run:

```bash
npm install
npm run dev
```

The GitHub Pages workflow builds and deploys from `main`. `vite.config.js` has the `/sc-router/` base path.

## Using the planner

- Upload one or more screenshots of the Contracts page, with one selected contract in each image. The popup shows the selected screenshot with the companion-style zoom controls: mouse wheel or +/- buttons, 100–400%, and drag to pan. Each objective becomes a row in an Item | Pickup | Drop-off table; rows with matching pickup and drop-off locations are grouped without merging separate packages.
- Edit incomplete OCR results in the popup. You can add or remove packages and view raw OCR text. **Save mission** imports the whole reviewed contract; batch navigation moves between screenshots. You can paste contract text in a manual mission popup.
- The mission list groups packages with the same pickup or delivery location. The route combines all missions into stops grouped by location. Pickups precede their deliveries.
- UEX 2.0 supplies suggestions for locations (`outposts`, `poi`, `space_stations`, `cities`, `terminals`) and names (`commodities`, `items`). The app fetches these from the browser and never forces a suggested name; missing or unlisted places can be typed manually. UEX availability and browser cross-origin restrictions can affect suggestions.

## Accuracy and limitations

OCR crop positions are tuned for the supplied 1920×1080 English Contracts screenshots. Text obscured by UI effects or outside the visible objectives may be missing; inspect each package before saving. Package count reflects *visible* objective pairs, not necessarily the entire mission if the objectives list is scrolled.

The route is a greedy pickup-before-delivery ordering based on estimated relative travel costs (unknown pairs cost 100). It does not use verified quantum distances or surface travel times. Mission data stays in browser localStorage on that device; screenshots are processed locally and are not saved. UEX lookup requests go to UEX servers.
