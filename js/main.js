import {
    dmsToDecimal,
    formatResult,
    isInMetropolitanFranceBounds
} from "./crs.js";

const elements = {
    tabs: [...document.querySelectorAll(".tab")],
    tabPanels: [...document.querySelectorAll(".tab-panel")],
    addressForm: document.getElementById("address-form"),
    addressInput: document.getElementById("address-input"),
    addressSuggestions: document.getElementById("address-suggestions"),
    locateButtons: [...document.querySelectorAll("[data-locate]")],
    locationStatuses: [...document.querySelectorAll(".location-status")],
    coordinatesForm: document.getElementById("coordinates-form"),
    latitudeInput: document.getElementById("latitude-input"),
    longitudeInput: document.getElementById("longitude-input"),
    emptyResult: document.getElementById("empty-result"),
    resultContent: document.getElementById("result-content"),
    recommendedCc: document.getElementById("recommended-cc"),
    epsgCode: document.getElementById("epsg-code"),
    crsName: document.getElementById("crs-name"),
    latitude: document.getElementById("result-latitude"),
    longitude: document.getElementById("result-longitude"),
    parallelOrigin: document.getElementById("parallel-origin"),
    zoneLimits: document.getElementById("zone-limits"),
    distortionValue: document.getElementById("distortion-value"),
    distortionInterpretation: document.getElementById("distortion-interpretation"),
    explanation: document.getElementById("recommendation-explanation"),
    boundaryNotice: document.getElementById("boundary-notice"),
    comparePanel: document.getElementById("compare-panel"),
    compareButton: document.getElementById("compare-button"),
    copyButton: document.getElementById("copy-button"),
    exportJson: document.getElementById("export-json"),
    exportCsv: document.getElementById("export-csv"),
    toggleCcGuides: document.getElementById("toggle-cc-guides"),
    mapMessage: document.getElementById("map-message"),
    toast: document.getElementById("toast")
};

const OUTSIDE_FRANCE_MESSAGE = "The CC42–CC50 Lambert systems cover metropolitan France only. Use the appropriate projected CRS for overseas territories.";
const MAX_LOCATION_ACCURACY_METERS = 5000;
const PROJECTION_API_URL = document.querySelector('meta[name="cc-finder-api-url"]')?.content || "/api/optimize";
const CC_GUIDE_WEST = -5.5;
const CC_GUIDE_EAST = 10.0;
const CC_GUIDE_LABEL_LON = 9.15;
const CC_GUIDE_PARALLELS = [41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51];
let currentResult = null;
let requestId = 0;
let toastTimer;
let locationWatchId = null;
let locationWatchTimer = null;
let map;
let marker;
let ccGuideLayer = null;
let activeZoneLayer = null;
let ccGuidesVisible = true;

function showMapMessage(message) {
    elements.mapMessage.textContent = message;
    elements.mapMessage.hidden = false;
}

function setLocationStatus(message, state = "") {
    for (const status of elements.locationStatuses) {
        status.textContent = message;
        if (state) status.dataset.state = state;
        else delete status.dataset.state;
    }
}

function stopLocationWatch() {
    if (locationWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(locationWatchId);
    }
    locationWatchId = null;
    window.clearTimeout(locationWatchTimer);
    locationWatchTimer = null;
}

function resetLocateButtons() {
    for (const button of elements.locateButtons) {
        button.disabled = false;
        button.querySelector("span").textContent = "Use my current location";
    }
}

function isEmbeddedMobileBrowser() {
    return /FBAN|FBAV|FB_IAB|Messenger|Instagram|TikTok|Line\//i.test(navigator.userAgent);
}

