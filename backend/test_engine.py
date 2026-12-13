import unittest

from .engine import PointInput, optimize_projection


class ProjectionEngineTests(unittest.TestCase):
    def optimize(self, latitude: float, longitude: float, **options):
        return optimize_projection(
            source_crs_code="EPSG:4171",
            points=[PointInput(latitude=latitude, longitude=longitude)],
            **options,
        )

    def test_each_supported_cc_crs_is_loaded_from_epsg_database(self):
        for zone in range(42, 51):
            with self.subTest(zone=zone):
                result = self.optimize(float(zone), 3.0)
                self.assertEqual(
                    [candidate["epsg"] for candidate in result["candidates"]],
                    [f"EPSG:{code}" for code in range(3942, 3951)],
                )
                candidate = next(item for item in result["candidates"] if item["epsg"] == f"EPSG:{zone + 3900}")
                self.assertTrue(candidate["valid_area"])
                self.assertTrue(candidate["point_results"][0]["projection_scale"] > 0)

    def test_specified_cities_select_minimum_distortion_cc_zone(self):
        expected = (
            ("Lyon", 45.7640, 4.8357, "CC45", "EPSG:3945"),
            ("Macon", 46.3060, 4.8280, "CC47", "EPSG:3947"),
            ("Paris", 48.8566, 2.3522, "CC48", "EPSG:3948"),
            ("Marseille", 43.2965, 5.3698, "CC44", "EPSG:3944"),
            ("Bordeaux", 44.8378, -0.5792, "CC44", "EPSG:3944"),
        )
        for city, latitude, longitude, expected_name, expected_epsg in expected:
            with self.subTest(city=city):
                result = self.optimize(latitude, longitude)
                self.assertEqual(result["selection"]["optimal_projection"], expected_name)
                self.assertEqual(result["selection"]["epsg"], expected_epsg)
                self.assertTrue(any(candidate["valid_area"] for candidate in result["candidates"]))

    def test_macon_overlapping_zone_cc47_beats_cc46_by_scale_distortion(self):
        result = self.optimize(46.3060, 4.8280)
        by_name = {candidate["name"]: candidate for candidate in result["candidates"]}
        self.assertTrue(by_name["CC46"]["valid_area"])
        self.assertTrue(by_name["CC47"]["valid_area"])
        self.assertLess(
            by_name["CC47"]["absolute_distortion_ppm"],
            by_name["CC46"]["absolute_distortion_ppm"],
        )
        self.assertIn("CC46", result["selection"]["selection_reason"])

    def test_multipoint_mean_absolute_and_minimax_are_supported(self):
        points = [
            PointInput(latitude=46.1, longitude=4.8),
            PointInput(latitude=46.3060, longitude=4.8280),
            PointInput(latitude=46.8, longitude=4.9),
        ]
        for method in ("MINIMAX", "RMS", "MEAN_ABSOLUTE"):
            with self.subTest(method=method):
                result = optimize_projection(
                    source_crs_code="EPSG:4171",
                    points=points,
                    optimization_method=method,
                )
                self.assertEqual(result["selection"]["optimization_method"], method)
                self.assertIn(result["selection"]["optimal_projection"], {"CC46", "CC47"})

    def test_epsg_area_boundaries_keep_both_adjacent_candidates(self):
        result = self.optimize(46.0, 4.8)
        valid = {candidate["name"] for candidate in result["candidates"] if candidate["valid_area"]}
        self.assertIn("CC45", valid)
        self.assertIn("CC46", valid)

    def test_ties_use_lowest_epsg_and_distortion_threshold_is_reported(self):
        result = optimize_projection(
            source_crs_code="EPSG:4171",
            points=[PointInput(latitude=46.0, longitude=4.8)],
            tie_tolerance_ppm=1_000_000,
            maximum_distortion_ppm=0,
        )
        self.assertEqual(result["selection"]["epsg"], "EPSG:3945")
        self.assertFalse(result["selection"]["maximum_distortion_passes"])

    def test_selected_coordinate_transform_returns_finite_metres(self):
        result = self.optimize(45.764, 4.8357)
        self.assertTrue(result["coordinates"]["easting"] > 0)
        self.assertTrue(result["coordinates"]["northing"] > 0)
        self.assertTrue(result["coordinates"]["target_crs"].startswith("EPSG:394"))
        self.assertTrue(result["selection"]["selection_reason"])

    def test_elevation_correction_requires_ellipsoidal_height(self):
        with self.assertRaisesRegex(ValueError, "Ellipsoidal height is required"):
            self.optimize(45.764, 4.8357, elevation_correction=True)

    def test_elevation_correction_changes_combined_scale(self):
        result = optimize_projection(
            source_crs_code="EPSG:4171",
            points=[PointInput(latitude=45.764, longitude=4.8357, ellipsoidal_height=1000)],
            elevation_correction=True,
        )
        selected = next(candidate for candidate in result["candidates"] if candidate["epsg"] == result["selection"]["epsg"])
        metrics = selected["point_results"][0]
        self.assertLess(metrics["elevation_factor"], 1)
        direction = max(metrics["directional_factors"], key=lambda item: abs(item["distortion_ppm"]))
        self.assertAlmostEqual(metrics["elevation_factor"], direction["elevation_factor"])
        self.assertAlmostEqual(metrics["combined_scale"], direction["combined_scale"])

    def test_wgs84_datum_accuracy_is_reported_from_proj(self):
        result = optimize_projection(
            source_crs_code="EPSG:4326",
            points=[PointInput(latitude=45.764, longitude=4.8357)],
        )
        selected = next(candidate for candidate in result["candidates"] if candidate["epsg"] == result["selection"]["epsg"])
        self.assertIn("operation", selected["transformation"])
        self.assertTrue(result["engine"]["proj_version"])

    def test_lambert93_projected_source_coordinates_are_supported(self):
        result = optimize_projection(
            source_crs_code="EPSG:2154",
            points=[PointInput(x=652469.022, y=6862035.259)],
        )
        self.assertTrue(result["coordinates"]["target_crs"].startswith("EPSG:394"))
        self.assertTrue(any(candidate["valid_area"] for candidate in result["candidates"]))

    def test_wgs84_elevation_correction_requires_height_datum_validation(self):
        with self.assertRaisesRegex(ValueError, "2D CRS"):
            optimize_projection(
                source_crs_code="EPSG:4326",
                points=[PointInput(latitude=45.764, longitude=4.8357, ellipsoidal_height=100)],
                elevation_correction=True,
            )

    def test_orthometric_height_is_rejected_without_geoid_conversion(self):
        with self.assertRaisesRegex(ValueError, "Orthometric height requires a geoid model"):
            optimize_projection(
                source_crs_code="EPSG:4171",
                points=[PointInput(latitude=45.764, longitude=4.8357, ellipsoidal_height=100, height_reference="orthometric")],
            )

    def test_multipoint_rms_optimizes_all_points(self):
        result = optimize_projection(
            source_crs_code="EPSG:4171",
            points=[
                PointInput(latitude=44.8378, longitude=-0.5792),
                PointInput(latitude=45.764, longitude=4.8357),
            ],
            optimization_method="RMS",
        )
        chosen = next(candidate for candidate in result["candidates"] if candidate["epsg"] == result["selection"]["epsg"])
        self.assertEqual(len(chosen["point_results"]), 2)
        self.assertEqual(result["selection"]["optimization_method"], "RMS")

    def test_invalid_geographic_input_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Latitude must be"):
            self.optimize(91, 4)


if __name__ == "__main__":
    unittest.main()
