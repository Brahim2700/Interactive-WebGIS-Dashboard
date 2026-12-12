import test from "node:test";
import assert from "node:assert/strict";
import { dmsToDecimal, getEpsgFromCC, isInMetropolitanFranceBounds } from "../js/crs.js";

test("CC zones map to their official EPSG codes", () => {
    for (let zone = 42; zone <= 50; zone += 1) {
        assert.equal(getEpsgFromCC(zone), 3900 + zone);
    }
});

test("DMS coordinates convert to signed decimal degrees", () => {
    assert.ok(Math.abs(dmsToDecimal(`46° 18' 20.68" N`, "latitude") - 46.3057444444) < 1e-9);
    assert.ok(Math.abs(dmsToDecimal(`4° 47' 8" E`, "longitude") - 4.7855555556) < 1e-9);
    assert.equal(dmsToDecimal(`4° 30' 0" W`, "longitude"), -4.5);
});

test("DMS parser rejects invalid axes and minute values", () => {
    assert.throws(() => dmsToDecimal(`46° 18' 0" E`, "latitude"), /direction must be N or S/);
    assert.throws(() => dmsToDecimal(`46° 60' 0" N`, "latitude"), /less than 60/);
});

test("metropolitan-France bounds validate finite geographic positions", () => {
    assert.equal(isInMetropolitanFranceBounds(45.764, 4.8357), true);
    assert.equal(isInMetropolitanFranceBounds(45.764, Number.NaN), false);
    assert.equal(isInMetropolitanFranceBounds(35, 4.8357), false);
});
