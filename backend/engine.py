from __future__ import annotations

from dataclasses import dataclass
from math import isfinite, radians, sin, sqrt
from typing import Any

import pyproj
from pyproj import CRS, Proj, Transformer
from pyproj.exceptions import ProjError
from pyproj.transformer import TransformerGroup


CC_EPSG_CODES = tuple(range(3942, 3951))
SUPPORTED_SOURCE_CRS = {"EPSG:4171", "EPSG:4326", "EPSG:2154"}
ELLIPSOIDAL_CRS = CRS.from_epsg(4171)
_TRANSFORMERS: dict[tuple[str, str], Transformer] = {}
_PROJECTIONS: dict[int, tuple[CRS, Proj]] = {}


@dataclass(frozen=True)
class PointInput:
    latitude: float | None = None
    longitude: float | None = None
    x: float | None = None
    y: float | None = None
    ellipsoidal_height: float | None = None
    height_reference: str | None = None


def _transformer(source: CRS, target: CRS) -> Transformer:
    key = (source.srs, target.srs)
    if key not in _TRANSFORMERS:
        group = TransformerGroup(source, target, always_xy=True, allow_ballpark=False)
        if not group.best_available:
            detail = _missing_grid_detail(group)
            raise ValueError(f"PROJ's best coordinate operation is unavailable from {source.to_string()} to {target.to_string()}.{detail}")
        if not group.transformers:
            detail = _missing_grid_detail(group)
            raise ValueError(f"No non-ballpark coordinate operation is available from {source.to_string()} to {target.to_string()}.{detail}")
        _TRANSFORMERS[key] = group.transformers[0]
    return _TRANSFORMERS[key]


def _missing_grid_detail(group: TransformerGroup) -> str:
    missing = sorted({
        grid.short_name
        for operation in group.unavailable_operations
        for grid in operation.grids
        if not grid.available
    })
    return f" Missing transformation grids: {', '.join(missing)}." if missing else ""


def _projection(epsg: int) -> tuple[CRS, Proj]:
    if epsg not in _PROJECTIONS:
        crs = CRS.from_epsg(epsg)
        if crs.axis_info[0].unit_name.lower() != "metre":
            raise ValueError(f"EPSG:{epsg} does not use metre coordinates.")
        _PROJECTIONS[epsg] = (crs, Proj(crs))
    return _PROJECTIONS[epsg]


def _validate_point(point: PointInput, source_crs: CRS) -> tuple[float, float, float | None]:
    height = point.ellipsoidal_height
    if point.height_reference == "orthometric":
        raise ValueError("Orthometric height requires a geoid model or validated vertical transformation before calculation.")
    if point.height_reference not in {None, "ellipsoidal"}:
        raise ValueError("Height reference must be ellipsoidal or orthometric.")
    if height is not None and not isfinite(height):
        raise ValueError("Ellipsoidal height must be a finite number in metres.")

    if source_crs.to_epsg() == 2154:
        if point.x is None or point.y is None or point.latitude is not None or point.longitude is not None:
            raise ValueError("EPSG:2154 input requires projected x and y values, not latitude and longitude.")
        if not isfinite(point.x) or not isfinite(point.y):
            raise ValueError("Projected coordinates must be finite numbers.")
        return point.x, point.y, height

    if point.latitude is None or point.longitude is None or point.x is not None or point.y is not None:
        raise ValueError(f"{source_crs.to_string()} input requires latitude and longitude values.")
    if not isfinite(point.latitude) or not -90 <= point.latitude <= 90:
        raise ValueError("Latitude must be a finite value between -90 and 90 degrees.")
    if not isfinite(point.longitude) or not -180 <= point.longitude <= 180:
        raise ValueError("Longitude must be a finite value between -180 and 180 degrees.")
    return point.longitude, point.latitude, height


def _inside_area(lon: float, lat: float, area: Any) -> bool:
    return area is not None and area.west <= lon <= area.east and area.south <= lat <= area.north


