(() => {
    "use strict";

    // Spatial preselection for Step 2. No accumulation calculation or UI.
    // Coordinates: Latitude / Longitude (degrees). radiusMeters: metres.
    // The index uses a geographic hash grid; exact inclusion uses haversine.
    const EARTH_RADIUS_M = 6371008.8;
    const DEG_TO_RAD = Math.PI / 180;

    function coordinates(row) {
        const lat = Number(row.Latitude);
        const lon = Number(row.Longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
            lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
        return { lat, lon };
    }

    function policyId(row) {
        const value = row.id_policy ?? row.policy_id;
        return value == null || String(value).trim() === "" ? null : String(value);
    }

    function distanceMeters(a, b) {
        const dLat = (b.lat - a.lat) * DEG_TO_RAD;
        const dLon = (b.lon - a.lon) * DEG_TO_RAD;
        const x = Math.sin(dLat / 2) ** 2 +
            Math.cos(a.lat * DEG_TO_RAD) * Math.cos(b.lat * DEG_TO_RAD) *
            Math.sin(dLon / 2) ** 2;
        return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(x)));
    }

    function longitudeDelta(lat, distance) {
        // Conservative bounding longitude span; near poles, scan all longitudes.
        const angular = distance / EARTH_RADIUS_M;
        const cosLat = Math.cos(lat * DEG_TO_RAD);
        if (Math.abs(cosLat) < 1e-12 || angular >= Math.PI / 2 - Math.abs(lat * DEG_TO_RAD)) return 180;
        return Math.asin(Math.min(1, Math.sin(angular) / cosLat)) / DEG_TO_RAD;
    }

    function normalizeLongitude(lon) {
        return ((lon + 180) % 360 + 360) % 360 - 180;
    }

    function makeSpatialIndex(rows, cellSizeDegrees) {
        const cells = new Map();
        const nLon = Math.ceil(360 / cellSizeDegrees);
        const nLat = Math.ceil(180 / cellSizeDegrees);
        const cellKey = (x, y) => `${x}:${y}`;
        const lonIndex = lon => Math.min(nLon - 1, Math.floor((normalizeLongitude(lon) + 180) / cellSizeDegrees));
        const latIndex = lat => Math.min(nLat - 1, Math.max(0, Math.floor((lat + 90) / cellSizeDegrees)));

        for (const row of rows) {
            const point = coordinates(row);
            if (!point) continue;
            const key = cellKey(lonIndex(point.lon), latIndex(point.lat));
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key).push({ row, point });
        }

        function query(point, radiusMeters) {
            const deltaLat = (radiusMeters / EARTH_RADIUS_M) / DEG_TO_RAD;
            const deltaLon = longitudeDelta(point.lat, radiusMeters);
            const minY = latIndex(Math.max(-90, point.lat - deltaLat));
            const maxY = latIndex(Math.min(90, point.lat + deltaLat));
            const minLon = point.lon - deltaLon;
            const maxLon = point.lon + deltaLon;
            const xRanges = deltaLon >= 180
                ? [[0, nLon - 1]]
                : minLon < -180
                    ? [[0, lonIndex(maxLon)], [lonIndex(minLon), nLon - 1]]
                    : maxLon > 180
                        ? [[lonIndex(minLon), nLon - 1], [0, lonIndex(maxLon)]]
                        : [[lonIndex(minLon), lonIndex(maxLon)]];
            const found = [];
            for (let y = minY; y <= maxY; y++) {
                for (const [start, end] of xRanges) {
                    for (let x = start; x <= end; x++) {
                        for (const item of cells.get(cellKey(x, y)) ?? []) {
                            if (distanceMeters(point, item.point) <= radiusMeters + 1e-7)
                                found.push(item.row);
                        }
                    }
                }
            }
            return found;
        }
        return { query };
    }

    /**
     * Return one global unique set of portfolio policies within 2R of any
     * new-business policy, plus every new-business policy.
     *
     * No zone merging: buffers are used only to select existing policies.
     * No filtering of accumulation circles is done here.
     *
     * @param {Array<object>} portfolio Existing policies
     * @param {Array<object>} newBusiness Additional policies
     * @param {number} radiusMeters Accumulation circle radius in metres
     * @returns {{policies: Array<object>, portfolio: Array<object>, newBusiness: Array<object>, stats: object}}
     */
    function selectPolicies(portfolio, newBusiness, radiusMeters) {
        if (!Array.isArray(portfolio) || !Array.isArray(newBusiness))
            throw new Error("Portfolio et new_business doivent être des tableaux.");
        const radius = Number(radiusMeters);
        if (!Number.isFinite(radius) || radius <= 0)
            throw new Error("Le rayon d'accumulation doit être supérieur à zéro.");
        if (!newBusiness.length)
            throw new Error("new_business ne contient aucune police.");

        // Do not silently discard policies with invalid coordinates or IDs.
        for (const [label, rows] of [["Portfolio", portfolio], ["new_business", newBusiness]]) {
            for (let i = 0; i < rows.length; i++) {
                if (!coordinates(rows[i])) throw new Error(`${label} : coordonnées invalides à la ligne ${i + 2}.`);
                if (policyId(rows[i]) === null) throw new Error(`${label} : identifiant manquant à la ligne ${i + 2}.`);
            }
        }
        const ids = new Set();
        for (const row of [...portfolio, ...newBusiness]) {
            const id = policyId(row);
            if (ids.has(id)) throw new Error(`Identifiant de police non unique : ${id}`);
            ids.add(id);
        }

        const bufferRadius = 2 * radius;
        const cellSize = Math.max(0.001, Math.min(1, bufferRadius / 111195));
        const index = makeSpatialIndex(portfolio, cellSize);
        const selectedIds = new Set();
        for (const row of newBusiness) {
            for (const candidate of index.query(coordinates(row), bufferRadius)) {
                selectedIds.add(policyId(candidate));
            }
        }
        // Preserve original portfolio order and data, without duplicates.
        const selectedPortfolio = portfolio.filter(row => selectedIds.has(policyId(row)));
        const policies = [...selectedPortfolio, ...newBusiness];
        return {
            policies,
            portfolio: selectedPortfolio,
            newBusiness: newBusiness.slice(),
            stats: {
                portfolioTotal: portfolio.length,
                portfolioSelected: selectedPortfolio.length,
                newBusinessTotal: newBusiness.length,
                policiesTotal: policies.length,
                bufferRadiusMeters: bufferRadius
            }
        };
    }

    window.ConflagZones = { selectPolicies };
})();
