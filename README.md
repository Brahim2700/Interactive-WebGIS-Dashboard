# CC Finder France

CC Finder France is temporarily suspended while its CC zone determination method is reviewed against authoritative sources. The public page does not load the app scripts or provide location search, current-location lookup, coordinate entry, map selection, CC recommendations, or exports.

The previous latitude-based recommendation is not reliable for determining official cadastral CC assignments. Do not use prior app results for professional work. The app should only be re-enabled after its method has been established and validated.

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

## Method status

The CC-zone determination method is under review. The previous latitude heuristic and simplified distortion estimate must not be treated as official cadastral assignment or professional guidance. The interactive page remains disabled until an authoritative method and its limitations are documented and validated.