function locationHelpMessage(error) {
    const embeddedHelp = isEmbeddedMobileBrowser()
        ? " This page is open inside an app browser, which may block GPS. In Messenger, tap ⋯ at the top, choose Open in browser (Chrome), then allow location for this site."
        : " Check that location permission is allowed for this site and that your phone's Location Services are on.";

    if (error.code === error.PERMISSION_DENIED) {
        return `Location permission was denied.${embeddedHelp}`;
    }
    if (error.code === error.POSITION_UNAVAILABLE) {
        return `Your phone could not determine a location.${embeddedHelp}`;
    }
    if (error.code === error.TIMEOUT) {
        if (Number.isFinite(error.accuracy)) {
            return `The only location received was too approximate (±${(error.accuracy / 1000).toFixed(1)} km), so it was not used. Turn on precise location/GPS and try again.${embeddedHelp}`;
        }
        return `The phone did not return a location in time.${embeddedHelp}`;
    }
    return `Could not get your current location. ${error.message || ""}${embeddedHelp}`;
}

function finishLocationError(error, locationRequestId) {
    if (locationRequestId !== requestId) return;
    stopLocationWatch();
    resetLocateButtons();
    const message = locationHelpMessage(error);
    setLocationStatus(message, "error");
    showMapMessage(message);
}

function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
        elements.toast.hidden = true;
    }, 2800);
}

function setActiveTab(tabName, focus = false) {
    for (const tab of elements.tabs) {
        const isActive = tab.dataset.tab === tabName;
        tab.classList.toggle("is-active", isActive);
        tab.setAttribute("aria-selected", String(isActive));
        tab.tabIndex = isActive ? 0 : -1;
        if (isActive && focus) tab.focus();
    }

    for (const panel of elements.tabPanels) {
        panel.hidden = panel.id !== `${tabName}-panel`;
    }
}

function clearActiveZoneOverlay() {
    if (activeZoneLayer) {
        activeZoneLayer.clearLayers();
    }
    if (ccGuideLayer) {
        renderCcGuideLayer(null);
    }
}

function renderCcGuideLayer(selectedParallel = null) {
    if (!map || typeof L === "undefined") return;
    if (!ccGuideLayer) {
        ccGuideLayer = L.layerGroup();
    } else {
        ccGuideLayer.clearLayers();
    }

    for (const latitude of CC_GUIDE_PARALLELS) {
        const isZoneCenter = latitude >= 42 && latitude <= 50;
        const isSelected = selectedParallel === latitude;
        const zoneNumber = latitude - 41;

        L.polyline(
            [[latitude, CC_GUIDE_WEST], [latitude, CC_GUIDE_EAST]],
            {
                color: isSelected ? "#2874a6" : "#c0392b",
                weight: isSelected ? 2.2 : (isZoneCenter ? 1.3 : 1.1),
                opacity: isSelected ? 0.9 : 0.65,
                dashArray: isZoneCenter ? null : "4 4",
                interactive: false
            }
        ).addTo(ccGuideLayer);

        const labelHtml = isZoneCenter
            ? `<div class="cc-parallel-tag${isSelected ? " is-selected" : ""}"><span>${latitude}° N</span><span class="cc-zone-pill">CC${latitude} · Z${zoneNumber}</span></div>`
            : `<div class="cc-parallel-tag"><span>${latitude}° N</span></div>`;

        L.marker([latitude, CC_GUIDE_LABEL_LON], {
            interactive: false,
            keyboard: false,
            icon: L.divIcon({
                className: "cc-parallel-icon",
                html: labelHtml,
                iconSize: [0, 0]
            })
        }).addTo(ccGuideLayer);
    }

    if (ccGuidesVisible && !map.hasLayer(ccGuideLayer)) {
        ccGuideLayer.addTo(map);
    }
}

function updateActiveZoneOverlay(result) {
    if (!map || typeof L === "undefined") return;
    if (!activeZoneLayer) {
        activeZoneLayer = L.layerGroup().addTo(map);
    } else {
        activeZoneLayer.clearLayers();
    }

    const area = result.selected_candidate?.area_of_use;
    if (area) {
        L.rectangle(
            [
                [area.south_latitude, area.west_longitude],
                [area.north_latitude, area.east_longitude]
            ],
            {
                color: "#2874a6",
                weight: 1.5,
                opacity: 0.75,
                dashArray: "6 4",
                fillColor: "#2874a6",
                fillOpacity: 0.1,
                interactive: false
            }
        ).addTo(activeZoneLayer);
    }

    renderCcGuideLayer(result.parallel_origin);
}

