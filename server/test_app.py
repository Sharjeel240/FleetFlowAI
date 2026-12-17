import tempfile
import unittest
from pathlib import Path

import app as fleetflow


class FleetFlowApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        fleetflow.DATABASE = Path(self.temp_dir.name) / "test.db"
        fleetflow.initialize_database()
        self.client = fleetflow.app.test_client()

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_normal_demand_returns_forecasts_and_bounded_allocation(self):
        response = self.client.get("/api/dashboard")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(len(data["zones"]), 6)
        self.assertTrue(all(zone["forecast"] > 0 for zone in data["zones"]))
        self.assertEqual(
            sum(data["recommended_allocation"].values()), data["available_vehicles"]
        )
        self.assertTrue(all(count >= 0 for count in data["recommended_allocation"].values()))

    def test_surge_updates_selected_zone_and_reset_restores_baseline(self):
        baseline = self.client.get("/api/dashboard").get_json()
        result = self.client.post(
            "/api/simulate", json={"zone_ids": ["hitech-city"]}
        ).get_json()
        hitech_city = next(
            zone for zone in result["dashboard"]["zones"] if zone["id"] == "hitech-city"
        )
        gachibowli = next(
            zone for zone in result["dashboard"]["zones"] if zone["id"] == "gachibowli"
        )
        self.assertEqual(hitech_city["orders"], 273)
        self.assertEqual(gachibowli["orders"], 74)
        self.assertEqual(
            result["dashboard"]["current_allocation"], baseline["current_allocation"]
        )
        self.assertGreater(
            hitech_city["forecast"],
            next(
                zone["forecast"]
                for zone in baseline["zones"]
                if zone["id"] == "hitech-city"
            ),
        )
        self.assertGreaterEqual(result["dashboard"]["metrics"]["overloaded_zones"], 1)
        self.assertGreater(
            result["after"]["estimated_delay"], result["before"]["estimated_delay"]
        )
        self.assertTrue(
            any("Sudden demand surge" in alert["title"] for alert in result["dashboard"]["alerts"])
        )
        reset = self.client.post("/api/reset").get_json()
        self.assertEqual(reset["metrics"]["total_orders"], 335)

    def test_limited_fleet_and_excessive_demand_never_overallocate(self):
        self.client.put("/api/fleet", json={"vehicles": 4})
        self.client.post("/api/simulate", json={"zone_ids": ["hitech-city"]})
        data = self.client.get("/api/dashboard").get_json()
        self.assertEqual(sum(data["recommended_allocation"].values()), 4)
        self.assertTrue(all(value >= 0 for value in data["recommended_allocation"].values()))
        self.assertLessEqual(sum(data["recommended_allocation"].values()), 4)

    def test_legacy_sample_database_migrates_to_hyderabad_zones(self):
        with fleetflow.connect() as connection:
            connection.execute(
                "UPDATE settings SET value = 'bengaluru-v1' WHERE key = 'dataset_version'"
            )
            connection.execute(
                "UPDATE zones SET name = 'Koramangala' WHERE id = 'gachibowli'"
            )
        fleetflow.initialize_database()
        zones = fleetflow.read_zones()
        self.assertIn("Gachibowli", [zone["name"] for zone in zones])
        self.assertNotIn("Koramangala", [zone["name"] for zone in zones])

    def test_recommendation_moves_vehicle_from_underused_zone(self):
        recommendation = fleetflow.build_recommendation(
            [
                {"id": "surge", "name": "Surge", "orders": 180, "baseline_orders": 180, "vehicles": 2, "capacity": 20, "history": [10] * 12, "avg_delivery": 30},
                {"id": "quiet", "name": "Quiet", "orders": 10, "baseline_orders": 10, "vehicles": 3, "capacity": 20, "history": [10] * 12, "avg_delivery": 30},
            ],
            5,
        )
        self.assertEqual(recommendation["recommended_allocation"], {"surge": 5, "quiet": 0})
        self.assertEqual(sum(item["vehicles"] for item in recommendation["movements"]), 3)
        self.assertEqual(recommendation["movements"][0]["from_zone"], "Quiet")

    def test_invalid_fleet_and_unknown_zone_are_rejected(self):
        self.assertEqual(
            self.client.put("/api/fleet", json={"vehicles": 99}).status_code, 400
        )
        self.assertEqual(
            self.client.post("/api/simulate", json={"zone_ids": ["unknown"]}).status_code,
            400,
        )


if __name__ == "__main__":
    unittest.main()