def _local_radii(latitude: float) -> tuple[float, float]:
    ellipsoid = ELLIPSOIDAL_CRS.ellipsoid
    a = ellipsoid.semi_major_metre
    inverse_flattening = ellipsoid.inverse_flattening
    flattening = 1 / inverse_flattening
    eccentricity_squared = flattening * (2 - flattening)
    sin_latitude = sin(radians(latitude))
    denominator = 1 - eccentricity_squared * sin_latitude * sin_latitude
    meridional = a * (1 - eccentricity_squared) / denominator ** 1.5
    prime_vertical = a / sqrt(denominator)
    return meridional, prime_vertical


def _point_metrics(
    projection: Proj,
    lon: float,
    lat: float,
    height: float | None,
    apply_elevation: bool,
) -> dict[str, Any]:
    local = projection.get_factors(lon, lat, radians=False, errcheck=True)
    meridional_scale = float(local.meridional_scale)
    parallel_scale = float(local.parallel_scale)
    if not all(isfinite(value) for value in (meridional_scale, parallel_scale)):
        raise ValueError("PROJ returned a non-finite local projection scale.")

    directional = []
    radii = _local_radii(lat)
    for direction, projection_scale, radius in (
        ("meridional", meridional_scale, radii[0]),
        ("parallel", parallel_scale, radii[1]),
    ):
        if apply_elevation and height is not None and radius + height <= 0:
            raise ValueError("Ellipsoidal height places the point at or below the local radius of curvature.")
        elevation_factor = radius / (radius + height) if apply_elevation and height is not None else 1.0
        combined_scale = projection_scale * elevation_factor
        directional.append({
            "direction": direction,
            "projection_scale": projection_scale,
            "elevation_factor": elevation_factor,
            "combined_scale": combined_scale,
            "distortion_ppm": (combined_scale - 1) * 1_000_000,
        })

    worst_direction = max(directional, key=lambda item: abs(item["distortion_ppm"]))
    projection_distortions = [(scale - 1) * 1_000_000 for scale in (meridional_scale, parallel_scale)]
    return {
        "meridional_scale": meridional_scale,
        "parallel_scale": parallel_scale,
        "projection_scale": worst_direction["projection_scale"],
        "projection_max_distortion_ppm": max(map(abs, projection_distortions)),
        "projection_signed_distortion_ppm": max(projection_distortions, key=abs),
        "elevation_factor": worst_direction["elevation_factor"],
        "combined_scale": worst_direction["combined_scale"],
        "distortion_ppm": worst_direction["distortion_ppm"],
        "absolute_distortion_ppm": abs(worst_direction["distortion_ppm"]),
        "distortion_mm_per_km": worst_direction["distortion_ppm"],
        "absolute_distortion_mm_per_km": abs(worst_direction["distortion_ppm"]),
        "distortion_cm_per_km": worst_direction["distortion_ppm"] / 10,
        "absolute_distortion_cm_per_km": abs(worst_direction["distortion_ppm"]) / 10,
        "distortion_percent": worst_direction["distortion_ppm"] / 10_000,
        "absolute_distortion_percent": abs(worst_direction["distortion_ppm"]) / 10_000,
        "directional_factors": directional,
    }


def _score(distortions: list[float], criterion: str) -> float:
    absolute = [abs(value) for value in distortions]
    if criterion == "MINIMAX":
        return max(absolute)
    if criterion == "RMS":
        return sqrt(sum(value * value for value in distortions) / len(distortions))
    return sum(absolute) / len(absolute)


