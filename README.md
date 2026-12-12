# CC Finder France

CC Finder France uses PROJ through `pyproj` to evaluate EPSG:3942–EPSG:3950 (Lambert CC42–CC50). The engine reads CRS definitions and official areas of use from PROJ's EPSG database, evaluates local meridional and parallel scale factors, applies optional directional elevation reduction, and transforms coordinates to the selected CRS. CRS area validity and distortion optimization are evaluated separately.

The browser UI keeps the existing address, coordinate, GPS, map, comparison, and export interactions. It sends a WGS 84 point to the same-origin API. The service uses PROJ's best available non-ballpark coordinate operation; published transformation accuracy is included in the result, and an unavailable operation or required grid produces an explicit error. An unknown accuracy is reported as unknown, not treated as zero.

## Run locally

Python 3.10 or later and Node.js 18 or later are recommended.

```powershell
python -m pip install -r requirements.txt
python -m uvicorn backend.app:app --reload
```

Open `http://127.0.0.1:8000`. The FastAPI service serves the app and `/api/optimize` from one origin. For deployment behind a web server, proxy `/api/optimize` to the FastAPI service and serve the app assets from the same origin.

The map, address search, and browser modules use public external services. Device location requires HTTPS or localhost and browser permission.

## API

`POST /api/optimize` accepts one or more points. Source CRS values are `EPSG:4171`, `EPSG:4326`, or `EPSG:2154`. Geographic sources require `latitude` and `longitude`; EPSG:2154 requires projected `x` and `y`. Optional fields include ellipsoidal height, elevation correction, a maximum distortion threshold, a tie tolerance, and a multi-point criterion (`MINIMAX`, `RMS`, or `MEAN_ABSOLUTE`).

Example:

```json
{
  "source_crs": "EPSG:4171",
  "points": [
    { "latitude": 45.764, "longitude": 4.8357 },
    { "latitude": 45.8, "longitude": 4.9 }
  ],
  "optimization_method": "RMS",
  "elevation_correction": false,
  "tie_tolerance_ppm": 0.01
}
```

Elevation correction requires ellipsoidal height. Because EPSG:4326 is a 2D CRS and does not specify a height datum, elevation correction with EPSG:4326 input is rejected rather than assuming a WGS 84 height is directly an RGF93 ellipsoidal height. Explicitly identified orthometric heights are rejected; convert them using a validated geoid model first. For large projects, submit representative points sampled across the full project extent; a candidate is excluded unless every supplied point is inside its official EPSG area of use.

## Tests

```powershell
npm test
python -m unittest backend.test_engine
```

The Python tests exercise the supported EPSG definitions, coordinate output, single-point and multi-point selection, elevation correction, and invalid input handling.
