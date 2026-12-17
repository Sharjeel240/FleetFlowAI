import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, jsonify, request
from flask_cors import CORS


ROOT = Path(__file__).resolve().parent
DATABASE = Path(os.environ.get("FLEETFLOW_DB", ROOT / "fleetflow.db"))
DATASET_VERSION = "hyderabad-v1"
app = Flask(__name__)
CORS(app)

SEED_ZONES = [
    {
        "id": "gachibowli",
        "name": "Gachibowli",
        "lat": 17.4401,
        "lng": 78.3489,
        "orders": 74,
        "vehicles": 5,
        "capacity": 20,
        "avg_delivery": 32,
        "history": [48, 52, 50, 55, 59, 57, 61, 58, 64, 67, 70, 72],
    },
    {
        "id": "hitech-city",
        "name": "Hitech City",
        "lat": 17.4435,
        "lng": 78.3772,
        "orders": 91,
        "vehicles": 5,
        "capacity": 22,
        "avg_delivery": 41,
        "history": [58, 60, 63, 61, 66, 70, 68, 74, 77, 80, 84, 87],
    },
    {
        "id": "secunderabad",
        "name": "Secunderabad",
        "lat": 17.4399,
        "lng": 78.4983,
        "orders": 58,
        "vehicles": 4,
        "capacity": 18,
        "avg_delivery": 28,
        "history": [42, 44, 43, 46, 48, 47, 49, 51, 50, 53, 55, 56],
    },
    {
        "id": "banjara-hills",
        "name": "Banjara Hills",
        "lat": 17.4126,
        "lng": 78.4482,
        "orders": 39,
        "vehicles": 4,
        "capacity": 20,
        "avg_delivery": 26,
        "history": [31, 33, 32, 34, 36, 35, 36, 38, 37, 39, 40, 41],
    },
    {
        "id": "kukatpally",
        "name": "Kukatpally",
        "lat": 17.4849,
        "lng": 78.4138,
        "orders": 27,
        "vehicles": 3,
        "capacity": 18,
        "avg_delivery": 35,
        "history": [22, 24, 23, 25, 26, 24, 27, 28, 27, 29, 30, 31],
    },
    {
        "id": "lb-nagar",
        "name": "LB Nagar",
        "lat": 17.3457,
        "lng": 78.5522,
        "orders": 46,
        "vehicles": 4,
        "capacity": 24,
        "avg_delivery": 38,
        "history": [35, 36, 38, 37, 40, 42, 41, 43, 44, 46, 48, 49],
    },
]


@contextmanager
def connect():
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize_database():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with connect() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS zones (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                lat REAL NOT NULL,
                lng REAL NOT NULL,
                baseline_orders INTEGER NOT NULL,
                orders INTEGER NOT NULL,
                vehicles INTEGER NOT NULL,
                capacity INTEGER NOT NULL,
                avg_delivery REAL NOT NULL,
                history TEXT NOT NULL
            )
            """
        )
        connection.execute(
            "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
        )
        count = connection.execute("SELECT COUNT(*) FROM zones").fetchone()[0]
        version = connection.execute(
            "SELECT value FROM settings WHERE key = 'dataset_version'"
        ).fetchone()
        if count == 0 or not version or version["value"] != DATASET_VERSION:
            connection.execute("DELETE FROM zones")
            connection.executemany(
                """
                INSERT INTO zones
                (id, name, lat, lng, baseline_orders, orders, vehicles, capacity, avg_delivery, history)
                VALUES (:id, :name, :lat, :lng, :orders, :orders, :vehicles, :capacity, :avg_delivery, :history)
                """,
                [
                    {**zone, "history": ",".join(map(str, zone["history"]))}
                    for zone in SEED_ZONES
                ],
            )
            connection.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('fleet_limit', ?)",
                (str(sum(zone["vehicles"] for zone in SEED_ZONES)),),
            )
            connection.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('dataset_version', ?)",
                (DATASET_VERSION,),
            )


def read_zones():
    with connect() as connection:
        rows = connection.execute("SELECT * FROM zones ORDER BY name").fetchall()
    zones = []
    for row in rows:
        zone = dict(row)
        zone["history"] = [int(value) for value in zone["history"].split(",")]
        zones.append(zone)
    return zones


def fleet_limit():
    with connect() as connection:
        value = connection.execute(
            "SELECT value FROM settings WHERE key = 'fleet_limit'"
        ).fetchone()
    return int(value["value"]) if value else sum(zone["vehicles"] for zone in SEED_ZONES)


def forecast(zone):
    history = zone["history"]
    recent = sum(history[-4:]) / 4
    earlier = sum(history[-8:-4]) / 4
    # Blend recent demand with a short trend; cap the trend contribution to avoid outliers.
    trend = max(-0.15, min(0.25, (recent - earlier) / max(earlier, 1)))
    historical_projection = recent * (1 + trend)
    return max(0, round(historical_projection * 0.55 + zone["orders"] * 0.45))


def allocate(zones, available_vehicles):
    """Allocate a fixed fleet greedily by each zone's marginal capacity pressure."""
    allocation = {zone["id"]: 0 for zone in zones}
    remaining = max(0, int(available_vehicles))
    for _ in range(remaining):
        eligible = zones
        if not eligible:
            break
        chosen = max(
            eligible,
            key=lambda zone: (
                zone["orders"]
                / (zone["capacity"] * (allocation[zone["id"]] + 1)),
                zone["orders"],
            ),
        )
        allocation[chosen["id"]] += 1
    return allocation


