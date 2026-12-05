# CC Finder France

CC Finder France determines the recommended RGF93 / Lambert CC9 zone from a point's latitude. It supports French address search, decimal or DMS coordinates, current-device location, and map selection. It is a static, framework-free website; Leaflet and OpenStreetMap provide the map, and the IGN Géoplateforme national geocoder provides address lookup.

## Project structure

```text
.
├── index.html
├── css/
│   └── main.css
├── js/
│   ├── crs.js
│   └── main.js
├── tests/
│   └── crs.test.js
├── package.json
└── README.md
```

## Run locally

Serve this directory over HTTP so browser modules and geocoding requests work. For example, with Python installed:

```powershell
python -m http.server 8000
```

Then open `http://localhost:8000`. The app uses public external services and needs an internet connection to load the map and search addresses. Device location requires a secure context (HTTPS, or localhost) and browser permission. It requests a fresh GPS fix and ignores locations with accuracy worse than 5 km, waiting up to 45 seconds for a better reading. Some in-app browsers block GPS; open the site in the phone's full browser (for Messenger, use the ⋯ menu and select “Open in browser”) if location times out.

## Tests

Node.js 18 or later is recommended. Run:

```powershell
npm test
```

## Method and limitations

For latitudes from 41.5° to 50.5° N, the tool recommends the nearest integer latitude as the CC zone, with EPSG code `3900 + zone` (3942–3950). North of 50.5° N, up to the metropolitan France bound of 51.5° N, it recommends CC50 as the northernmost defined zone and flags the point as outside nominal CC9 coverage. Points outside the supported metropolitan France coordinate bounds do not receive a recommendation.

The displayed linear distortion is the requested simplified educational estimate `3.1 × (latitude − parallel of origin)²` cm/km. It is not a substitute for projection scale-factor calculations. The standard parallels are 0.75° either side of the origin; true Lambert scale distortion is zero there, a behavior this simplified estimate does not model. Use official IGN algorithms for contractual, cadastral, or high-precision work.

Address search uses the public IGN Géoplateforme geocoding endpoint (`data.geopf.fr`). Map tiles are © OpenStreetMap contributors.