function clearResult() {
    currentResult = null;
    clearActiveZoneOverlay();
    elements.emptyResult.hidden = false;
    elements.resultContent.hidden = true;
    elements.boundaryNotice.hidden = true;
    elements.comparePanel.hidden = true;
    elements.compareButton.hidden = false;
    elements.compareButton.setAttribute("aria-expanded", "false");
}

function formatDegrees(value, directionPositive, directionNegative) {
    return `${Math.abs(value).toFixed(6)}° ${value < 0 ? directionNegative : directionPositive}`;
}

function renderResult(result) {
    currentResult = result;
    elements.emptyResult.hidden = true;
    elements.resultContent.hidden = false;
    elements.recommendedCc.textContent = result.cc_name;
    elements.epsgCode.textContent = `EPSG:${result.epsg}`;
    elements.crsName.textContent = result.crs_name;
    elements.latitude.textContent = formatDegrees(result.latitude, "N", "S");
    elements.longitude.textContent = formatDegrees(result.longitude, "E", "W");
    elements.parallelOrigin.textContent = `${result.parallel_origin}° N`;
    const area = result.selected_candidate.area_of_use;
    const west = `${Math.abs(area.west_longitude).toFixed(2)}° ${area.west_longitude < 0 ? "W" : "E"}`;
    const east = `${Math.abs(area.east_longitude).toFixed(2)}° ${area.east_longitude < 0 ? "W" : "E"}`;
    elements.zoneLimits.textContent = `${area.south_latitude.toFixed(2)}°–${area.north_latitude.toFixed(2)}° N; ${west}–${east}`;
    const signedCm = `${result.distortion_cm_per_km >= 0 ? "+" : ""}${result.distortion_cm_per_km.toFixed(4)}`;
    elements.distortionValue.textContent = `${signedCm} / ${result.absolute_distortion_cm_per_km.toFixed(4)}`;
    elements.distortionInterpretation.textContent = result.distortion_ppm >= 0 ? "Scale expansion" : "Scale contraction";
    elements.explanation.textContent = result.engine.selection.selection_reason;
    const coordinates = result.engine.coordinates;
    const metrics = result.selected_candidate.point_results[0];
    const accuracy = coordinates.transformation.accuracy_m === null
        ? "accuracy not published"
        : `accuracy ±${coordinates.transformation.accuracy_m} m`;
    const signedPpm = `${metrics.distortion_ppm >= 0 ? "+" : ""}${metrics.distortion_ppm.toFixed(4)}`;
    const signedPct = `${metrics.distortion_percent >= 0 ? "+" : ""}${metrics.distortion_percent.toFixed(6)}`;
    elements.boundaryNotice.textContent = `Projection scale ${metrics.projection_scale.toFixed(10)}; elevation factor ${metrics.elevation_factor.toFixed(10)}; combined scale ${metrics.combined_scale.toFixed(10)}. Distortion: ${signedPpm} ppm (${signedPpm} mm/km, ${signedPct}%). Grid coordinates: E ${coordinates.easting.toFixed(3)} m, N ${coordinates.northing.toFixed(3)} m (${coordinates.target_crs}). Coordinate operation: ${coordinates.transformation.operation || "not published"}; ${accuracy}.`;
    elements.boundaryNotice.hidden = false;

    const candidates = result.engine.candidates.filter((candidate) => candidate.valid_area);
    elements.comparePanel.replaceChildren();
    for (const candidate of candidates) {
        const article = document.createElement("article");
        article.className = `compare-zone${candidate.epsg === result.engine.selection.epsg ? " recommended" : ""}`;
        const heading = document.createElement("h3");
        heading.textContent = `${candidate.name}${candidate.epsg === result.engine.selection.epsg ? " · selected" : ""}`;
        const score = document.createElement("p");
        score.textContent = `Optimization score: ${candidate.optimization_score_ppm.toFixed(6)} ppm`;
        const difference = document.createElement("p");
        difference.textContent = `Difference from best: ${candidate.difference_from_best_ppm.toFixed(6)} ppm`;
        const distortion = document.createElement("p");
        const selectedPoint = candidate.point_results[0];
        distortion.textContent = `Signed distortion: ${selectedPoint.distortion_ppm.toFixed(6)} ppm`;
        article.append(heading, score, difference, distortion);
        elements.comparePanel.append(article);
    }
    elements.comparePanel.hidden = true;
    elements.compareButton.hidden = candidates.length < 2;
    elements.compareButton.setAttribute("aria-expanded", "false");
    updateActiveZoneOverlay(result);
}