def current_assignment(zones, available_vehicles):
    """Trim the configured zone assignments when the fleet limit is reduced."""
    assignment = {zone["id"]: 0 for zone in zones}
    for _ in range(max(0, int(available_vehicles))):
        eligible = [
            zone for zone in zones if assignment[zone["id"]] < zone["vehicles"]
        ]
        if not eligible:
            break
        chosen = max(
            eligible,
            key=lambda zone: (
                zone["baseline_orders"]
                / (zone["capacity"] * (assignment[zone["id"]] + 1)),
                zone["baseline_orders"],
            ),
        )
        assignment[chosen["id"]] += 1
    return assignment


def capacity_metrics(zones, assignment):
    total_orders = sum(zone["orders"] for zone in zones)
    total_capacity = sum(
        assignment.get(zone["id"], 0) * zone["capacity"] for zone in zones
    )
    served_orders = sum(
        min(zone["orders"], assignment.get(zone["id"], 0) * zone["capacity"])
        for zone in zones
    )
    utilization = round(100 * served_orders / total_capacity) if total_capacity else 0
    base_delay = (
        sum(zone["avg_delivery"] * zone["orders"] for zone in zones)
        / total_orders
        if total_orders
        else 0
    )
    uncovered_orders = max(0, total_orders - served_orders)
    estimated_delay = base_delay + 45 * uncovered_orders / max(total_orders, 1)
    overloaded = sum(
        zone["orders"] > assignment.get(zone["id"], 0) * zone["capacity"]
        for zone in zones
    )
    return {
        "total_orders": total_orders,
        "capacity": total_capacity,
        "served_orders": served_orders,
        "utilization": utilization,
        "estimated_delay": round(estimated_delay, 1),
        "overloaded_zones": overloaded,
    }


def build_recommendation(zones, available_vehicles):
    current = current_assignment(zones, available_vehicles)
    recommended = allocate(zones, available_vehicles)
    donors = []
    receivers = []
    for zone in zones:
        difference = recommended[zone["id"]] - current[zone["id"]]
        if difference < 0:
            donors.append({"zone": zone, "count": -difference})
        elif difference > 0:
            receivers.append({"zone": zone, "count": difference})

    movements = []
    donor_index = 0
    receiver_index = 0
    while donor_index < len(donors) and receiver_index < len(receivers):
        donor = donors[donor_index]
        receiver = receivers[receiver_index]
        count = min(donor["count"], receiver["count"])
        def pressure(zone):
            assigned = current[zone["id"]]
            if assigned == 0:
                return "has no vehicles assigned"
            ratio = round(
                100 * zone["orders"] / (assigned * zone["capacity"])
            )
            return f"is at {ratio}% of current carrying capacity"

        movements.append(
            {
                "from_zone": donor["zone"]["name"],
                "to_zone": receiver["zone"]["name"],
                "vehicles": count,
                "reason": (
                    f"{receiver['zone']['name']} {pressure(receiver['zone'])}, while "
                    f"{donor['zone']['name']} {pressure(donor['zone'])}."
                ),
            }
        )
        donor["count"] -= count
        receiver["count"] -= count
        if donor["count"] == 0:
            donor_index += 1
        if receiver["count"] == 0:
            receiver_index += 1

    for zone in zones:
        zone["forecast"] = forecast(zone)
        zone["recommended_vehicles"] = recommended[zone["id"]]
        zone["shortage"] = max(
            0, zone["orders"] - recommended[zone["id"]] * zone["capacity"]
        )
    alerts = []
    for zone in zones:
        ratio = zone["orders"] / max(zone["vehicles"] * zone["capacity"], 1)
        forecast_ratio = zone["forecast"] / max(zone["vehicles"] * zone["capacity"], 1)
        surge_ratio = zone["orders"] / max(zone["baseline_orders"], 1)
        if surge_ratio >= 1.5:
            alerts.append(
                {
                    "severity": "Critical" if zone["shortage"] > 0 else "Warning",
                    "title": f"Sudden demand surge in {zone['name']}",
                    "detail": (
                        f"Orders are {surge_ratio:.1f}× baseline"
                        + (
                            f" with {zone['shortage']} orders beyond recommended capacity."
                            if zone["shortage"] > 0
                            else "."
                        )
                    ),
                    "zone_id": zone["id"],
                }
            )
        elif zone["shortage"] > 0:
            alerts.append(
                {
                    "severity": "Critical",
                    "title": f"{zone['name']} is over capacity",
                    "detail": f"{zone['shortage']} orders exceed recommended vehicle capacity.",
                    "zone_id": zone["id"],
                }
            )
        elif ratio >= 0.8 or forecast_ratio >= 1:
            alerts.append(
                {
                    "severity": "Warning",
                    "title": f"Rising demand in {zone['name']}",
                    "detail": f"Next-hour forecast is {zone['forecast']} orders.",
                    "zone_id": zone["id"],
                }
            )
        elif ratio < 0.4 and recommended[zone["id"]] > 0:
            alerts.append(
                {
                    "severity": "Warning",
                    "title": f"Underutilized capacity in {zone['name']}",
                    "detail": (
                        f"{zone['orders']} orders are using "
                        f"{round(ratio * 100)}% of assigned vehicle capacity."
                    ),
                    "zone_id": zone["id"],
                }
            )
    if not movements:
        alerts.append(
            {
                "severity": "Normal",
                "title": "Fleet allocation is balanced",
                "detail": "No vehicle transfers are recommended at current demand.",
                "zone_id": None,
            }
        )
    return {
        "zones": zones,
        "current_allocation": current,
        "recommended_allocation": recommended,
        "movements": movements,
        "alerts": alerts,
        "metrics": capacity_metrics(zones, recommended),
        "available_vehicles": available_vehicles,
    }


