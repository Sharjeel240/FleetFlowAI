# FleetFlow AI

A local logistics-demand and resource-allocation MVP for Hyderabad. The Flask service stores delivery-zone data in SQLite, forecasts the next hour by blending recent order history/trend with the current snapshot, detects capacity shortages, and recommends vehicle transfers. The delay estimate is a simple illustrative metric: demand-weighted zone delivery time plus a backlog penalty proportional to uncovered orders. These are sample data and transparent heuristics, not live feeds or a trained AI model. The React dashboard displays those results, a zoomable Leaflet/OpenStreetMap map with a Google Maps link, and a working 3× demand simulation.

## Team Name

Blue Arceus

## PS_ID

3.2 – Surge-Demand Resource AllocatioN


## Requirements

- Python 3.10+
- Node.js 18+
- Internet access is needed for the OpenStreetMap map tiles and Google Fonts; the application and its calculations run locally.

## Run locally

From the project root, open two terminals.

**Terminal 1 — API and SQLite database**

```powershell
cd server
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python app.py
```

The API starts at `http://127.0.0.1:5000`. It creates `server/fleetflow.db` and seeds six Hyderabad delivery zones on first launch. On upgrade from the original Bengaluru demo dataset, it refreshes the database with the Hyderabad sample zones.

**Terminal 2 — web dashboard**

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://127.0.0.1:5173`). Vite proxies `/api` requests to Flask.

## Try the workflow

- Select one or more zones in the demand table and click **Simulate 3x Demand**. Orders, forecast, shortage alerts, map, and suggested vehicle movements recalculate from the SQLite-backed zone data.
- Adjust **Available fleet** to model limited vehicle availability, then click **Apply**.
- Click **Reset** to restore baseline orders and the full fleet.
- Use **Export report** to print or save a PDF from the browser.

## Run backend tests

```powershell
cd server
python -m unittest -v
```

The API endpoints are `GET /api/health`, `GET /api/dashboard`, `POST /api/simulate`, `POST /api/reset`, and `PUT /api/fleet`.