async function selectLocation({ latitude, longitude, inputType, address = "", accuracy = null }) {
    requestId += 1;
    const selectionRequestId = requestId;
    stopLocationWatch();
    resetLocateButtons();
    elements.addressForm.querySelector('button[type="submit"]').disabled = false;
    elements.mapMessage.hidden = true;
    elements.addressSuggestions.hidden = true;

    if (map) {
        const point = [latitude, longitude];
        map.setView(point, Math.max(map.getZoom(), 8));
        if (marker) marker.setLatLng(point);
        else {
            marker = L.circleMarker(point, {
                radius: 7,
                color: "#ffffff",
                weight: 3,
                fillColor: "#2675a8",
                fillOpacity: 1
            }).addTo(map);
        }
        marker.bindPopup(`${latitude.toFixed(6)}°, ${longitude.toFixed(6)}°`);
    }

    if (!isInMetropolitanFranceBounds(latitude, longitude)) {
        clearResult();
        showMapMessage(OUTSIDE_FRANCE_MESSAGE);
        if (inputType === "gps") {
            setLocationStatus(`Your device location is ${formatDegrees(latitude, "N", "S")}, ${formatDegrees(longitude, "E", "W")}${accuracy !== null ? ` (±${Math.round(accuracy)} m)` : ""}. ${OUTSIDE_FRANCE_MESSAGE}`, "error");
        }
        return;
    }

    clearResult();
    showMapMessage("Checking official EPSG areas and calculating local distortion…");
    try {
        const response = await fetch(PROJECTION_API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                source_crs: "EPSG:4326",
                points: [{ latitude, longitude }],
                optimization_method: "MINIMAX",
                elevation_correction: false
            })
        });
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().includes("json")) {
            throw new Error(
                `The projection API returned ${contentType || "an unknown content type"} (HTTP ${response.status}) instead of JSON. ` +
                "This usually means the app is on a static host or the PROJ API is not running. Start the app with `python -m uvicorn backend.app:app --reload`."
            );
        }
        const payload = await response.json();
        if (!response.ok) {
            throw new Error(payload.detail || `Projection service failed with HTTP ${response.status}.`);
        }
        if (selectionRequestId !== requestId) return;
        const selectedCandidate = payload.candidates.find((candidate) => candidate.epsg === payload.selection.epsg);
        const metrics = selectedCandidate?.point_results[0];
        if (!selectedCandidate || !metrics) {
            throw new Error("The projection service returned an incomplete selection.");
        }
        const ccNumber = Number(payload.selection.epsg.slice(5)) - 3900;
        const result = {
            input_type: inputType,
            ...(address ? { address } : {}),
            latitude: payload.input.points[0].latitude,
            longitude: payload.input.points[0].longitude,
            ccNumber,
            cc_name: selectedCandidate.name,
            epsg: Number(payload.selection.epsg.slice(5)),
            crs_name: selectedCandidate.crs_name,
            parallel_origin: selectedCandidate.parallel_origin,
            selected_candidate: selectedCandidate,
            distortion_ppm: metrics.distortion_ppm,
            absolute_distortion_ppm: metrics.absolute_distortion_ppm,
            distortion_cm_per_km: metrics.distortion_cm_per_km,
            absolute_distortion_cm_per_km: metrics.absolute_distortion_ppm / 10,
            engine: payload
        };
        if (address) elements.addressInput.value = address;
        renderResult(result);
        elements.mapMessage.hidden = true;
        if (inputType === "gps") {
            elements.latitudeInput.value = latitude.toFixed(6);
            elements.longitudeInput.value = longitude.toFixed(6);
            setLocationStatus(`Location found (±${Math.round(accuracy ?? 0)} m). Recommended projection: ${selectedCandidate.name}, ${payload.selection.epsg}.`, "success");
        }
    } catch (error) {
        if (selectionRequestId !== requestId) return;
        clearResult();
        showMapMessage(`Projection calculation failed. ${error.message}`);
        if (inputType === "gps") {
            setLocationStatus(`Location found, but projection calculation failed. ${error.message}`, "error");
        }
    }
}

