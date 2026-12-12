export const MIN_FRANCE_LATITUDE = 41;
export const MAX_FRANCE_LATITUDE = 51.5;
export const MIN_FRANCE_LONGITUDE = -5.5;
export const MAX_FRANCE_LONGITUDE = 10;

export function dmsToDecimal(value, axis) {
    const text = String(value).trim().replace(/,/g, ".");
    if (!text) {
        throw new Error("Enter a coordinate.");
    }

    const decimalMatch = text.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*°?\s*([NSEW])?$/i);
    const dmsMatch = text.match(/^([+-]?\d{1,3})\s*°\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*["″]?\s*([NSEW])?$/i);
    const match = decimalMatch || dmsMatch;

    if (!match) {
        throw new Error("Use decimal degrees or DMS, for example 46° 18' 20.68\" N.");
    }

    const direction = match[match.length - 1] ? match[match.length - 1].toUpperCase() : "";
    if (direction && axis && !((axis === "latitude" && /[NS]/.test(direction)) || (axis === "longitude" && /[EW]/.test(direction)))) {
        throw new Error(axis === "latitude" ? "Latitude direction must be N or S." : "Longitude direction must be E or W.");
    }

    let result;
    if (decimalMatch) {
        result = Number(decimalMatch[1]);
        if (direction) {
            if (result < 0 && /[NE]/.test(direction)) {
                throw new Error("Coordinate sign conflicts with its direction.");
            }
            result = Math.abs(result) * (/[SW]/.test(direction) ? -1 : 1);
        }
    } else {
        const degrees = Number(dmsMatch[1]);
        const minutes = Number(dmsMatch[2]);
        const seconds = Number(dmsMatch[3]);
        if (minutes >= 60 || seconds >= 60) {
            throw new Error("DMS minutes and seconds must be less than 60.");
        }
        if (degrees < 0 && direction && /[NE]/.test(direction)) {
            throw new Error("Coordinate sign conflicts with its direction.");
        }
        const sign = direction
            ? (/[SW]/.test(direction) ? -1 : 1)
            : (degrees < 0 ? -1 : 1);
        result = sign * (Math.abs(degrees) + minutes / 60 + seconds / 3600);
    }

    if (!Number.isFinite(result)) {
        throw new Error("Enter a valid numeric coordinate.");
    }
    return result;
}

export function getEpsgFromCC(ccNumber) {
    if (!Number.isInteger(ccNumber) || ccNumber < 42 || ccNumber > 50) {
        throw new RangeError("CC zone must be an integer from 42 to 50.");
    }
    return 3900 + ccNumber;
}

export function isInMetropolitanFranceBounds(latitude, longitude) {
    return Number.isFinite(latitude)
        && Number.isFinite(longitude)
        && latitude >= MIN_FRANCE_LATITUDE
        && latitude <= MAX_FRANCE_LATITUDE
        && longitude >= MIN_FRANCE_LONGITUDE
        && longitude <= MAX_FRANCE_LONGITUDE;
}

export function formatResult(result) {
    const latitudeDirection = result.latitude < 0 ? "S" : "N";
    const longitudeDirection = result.longitude < 0 ? "W" : "E";
    const candidate = result.selected_candidate;
    const coordinates = result.engine.coordinates;
    const metrics = candidate.point_results[0];
    const accuracy = coordinates.transformation.accuracy_m === null
        ? "not published by PROJ"
        : `${coordinates.transformation.accuracy_m} m`;
    return [
        `${result.crs_name} — EPSG:${result.epsg}`,
        `Latitude: ${Math.abs(result.latitude).toFixed(6)}° ${latitudeDirection}`,
        `Longitude: ${Math.abs(result.longitude).toFixed(6)}° ${longitudeDirection}`,
        `Parallel of origin: ${result.parallel_origin}° N`,
        `Grid coordinates: E ${coordinates.easting.toFixed(3)} m, N ${coordinates.northing.toFixed(3)} m`,
        `Projection scale: ${metrics.projection_scale.toFixed(10)}`,
        `Elevation factor: ${metrics.elevation_factor.toFixed(10)}`,
        `Combined scale: ${metrics.combined_scale.toFixed(10)}`,
        `Linear distortion: ${result.distortion_cm_per_km.toFixed(4)} cm/km signed; ${result.absolute_distortion_cm_per_km.toFixed(4)} cm/km absolute`,
        `Coordinate operation accuracy: ${accuracy}`,
        result.engine.selection.selection_reason
    ].join("\n");
}
