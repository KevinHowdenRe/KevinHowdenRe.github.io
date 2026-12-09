(() => {
    "use strict";

    // =====================================================
    // MAP CONFIGURATION
    // =====================================================
    const MAP_CONFIG = {
        country: "Luxembourg",
        policyMinZoom: 15,
        policyColors: [
            { max: 100000, color: "#22c55e" },
            { max: 500000, color: "#84cc16" },
            { max: 1000000, color: "#eab308" },
            { max: 5000000, color: "#f97316" },
            { max: Infinity, color: "#dc2626" }
        ],
        clusterColors: [
            { max: 100000000, color: "#22c55e" },
            { max: 250000000, color: "#eab308" },
            { max: 500000000, color: "#f97316" },
            { max: Infinity, color: "#dc2626" }
        ],
        countries: {
            Luxembourg: { center: [49.8153, 6.1296], zoom: 15},
            France: { center: [46.6034, 1.8883], zoom: 6 }
        }
    };

    let map = null;
    let policyLayer = null;
    let clusterLayer = null;
    let selectionLayer = null;
    let policies = [];
    let clusters = [];
	let newBusinessIds = new Set();
    let radius = null;
    let onSelectionChange = null;
    let onError = null;

    const formatSI = value => new Intl.NumberFormat("fr-FR", {
        style: "currency", currency: "EUR", maximumFractionDigits: 0
    }).format(Number(value) || 0);
    const formatInteger = value => Number.isFinite(Number(value))
        ? Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 0 }) : "—";

    function getColor(value, scale) {
        const n = Number(value);
        if (!Number.isFinite(n)) return "#94a3b8";
        return scale.find(level => n <= level.max)?.color ?? scale[scale.length - 1].color;
    }

    function escapeHTML(value) {
        return String(value ?? "—").replace(/[&<>"']/g, char => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        })[char]);
    }

    function createPolicyPopup(policy) {
        return `<strong>${escapeHTML(policy.id_policy ?? policy.policy_id)}</strong><br>SI : ${formatSI(policy.SI)}`;
    }

    function createClusterPopup(cluster) {
        return `<strong>Conflagration #${escapeHTML(cluster.rank)}</strong><br><br>` +
            `SI : <strong>${formatSI(cluster.sum_si)}</strong><br>` +
            `Risques : <strong>${formatInteger(cluster.nb_obs)}</strong><br>` +
            `Risques retirés : ${formatInteger(cluster.dedup_removed_points)}`;
    }

    // =====================================================
    // DISPLAY
    // =====================================================
    function refreshPolicies() {
        if (!map || !policyLayer) return;
        policyLayer.clearLayers();
        const info = document.querySelector("#mapPointsInfo");
        if (info) info.textContent = `${policies.length.toLocaleString("fr-FR")} polices`;
        if (map.getZoom() < MAP_CONFIG.policyMinZoom) return;
        const bounds = map.getBounds();
        for (const policy of policies) {
            const lat = Number(policy.Latitude);
            const lon = Number(policy.Longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
            const position = L.latLng(lat, lon);
            if (!bounds.contains(position)) continue;
            const color = getColor(policy.SI, MAP_CONFIG.policyColors);

			const isNewBusiness = newBusinessIds.has(
				String(policy.id_policy ?? policy.policy_id)
			);

			L.circleMarker(position, {
				radius: isNewBusiness ? 6 : 4,
				weight: isNewBusiness ? 3 : 1,
				color: isNewBusiness ? "#2563eb" : color,
				fillColor: color,
				fillOpacity: 0.7
			})
			.bindPopup(
				createPolicyPopup(policy) +
				(isNewBusiness ? "<br><strong>New Business</strong>" : "")
			)
			.addTo(policyLayer);
		}
	}

    function refreshClusters() {
        if (!map || !clusterLayer) return;
        clusterLayer.clearLayers();
        const info = document.querySelector("#mapClustersInfo");
        if (info) info.textContent = `${clusters.length.toLocaleString("fr-FR")} cercle${clusters.length > 1 ? "s" : ""}`;
        if (!Number.isFinite(radius) || radius <= 0) return;
        for (const cluster of clusters) {
            const lat = Number(cluster.center_lat);
            const lon = Number(cluster.center_lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
            const color = getColor(
				cluster.sum_si,
				MAP_CONFIG.clusterColors
			);

			let borderColor = color;

			if (cluster.status === "EXISTING_ACCUMULATION_MEMBERS") {
				borderColor = "#f97316"; // Orange
			}

			if (cluster.status === "ENTIRELY_NEW") {
				borderColor = "#9333ea"; // Violet
			}

			L.circle([lat, lon], {
				radius,
				color: borderColor,
				weight: cluster.status ? 3 : 2,
				fillColor: color,
				fillOpacity: 0.35
			})
			.bindPopup(
				createClusterPopup(cluster) +
				(cluster.status
					? `<br><strong>Status:</strong> ${cluster.status.replaceAll("_", " ")}`
					: "")
			)
			.addTo(clusterLayer);
        }
    }

    function setPolicies(data = [], newIds = []) {
		policies = Array.isArray(data) ? data : [];

		newBusinessIds = new Set(
			[...newIds].map(String)
		);

		refreshPolicies();
	}


    function setClusters(data = [], circleRadius = null) {
        clusters = Array.isArray(data) ? data : [];
        radius = circleRadius == null ? null : Number(circleRadius);
        refreshClusters();
    }

    // =====================================================
    // POLYGON DRAWING: REPORT GEOMETRY TO CONTROLLER
    // =====================================================
    function initPolygonSelection() {
        if (!L.Draw || !L.Control.Draw) {
            console.error("Leaflet Draw n'est pas chargé.");
            return;
        }
        selectionLayer = new L.FeatureGroup().addTo(map);
        map.addControl(new L.Control.Draw({
            position: "topleft",
            draw: {
                polygon: {
                    allowIntersection: false, showArea: true,
                    shapeOptions: {
                        color: "#2563eb", weight: 2,
                        fillColor: "#3b82f6", fillOpacity: 0.15
                    }
                },
                polyline: false, rectangle: false, circle: false,
                circlemarker: false, marker: false
            },
            edit: { featureGroup: selectionLayer, edit: true, remove: true }
        }));
        map.on(L.Draw.Event.CREATED, event => {
            selectionLayer.clearLayers();
            selectionLayer.addLayer(event.layer);
            onSelectionChange?.(event.layer.toGeoJSON());
        });
        map.on(L.Draw.Event.EDITED, event => {
            let polygon = null;
            event.layers.eachLayer(layer => { polygon = layer.toGeoJSON(); });
            onSelectionChange?.(polygon);
        });
        map.on(L.Draw.Event.DELETED, () => onSelectionChange?.(null));
    }

    function clearSelection() {
        selectionLayer?.clearLayers();
    }

    // =====================================================
    // MAP NAVIGATION AND ADDRESS SEARCH
    // =====================================================
    function focusCluster(cluster) {
        if (!map || !cluster) return;
        const lat = Number(cluster.center_lat);
        const lon = Number(cluster.center_lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        map.setView([lat, lon], 16, { animate: true });
        document.querySelector(".conflag-map-panel")?.scrollIntoView({
            behavior: "smooth", block: "start"
        });
    }

    async function searchLocation() {
        if (!map) return;
        const input = document.querySelector("#mapSearch");
        const button = document.querySelector("#btnMapSearch");
        const query = input?.value.trim();
        if (!query) return;
        try {
            if (button) { button.disabled = true; button.textContent = "Recherche..."; }
            const result = await Geocoder.search(query, { country: MAP_CONFIG.country });
            map.setView([result.lat, result.lon], 14, { animate: true });
        } catch (error) {
            console.error("Geocoding error:", error);
            onError?.(error.message);
        } finally {
            if (button) { button.disabled = false; button.textContent = "Rechercher"; }
        }
    }

    function invalidateSize() {
        map?.invalidateSize();
    }

    function clear() {
        policies = [];
        clusters = [];
        radius = null;
        policyLayer?.clearLayers();
        clusterLayer?.clearLayers();
		newBusinessIds.clear();
        clearSelection();
        const pointsInfo = document.querySelector("#mapPointsInfo");
        const clustersInfo = document.querySelector("#mapClustersInfo");
        if (pointsInfo) pointsInfo.textContent = "0 polices";
        if (clustersInfo) clustersInfo.textContent = "0 cercle";
    }

    function init(options = {}) {
        if (map) return map;
        if (typeof L === "undefined") throw new Error("Leaflet n'est pas chargé.");
        onSelectionChange = options.onSelectionChange ?? null;
        onError = options.onError ?? null;
        const country = options.country ?? MAP_CONFIG.country;
        const countryConfig = MAP_CONFIG.countries[country];
        if (!countryConfig) throw new Error(`Configuration cartographique inconnue : ${country}`);
        MAP_CONFIG.country = country;
        map = L.map("map").setView(countryConfig.center, countryConfig.zoom);
		// Update Leaflet when the injected container changes size
		const resizeObserver = new ResizeObserver(() => {
			if (map) {
				map.invalidateSize();
			}
		});

		resizeObserver.observe(document.getElementById("map"));
        L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
            maxZoom: 17, attribution: "© OpenStreetMap contributors"
        }).addTo(map);
        policyLayer = L.layerGroup().addTo(map);
        clusterLayer = L.layerGroup().addTo(map);
        initPolygonSelection();
        map.on("zoomend moveend", refreshPolicies);
        document.querySelector("#btnMapSearch")?.addEventListener("click", searchLocation);
        document.querySelector("#mapSearch")?.addEventListener("keydown", event => {
            if (event.key === "Enter") { event.preventDefault(); searchLocation(); }
        });
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				map.invalidateSize();
			});
		});
        return map;
    }

    window.ConflagMap = {
        init, setPolicies, setClusters, refreshPolicies, refreshClusters,
        focusCluster, clearSelection, clear, invalidateSize
    };
})();