function showSuggestions(features, queryId) {
    elements.addressSuggestions.replaceChildren();
    for (const feature of features) {
        const label = feature.properties?.label;
        const [longitude, latitude] = feature.geometry?.coordinates || [];
        if (!label || !Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;

        const option = document.createElement("button");
        option.className = "suggestion";
        option.type = "button";
        option.setAttribute("role", "option");
        option.innerHTML = "<span></span><small></small>";
        option.querySelector("span").textContent = label;
        option.querySelector("small").textContent = feature.properties?.context || "France";
        option.addEventListener("click", () => {
            if (queryId !== requestId) return;
            selectLocation({ latitude, longitude, inputType: "address", address: label });
        });
        elements.addressSuggestions.append(option);
    }
    elements.addressSuggestions.hidden = elements.addressSuggestions.childElementCount === 0;
}

async function searchAddress(event) {
    event.preventDefault();
    const query = elements.addressInput.value.trim();
    if (!query) return;
    const queryId = ++requestId;
    stopLocationWatch();
    resetLocateButtons();
    elements.addressSuggestions.hidden = true;
    elements.mapMessage.hidden = true;
    const button = elements.addressForm.querySelector('button[type="submit"]');
    button.disabled = true;

    try {
        const url = new URL("https://data.geopf.fr/geocodage/search");
        url.search = new URLSearchParams({ q: query, limit: "5", index: "address" });
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`Address search failed with HTTP ${response.status}.`);
        }
        const data = await response.json();
        if (queryId !== requestId) return;
        const features = (data.features || []).filter((feature) => {
            const coordinates = feature.geometry?.coordinates;
            return coordinates?.length === 2 && coordinates.every(Number.isFinite);
        });
        if (features.length === 0) {
            showMapMessage("No address was found. Check the spelling and try a more complete French address.");
        } else if (features.length === 1) {
            const [longitude, latitude] = features[0].geometry.coordinates;
            const address = features[0].properties?.label || query;
            selectLocation({ latitude, longitude, inputType: "address", address });
        } else {
            showSuggestions(features, queryId);
        }
    } catch (error) {
        if (queryId === requestId) {
            showMapMessage(`Address search is unavailable. ${error.message}`);
        }
    } finally {
        if (queryId === requestId) button.disabled = false;
    }
}

function submitCoordinates(event) {
    event.preventDefault();
    requestId += 1;
    stopLocationWatch();
    resetLocateButtons();
    try {
        const latitude = dmsToDecimal(elements.latitudeInput.value, "latitude");
        const longitude = dmsToDecimal(elements.longitudeInput.value, "longitude");
        if (latitude < 41 || latitude > 51.5) {
            throw new RangeError("Latitude must be between 41° and 51.5° N for metropolitan France.");
        }
        if (longitude < -5.5 || longitude > 10) {
            throw new RangeError("Longitude must be between 5.5° W and 10° E for metropolitan France.");
        }
        selectLocation({ latitude, longitude, inputType: "coordinates" });
    } catch (error) {
        showMapMessage(error.message);
    }
}