def optimize_projection(
    *,
    source_crs_code: str,
    points: list[PointInput],
    optimization_method: str = "MINIMAX",
    elevation_correction: bool = False,
    maximum_distortion_ppm: float | None = None,
    tie_tolerance_ppm: float = 0.01,
) -> dict[str, Any]:
    source_code = source_crs_code.upper()
    if source_code not in SUPPORTED_SOURCE_CRS:
        raise ValueError(f"Unsupported input CRS {source_crs_code!r}. Supported CRSs: {', '.join(sorted(SUPPORTED_SOURCE_CRS))}.")
    if not points:
        raise ValueError("At least one survey point is required.")
    if optimization_method not in {"MINIMAX", "RMS", "MEAN_ABSOLUTE"}:
        raise ValueError("Optimization method must be MINIMAX, RMS, or MEAN_ABSOLUTE.")
    if not isfinite(tie_tolerance_ppm) or tie_tolerance_ppm < 0:
        raise ValueError("Tie tolerance must be a finite non-negative value in ppm.")
    if maximum_distortion_ppm is not None and (not isfinite(maximum_distortion_ppm) or maximum_distortion_ppm < 0):
        raise ValueError("Maximum acceptable distortion must be a finite non-negative value in ppm.")

    source_crs = CRS.from_user_input(source_code)
    source_points = [_validate_point(point, source_crs) for point in points]
    if elevation_correction and any(point[2] is None for point in source_points):
        raise ValueError("Ellipsoidal height is required for elevation correction. Orthometric heights require a geoid-based conversion first.")
    if elevation_correction and source_crs.to_epsg() == 4326:
        raise ValueError("EPSG:4326 is a 2D CRS and does not define the ellipsoidal-height datum. Use a validated RGF93 ellipsoidal height or an explicit 3D datum transformation.")

    to_geographic = _transformer(source_crs, ELLIPSOIDAL_CRS)
    geographic_points = []
    for x, y, height in source_points:
        lon, lat = to_geographic.transform(x, y, errcheck=True)
        if not isfinite(lon) or not isfinite(lat) or not -180 <= lon <= 180 or not -90 <= lat <= 90:
            raise ValueError("The input coordinate could not be transformed to a valid RGF93 geographic position.")
        geographic_points.append((lon, lat, height))

    candidate_results = []
    for epsg in CC_EPSG_CODES:
        target_crs, projection = _projection(epsg)
        area = target_crs.area_of_use
        operation_parameters = target_crs.coordinate_operation.params
        latitude_of_origin = next(
            (parameter.value for parameter in operation_parameters if parameter.name == "Latitude of false origin"),
            None,
        )
        point_area_validity = [_inside_area(lon, lat, area) for lon, lat, _ in geographic_points]
        valid_area = all(point_area_validity)
        candidate = {
            "name": f"CC{epsg - 3900}",
            "epsg": f"EPSG:{epsg}",
            "crs_name": target_crs.name,
            "parallel_origin": latitude_of_origin,
            "valid_area": valid_area,
            "area_of_use": {
                "west_longitude": area.west,
                "south_latitude": area.south,
                "east_longitude": area.east,
                "north_latitude": area.north,
                "name": area.name,
            } if area else None,
            "point_area_validity": point_area_validity,
            "point_results": [],
            "optimization_score_ppm": None,
            "difference_from_best_ppm": None,
        }

        if valid_area:
            transformer = _transformer(source_crs, target_crs)
            for (x, y, height), (lon, lat, _) in zip(source_points, geographic_points):
                easting, northing = transformer.transform(x, y, errcheck=True)
                if not isfinite(easting) or not isfinite(northing):
                    raise ValueError(f"PROJ returned invalid projected coordinates for EPSG:{epsg}.")
                metrics = _point_metrics(projection, lon, lat, height, elevation_correction)
                candidate["point_results"].append({
                    **metrics,
                    "easting": easting,
                    "northing": northing,
                    "latitude": lat,
                    "longitude": lon,
                })
            candidate["optimization_score_ppm"] = _score(
                [result["distortion_ppm"] for result in candidate["point_results"]],
                optimization_method,
            )
            operation = transformer
        else:
            operation = None

        candidate["transformation"] = {
            "operation": operation.description if operation else None,
            "accuracy_m": operation.accuracy if operation and operation.accuracy is not None and operation.accuracy >= 0 else None,
        }
        if len(candidate["point_results"]) == 1:
            candidate.update(candidate["point_results"][0])
        candidate_results.append(candidate)

    valid_candidates = [candidate for candidate in candidate_results if candidate["valid_area"]]
    if not valid_candidates:
        raise ValueError("No Lambert CC projection has an official EPSG area of use covering every supplied project point.")

    best_score = min(candidate["optimization_score_ppm"] for candidate in valid_candidates)
    for candidate in valid_candidates:
        candidate["difference_from_best_ppm"] = candidate["optimization_score_ppm"] - best_score

    tied = [
        candidate for candidate in valid_candidates
        if candidate["optimization_score_ppm"] <= best_score + tie_tolerance_ppm
    ]
    selected = min(tied, key=lambda candidate: int(candidate["epsg"].split(":")[1]))
    selected_point_results = selected["point_results"]
    first = selected_point_results[0]
    accuracy = selected["transformation"]["accuracy_m"]
    accuracy_note = (
        f"PROJ transformation accuracy: {accuracy:g} m."
        if accuracy is not None
        else "PROJ does not publish an accuracy value for the selected coordinate operation."
    )
    tie_note = (
        f" {len(tied)} candidates were within {tie_tolerance_ppm:g} ppm; the lowest EPSG code was chosen deterministically."
        if len(tied) > 1 else ""
    )
    other_candidates = sorted(
        (candidate for candidate in valid_candidates if candidate["epsg"] != selected["epsg"]),
        key=lambda candidate: (candidate["optimization_score_ppm"], int(candidate["epsg"].split(":")[1])),
    )
    overlap_note = ""
    if other_candidates:
        runner_up = other_candidates[0]
        overlap_note = (
            f" Overlapping valid candidate {runner_up['name']} ({runner_up['epsg']}) has "
            f"{runner_up['optimization_score_ppm']:.4f} ppm (+{runner_up['difference_from_best_ppm']:.4f} ppm higher)."
        )
    criterion_label = (
        "single-point" if len(points) == 1 else optimization_method
    )
    explanation = (
        f"Selected {selected['name']} because it has the lowest {criterion_label} absolute "
        f"{'combined' if elevation_correction else 'projection'} distortion across {len(points)} point(s) "
        f"({selected['optimization_score_ppm']:.6f} ppm). Its position(s) are within the official EPSG area of use."
        f"{overlap_note} {accuracy_note}{tie_note}"
    )
    if maximum_distortion_ppm is not None:
        threshold_result = "within" if selected["optimization_score_ppm"] <= maximum_distortion_ppm else "exceeds"
        explanation += f" The selected score {threshold_result} the configured {maximum_distortion_ppm:g} ppm limit."

    input_points = [
        {
            "latitude": lat,
            "longitude": lon,
            "ellipsoidal_height": height,
        }
        for lon, lat, height in geographic_points
    ]
    input_result = {"source_crs": source_code, "points": input_points}
    if len(input_points) == 1:
        input_result.update(input_points[0])

    return {
        "engine": {
            "name": "PROJ",
            "proj_version": pyproj.proj_version_str,
            "pyproj_version": pyproj.__version__,
        },
        "input": input_result,
        "candidates": candidate_results,
        "selection": {
            "optimal_projection": selected["name"],
            "epsg": selected["epsg"],
            "optimization_method": "SINGLE_POINT_MIN_ABS_COMBINED" if len(points) == 1 and elevation_correction else (
                "SINGLE_POINT_MIN_ABS_PROJECTION" if len(points) == 1 else optimization_method
            ),
            "optimization_score_ppm": selected["optimization_score_ppm"],
            "maximum_distortion_passes": (
                None if maximum_distortion_ppm is None
                else selected["optimization_score_ppm"] <= maximum_distortion_ppm
            ),
            "selection_reason": explanation,
        },
        "coordinates": {
            "easting": first["easting"],
            "northing": first["northing"],
            "target_crs": selected["epsg"],
            "points": [
                {
                    "easting": result["easting"],
                    "northing": result["northing"],
                    "target_crs": selected["epsg"],
                }
                for result in selected_point_results
            ],
            "transformation": selected["transformation"],
        },
    }