def dashboard_data():
    zones = read_zones()
    recommendation = build_recommendation(zones, fleet_limit())
    total_forecast = sum(zone["forecast"] for zone in zones)
    current_allocation = recommendation["current_allocation"]
    current_metrics = capacity_metrics(zones, current_allocation)
    recommendation["metrics"]["forecast_orders"] = total_forecast
    recommendation["metrics"]["active_vehicles"] = sum(current_allocation.values())
    recommendation["metrics"]["current_utilization"] = current_metrics["utilization"]
    recommendation["metrics"]["current_estimated_delay"] = current_metrics["estimated_delay"]
    recommendation["timestamp"] = datetime.now(timezone.utc).isoformat()
    return recommendation


@app.get("/api/health")
def health():
    return jsonify({"status": "ok", "service": "FleetFlow AI"})


@app.get("/api/dashboard")
def get_dashboard():
    return jsonify(dashboard_data())


@app.post("/api/simulate")
def simulate():
    payload = request.get_json(silent=True) or {}
    selected = payload.get("zone_ids")
    if selected is not None and (
        not isinstance(selected, list) or not all(isinstance(item, str) for item in selected)
    ):
        return jsonify({"error": "zone_ids must be a list of zone IDs"}), 400
    with connect() as connection:
        zones = connection.execute("SELECT id FROM zones").fetchall()
        known_ids = {row["id"] for row in zones}
        selected_ids = set(selected) if selected is not None else known_ids
        if not selected_ids or not selected_ids.issubset(known_ids):
            return jsonify({"error": "Select at least one valid delivery zone"}), 400
        before = dashboard_data()
        placeholders = ",".join("?" for _ in selected_ids)
        connection.execute(
            f"UPDATE zones SET orders = baseline_orders * 3 WHERE id IN ({placeholders})",
            tuple(selected_ids),
        )
    after = dashboard_data()
    return jsonify(
        {
            "dashboard": after,
            "before": before["metrics"],
            "after": after["metrics"],
            "selected_zones": sorted(selected_ids),
            "improvement": {
                "utilization_points": after["metrics"]["utilization"]
                - before["metrics"]["utilization"],
                "estimated_delay_minutes": round(
                    before["metrics"]["estimated_delay"]
                    - after["metrics"]["estimated_delay"],
                    1,
                ),
                "overloaded_zones_change": before["metrics"]["overloaded_zones"]
                - after["metrics"]["overloaded_zones"],
            },
        }
    )


@app.post("/api/reset")
def reset():
    with connect() as connection:
        connection.execute("UPDATE zones SET orders = baseline_orders")
        connection.execute(
            "UPDATE settings SET value = ? WHERE key = 'fleet_limit'",
            (str(sum(zone["vehicles"] for zone in SEED_ZONES)),),
        )
    return jsonify(dashboard_data())


@app.put("/api/fleet")
def set_fleet():
    payload = request.get_json(silent=True) or {}
    vehicles = payload.get("vehicles")
    if not isinstance(vehicles, int) or isinstance(vehicles, bool) or vehicles < 0:
        return jsonify({"error": "vehicles must be a non-negative integer"}), 400
    max_fleet = sum(zone["vehicles"] for zone in read_zones())
    if vehicles > max_fleet:
        return jsonify({"error": f"vehicles cannot exceed the fleet size of {max_fleet}"}), 400
    with connect() as connection:
        connection.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('fleet_limit', ?)",
            (str(vehicles),),
        )
    return jsonify(dashboard_data())


initialize_database()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