function locateCurrentPosition() {
    if (!navigator.geolocation) {
        const message = window.isSecureContext
            ? "This browser does not support device location."
            : "Device location requires a secure connection. Open the site using HTTPS.";
        setLocationStatus(message, "error");
        showMapMessage(message);
        return;
    }

    const locationRequestId = ++requestId;
    let bestAccuracy = null;
    elements.mapMessage.hidden = true;
    const embeddedBrowserTip = isEmbeddedMobileBrowser()
        ? " If this is Messenger, use ⋯ → Open in browser (Chrome) to let the full browser access GPS."
        : "";
    setLocationStatus(
        `Requesting a fresh, accurate GPS fix. Keep this page open for up to 45 seconds.${embeddedBrowserTip}`,
        "pending"
    );
    for (const button of elements.locateButtons) {
        button.disabled = true;
        button.querySelector("span").textContent = "Finding your location…";
    }

    const handlePosition = ({ coords }) => {
        if (locationRequestId !== requestId) return;
        if (!Number.isFinite(coords.accuracy) || coords.accuracy > MAX_LOCATION_ACCURACY_METERS) {
            if (Number.isFinite(coords.accuracy) && (bestAccuracy === null || coords.accuracy < bestAccuracy)) {
                bestAccuracy = coords.accuracy;
            }
            const accuracyMessage = Number.isFinite(coords.accuracy)
                ? ` (±${(coords.accuracy / 1000).toFixed(1)} km)`
                : "";
            setLocationStatus(
                `The device returned only an approximate location${accuracyMessage}. Waiting for a more accurate GPS fix.${embeddedBrowserTip}`,
                "pending"
            );
            return;
        }
        stopLocationWatch();
        resetLocateButtons();
        selectLocation({
            latitude: coords.latitude,
            longitude: coords.longitude,
            inputType: "gps",
            accuracy: coords.accuracy
        });
    };

    try {
        locationWatchId = navigator.geolocation.watchPosition(
            handlePosition,
            (error) => finishLocationError(
                Number.isFinite(bestAccuracy) && error.code === error.TIMEOUT
                    ? {
                        code: error.code,
                        TIMEOUT: error.TIMEOUT,
                        accuracy: bestAccuracy,
                        message: error.message
                    }
                    : error,
                locationRequestId
            ),
            { enableHighAccuracy: true, timeout: 45000, maximumAge: 0 }
        );
        locationWatchTimer = window.setTimeout(() => {
            finishLocationError(
                { code: 3, TIMEOUT: 3, accuracy: bestAccuracy },
                locationRequestId
            );
        }, 47000);
    } catch (error) {
        finishLocationError(
            { code: 2, POSITION_UNAVAILABLE: 2, message: error.message },
            locationRequestId
        );
    }
}

function makeExportObject(result) {
    return {
        input_type: result.input_type,
        ...(result.address ? { address: result.address } : {}),
        ...result.engine,
        selected_distortion: {
            signed_ppm: result.distortion_ppm,
            absolute_ppm: result.absolute_distortion_ppm,
            signed_cm_per_km: result.distortion_cm_per_km,
            absolute_cm_per_km: result.absolute_distortion_cm_per_km
        }
    };
}

function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const link = document.createElement("a");
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function exportJson() {
    if (!currentResult) return;
    downloadFile("cc-finder-result.json", `${JSON.stringify(makeExportObject(currentResult), null, 2)}\n`, "application/json");
}

function exportCsv() {
    if (!currentResult) return;
    const escapeCsv = (value) => `"${String(value).replace(/"/g, '""')}"`;
    const fields = [
        "latitude", "longitude", "source_crs", "candidate", "epsg", "valid_area", "selected",
        "projection_scale", "elevation_factor", "combined_scale", "distortion_ppm",
        "absolute_distortion_ppm", "distortion_mm_per_km", "distortion_cm_per_km",
        "optimization_score_ppm", "difference_from_best_ppm", "easting", "northing",
        "transformation_accuracy_m"
    ];
    const rows = currentResult.engine.candidates.flatMap((candidate) =>
        currentResult.engine.input.points.map((inputPoint, index) => {
            const point = candidate.point_results[index];
            return [
                inputPoint.latitude,
                inputPoint.longitude,
                currentResult.engine.input.source_crs,
                candidate.name,
                candidate.epsg,
                candidate.valid_area,
                candidate.epsg === currentResult.engine.selection.epsg,
                point?.projection_scale,
                point?.elevation_factor,
                point?.combined_scale,
                point?.distortion_ppm,
                point?.absolute_distortion_ppm,
                point?.distortion_mm_per_km,
                point?.distortion_cm_per_km,
                candidate.optimization_score_ppm,
                candidate.difference_from_best_ppm,
                point?.easting,
                point?.northing,
                candidate.transformation.accuracy_m
            ];
        })
    );
    const csv = [
        fields.map(escapeCsv).join(","),
        ...rows.map((row) => row.map((value) => escapeCsv(value ?? "")).join(","))
    ].join("\r\n");
    downloadFile("cc-finder-result.csv", `${csv}\r\n`, "text/csv;charset=utf-8");
}

async function copyResult() {
    if (!currentResult) return;
    try {
        await navigator.clipboard.writeText(formatResult(currentResult));
        showToast("CRS information copied to clipboard.");
    } catch (error) {
        showToast(`Could not copy to clipboard. ${error.message}`);
    }
}

for (const tab of elements.tabs) {
    tab.addEventListener("click", () => setActiveTab(tab.dataset.tab));
    tab.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const currentIndex = elements.tabs.indexOf(tab);
        const offset = event.key === "ArrowRight" ? 1 : -1;
        const nextTab = elements.tabs[(currentIndex + offset + elements.tabs.length) % elements.tabs.length];
        setActiveTab(nextTab.dataset.tab, true);
    });
}

elements.addressForm.addEventListener("submit", searchAddress);
elements.coordinatesForm.addEventListener("submit", submitCoordinates);
for (const button of elements.locateButtons) {
    button.addEventListener("click", locateCurrentPosition);
}
elements.compareButton.addEventListener("click", () => {
    const expanded = elements.compareButton.getAttribute("aria-expanded") === "true";
    elements.comparePanel.hidden = expanded;
    elements.compareButton.setAttribute("aria-expanded", String(!expanded));
});
elements.copyButton.addEventListener("click", copyResult);
elements.exportJson.addEventListener("click", exportJson);
elements.exportCsv.addEventListener("click", exportCsv);

if (typeof L === "undefined") {
    showMapMessage("The map library could not load. Check your internet connection and refresh the page.");
} else {
    map = L.map("map", {
        minZoom: 5,
        maxZoom: 18,
        zoomControl: true
    }).setView([46.6, 2.4], 6);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    L.control.scale({ imperial: false, position: "bottomright" }).addTo(map);
    activeZoneLayer = L.layerGroup().addTo(map);
    renderCcGuideLayer(null);
    if (elements.toggleCcGuides) {
        elements.toggleCcGuides.addEventListener("click", () => {
            ccGuidesVisible = !ccGuidesVisible;
            elements.toggleCcGuides.classList.toggle("is-active", ccGuidesVisible);
            elements.toggleCcGuides.setAttribute("aria-pressed", String(ccGuidesVisible));
            if (ccGuidesVisible) {
                ccGuideLayer?.addTo(map);
            } else if (ccGuideLayer) {
                map.removeLayer(ccGuideLayer);
            }
        });
    }
    map.on("click", ({ latlng }) => {
        setActiveTab("map");
        selectLocation({ latitude: latlng.lat, longitude: latlng.lng, inputType: "map" });
    });
}
