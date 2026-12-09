(() => {
    "use strict";

    // =====================================================
    // STATE: common inputs and scenario-independent results
    // =====================================================
    const STATE = {
        inputs: { portfolio: [], newBusiness: null, accumulations: null },
        selection: { geometry: null, policyIds: [] },
        selectedPolicies: [],
        fullPortfolioResults: emptyResults(),
        results: emptyResults(),
        analysis: { parameters: null, lastRunAt: null, scenario: null }
    };

    const REQUIRED_COLUMNS = ["id_policy", "Latitude", "Longitude", "SI"];

    function emptyResults() {
        return {
            clusters: [], pointsInClusters: [],
            metadata: {
                rawClustersCount: 0,
                retainedClustersCount: 0,
                removedOverlappingPoints: 0
            }
        };
    }

    function setStatus(message, isError = false) {
        const status = document.querySelector("#fileStatus");
        if (!status) return;
        status.textContent = message;
        status.classList.toggle("badge-error", isError);
        status.classList.toggle("badge-success", !isError);
    }

    function normalizePolicies(rows, label) {
        if (!Array.isArray(rows) || !rows.length) {
            throw new Error(`L'onglet ${label} est vide.`);
        }
        const normalized = rows.map(row => ({
            ...row,
            id_policy: row.id_policy ?? row.policy_id
        }));
        const missing = REQUIRED_COLUMNS.filter(key =>
            !normalized.some(row => Object.prototype.hasOwnProperty.call(row, key))
        );
        if (missing.length) {
            throw new Error(`${label} : colonne(s) manquante(s) : ${missing.join(", ")}`);
        }
        return normalized;
    }

    async function handleFileLoad(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
            setStatus("Chargement...");
            const extension = file.name.split(".").pop().toLowerCase();
            let inputs;
            if (extension === "xlsx" || extension === "xls") {
                const workbook = await FileLoader.loadWorkbook(file);
                inputs = {
                    portfolio: normalizePolicies(workbook.portfolio, "Portfolio"),
                    newBusiness: workbook.newBusiness?.length
                        ? normalizePolicies(workbook.newBusiness, "new_business") : null,
                    accumulations: workbook.accumulations?.length
                        ? workbook.accumulations : null
                };
            } else {
                // Backward compatibility: CSV is a portfolio-only input.
                const loaded = await FileLoader.load(file);
                inputs = {
                    portfolio: normalizePolicies(loaded.data, "Portfolio"),
                    newBusiness: null,
                    accumulations: null
                };
            }
            resetAll();
            STATE.inputs = inputs;
            STATE.selectedPolicies = STATE.results.selectedPolicies?.slice() ?? STATE.inputs.portfolio.slice();
            ConflagMap.setPolicies(STATE.selectedPolicies);
            const suffix = inputs.newBusiness
                ? " | new_business chargé (analyse à venir)" : "";
            setStatus(`${file.name} : ${inputs.portfolio.length.toLocaleString("fr-FR")} polices${suffix}`);
        } catch (error) {
            setStatus(error.message, true);
            event.target.value = "";
        }
    }

    // =====================================================
    // ANALYSIS PARAMETERS
    // =====================================================
    function getAnalysisParameters() {
        const radius = Number(document.querySelector("#radius")?.value);
        const threshold = 1e6 * Number(document.querySelector("#minSI")?.value);
        const gridStep = Number(document.querySelector("#gridStep")?.value);
        const zoneSize = Number(document.querySelector("#zoneSize")?.value);
        const maxClusters = Number(document.querySelector("#maxClusters")?.value);
        if (!Number.isFinite(radius) || radius <= 0)
            throw new Error("Le rayon doit être supérieur à zéro.");
        if (!Number.isFinite(threshold) || threshold < 0)
            throw new Error("La somme assurée minimum doit être positive.");
        if (!Number.isFinite(gridStep) || gridStep <= 0)
            throw new Error("Le pas de recherche doit être supérieur à zéro.");
        if (![9, 25].includes(zoneSize))
            throw new Error("La zone de recherche doit contenir 9 ou 25 cellules.");
        if (!Number.isInteger(maxClusters) || maxClusters <= 0)
            throw new Error("Le nombre maximum de cercles doit être un entier supérieur à zéro.");
        return { radius, threshold, gridStep, zoneSize, maxClusters };
    }

    // =====================================================
    // SHARED ENGINE: reusable by step 1, step 2 and step 3
    // =====================================================
    function dedupClustersExclusiveByPoints(rawResult, { maxClusters = 50, thresholdSI = 0 } = {}) {
        const clusters = Array.isArray(rawResult?.clusters) ? rawResult.clusters : [];
        const points = Array.isArray(rawResult?.points_in_clusters)
            ? rawResult.points_in_clusters : [];
        if (!clusters.length) return { kept: [], droppedTotal: 0, rawClustersCount: 0 };

        const siById = new Map();
        for (const point of points) {
            const id = String(point.id_policy ?? "");
            if (!id) continue;
            const si = Number(point.SI ?? 0);
            siById.set(id, Number.isFinite(si) ? si : 0);
        }
        const sorted = clusters.slice().sort((a, b) =>
            Number(b.sum_si ?? 0) - Number(a.sum_si ?? 0)
        );
        const used = new Set();
        const kept = [];

        function effectiveCluster(cluster) {
            const originalIds = Array.isArray(cluster.ids) ? cluster.ids.map(String) : [];
            const ids = [];
            let sumSI = 0;
            for (const id of originalIds) {
                if (used.has(id)) continue;
                ids.push(id);
                sumSI += siById.get(id) ?? 0;
            }
            const originalSI = Number(cluster.sum_si ?? 0);
            const originalCount = Number(cluster.nb_obs ?? originalIds.length);
            return {
                ...cluster,
                ids,
                sum_si: sumSI,
                nb_obs: ids.length,
                dedup_mode: "exclusive",
                dedup_removed_points: Math.max(0,
                    (Number.isFinite(originalCount) ? originalCount : originalIds.length) - ids.length
                ),
                dedup_removed_si: Math.max(0,
                    (Number.isFinite(originalSI) ? originalSI : 0) - sumSI
                )
            };
        }

        while (kept.length < maxClusters) {
            let best = null;
            let bestIndex = -1;
            for (let index = 0; index < sorted.length; index++) {
                const cluster = sorted[index];
                if (!cluster) continue;
                const candidate = effectiveCluster(cluster);
                if (candidate.nb_obs <= 1 || candidate.sum_si < thresholdSI) continue;
                if (!best || candidate.sum_si > best.sum_si) {
                    best = candidate;
                    bestIndex = index;
                }
            }
            if (!best) break;
            for (const id of best.ids) used.add(String(id));
            sorted[bestIndex] = null;
            kept.push(best);
        }
        return {
            kept,
            droppedTotal: kept.reduce((sum, cluster) =>
                sum + Number(cluster.dedup_removed_points ?? 0), 0),
            rawClustersCount: clusters.length
        };
    }

    function calculateCircles(policies, parameters) {
        if (typeof runSquaresGrid !== "function") {
            throw new Error("Le moteur ConflagGrid n'est pas chargé.");
        }
        const raw = runSquaresGrid(
            JSON.stringify(policies),
            parameters.radius,
            parameters.threshold,
            parameters.gridStep,
            parameters.zoneSize
        );
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!parsed?.ok) throw new Error(parsed?.error || "Erreur pendant l'analyse.");
        const dedup = dedupClustersExclusiveByPoints(parsed, {
            maxClusters: parameters.maxClusters,
            thresholdSI: parameters.threshold
        });
        const clusters = dedup.kept.map((cluster, index) => ({
            ...cluster, rank: index + 1
        }));
        const retainedIds = new Set(clusters.flatMap(cluster => cluster.ids.map(String)));
        const rawPoints = Array.isArray(parsed.points_in_clusters) ? parsed.points_in_clusters : [];
        return {
            clusters,
            pointsInClusters: rawPoints.filter(point => retainedIds.has(String(point.id_policy))),
            metadata: {
                rawClustersCount: dedup.rawClustersCount,
                retainedClustersCount: clusters.length,
                removedOverlappingPoints: dedup.droppedTotal
            }
        };
    }

    // =====================================================
    // SCENARIOS
    // =====================================================
    const SCENARIOS = {

		// STEP 1 : Portfolio only
		portfolio: ({ policies, parameters }) => {
			return calculateCircles(policies, parameters);
		},

		// STEP 2 : Portfolio + New Business
		newBusiness: ({ inputs, parameters }) => {

			const selection = ConflagZones.selectPolicies(
				inputs.portfolio,
				inputs.newBusiness,
				parameters.radius
			);

			const results = calculateCircles(
				selection.policies,
				parameters
			);

			return {
				...results,
				selectedPolicies: selection.policies,
				zoneStats: selection.stats
			};
		},

		// STEP 3 : Portfolio + New Business + Accumulations
		comparison: ({ inputs, parameters }) => {

			const results = SCENARIOS.newBusiness({
				inputs,
				parameters
			});

			const analysis = NewConflagAnalysis.analyze(
				results.clusters,
				inputs.newBusiness,
				inputs.accumulations
			);

			return {
				...results,
				clusters: analysis.circles,
				comparisonSummary: analysis.summary
			};
		}
	};

    function getScenario() {

		if (
			STATE.inputs.newBusiness?.length &&
			STATE.inputs.accumulations?.length
		) {
			return "comparison";
		}

		if (STATE.inputs.newBusiness?.length) {
			return "newBusiness";
		}

		return "portfolio";
	}

    function renderResults() {

		const scenario = STATE.analysis.scenario;

		// Display table
		ConflagTable.render(
			STATE.results.clusters,
			{
				onClusterClick: cluster =>
					ConflagMap.focusCluster(cluster)
			}
		);

		// Display policies
		const newBusinessIds =
			scenario === "newBusiness" ||
			scenario === "comparison"
				? STATE.inputs.newBusiness.map(
					p => p.id_policy ?? p.policy_id
				)
				: [];

		ConflagMap.setPolicies(
			STATE.selectedPolicies,
			newBusinessIds
		);

		// Display accumulation circles
		ConflagMap.setClusters(
			STATE.results.clusters,
			STATE.analysis.parameters?.radius
		);
	}

    async function runAnalysis() {
        const button = document.querySelector("#btnRun");
        try {
            if (!STATE.inputs.portfolio.length)
                throw new Error("Chargez un portefeuille avant de lancer l'analyse.");
            const parameters = getAnalysisParameters();
            const scenario = getScenario();
            if (button) { button.disabled = true; button.textContent = "Analyse en cours..."; }
            setStatus("Calcul en cours...");
            await new Promise(resolve => setTimeout(resolve, 0));
            const results = SCENARIOS[scenario]({
                policies: STATE.selectedPolicies,
                inputs: STATE.inputs,
                parameters
            });
			// Update displayed policies for Step 2 and Step 3
			if (scenario !== "portfolio") {

				STATE.selectedPolicies = results.selectedPolicies;

			} 
            STATE.results = results;
            STATE.analysis = { parameters, lastRunAt: new Date(), scenario };
            if (!STATE.selection.geometry) {
                STATE.fullPortfolioResults = {
                    ...results,
                    clusters: results.clusters.slice(),
                    pointsInClusters: results.pointsInClusters.slice(),
                    metadata: { ...results.metadata }
                };
            }
            renderResults();
            setStatus(`${results.clusters.length.toLocaleString("fr-FR")} cercles détectés`);
        } catch (error) {
            STATE.results = emptyResults();
            renderResults();
            setStatus(error.message, true);
            console.error("Conflagration analysis error:", error);
        } finally {
            if (button) { button.disabled = false; button.textContent = "Lancer la détection"; }
        }
    }

    // =====================================================
    // GEOGRAPHIC SELECTION (controller, not Leaflet rendering)
    // =====================================================
    function isPointInsidePolygon(lat, lon, geojson) {
        const coordinates = geojson?.geometry?.coordinates?.[0];
        if (!Array.isArray(coordinates) || coordinates.length < 3) return false;
        const x = Number(lon), y = Number(lat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
        let inside = false;
        for (let i = 0, j = coordinates.length - 1; i < coordinates.length; j = i++) {
            const [xi, yi] = coordinates[i];
            const [xj, yj] = coordinates[j];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
                inside = !inside;
        }
        return inside;
    }

    function handlePolygonSelection(geometry) {
        STATE.selection.geometry = geometry;
        if (!geometry) {
            STATE.selection.policyIds = [];
            STATE.selectedPolicies = STATE.inputs.portfolio.slice();
            STATE.results = {
                ...STATE.fullPortfolioResults,
                clusters: STATE.fullPortfolioResults.clusters.slice(),
                pointsInClusters: STATE.fullPortfolioResults.pointsInClusters.slice(),
                metadata: { ...STATE.fullPortfolioResults.metadata }
            };
            setStatus(STATE.selectedPolicies.length
                ? `${STATE.selectedPolicies.length.toLocaleString("fr-FR")} polices : portefeuille complet`
                : "En attente de données");
        } else {
            STATE.selectedPolicies = STATE.inputs.portfolio.filter(policy =>
                isPointInsidePolygon(policy.Latitude, policy.Longitude, geometry)
            );
            STATE.selection.policyIds = STATE.selectedPolicies
                .map(policy => String(policy.id_policy ?? "")).filter(Boolean);
            STATE.results = emptyResults();
            setStatus(`${STATE.selectedPolicies.length.toLocaleString("fr-FR")} polices sélectionnées : relancez l'analyse`);
        }
        ConflagMap.setPolicies(STATE.selectedPolicies);
        renderResults();
    }

    function resetAll() {
        STATE.inputs = { portfolio: [], newBusiness: null, accumulations: null };
        STATE.selection = { geometry: null, policyIds: [] };
        STATE.selectedPolicies = [];
        STATE.fullPortfolioResults = emptyResults();
        STATE.results = emptyResults();
        STATE.analysis = { parameters: null, lastRunAt: null, scenario: null };
        ConflagMap.clear();
        renderResults();
        setStatus("Données réinitialisées");
    }

    // =====================================================
    // EXPORT (same two sheets as original controller)
    // =====================================================
    function exportSelectedResults() {
        const clusters = STATE.results.clusters;
        if (!clusters.length) return setStatus("Aucun résultat à exporter.", true);
        if (typeof XLSX === "undefined") return setStatus("La bibliothèque Excel n'est pas chargée.", true);
        const portfolioById = new Map();
        for (const policy of STATE.selectedPolicies) {
            const id = String(policy.id_policy ?? "");
            if (id) portfolioById.set(id, policy);
        }
        const exportRows = [];
        clusters.forEach((cluster, clusterIndex) => {
            (Array.isArray(cluster.ids) ? cluster.ids : []).forEach((policyId, policyIndex) => {
                exportRows.push({
                    cluster_number: cluster.rank ?? clusterIndex + 1,
					// Status (Step 3 only)
					...(cluster.status
						? { status: cluster.status }
						: {}),

                    cluster_policy_position: policyIndex + 1,
                    cluster_center_lat: cluster.center_lat,
                    cluster_center_lon: cluster.center_lon,
                    cluster_nb_obs: cluster.nb_obs,
                    cluster_sum_si: cluster.sum_si,
                    cluster_dedup_mode: cluster.dedup_mode ?? "",
                    cluster_dedup_removed_points: cluster.dedup_removed_points ?? 0,
                    cluster_dedup_removed_si: cluster.dedup_removed_si ?? 0,
                    ...(portfolioById.get(String(policyId)) || {})
                });
            });
        });
        const worksheet = XLSX.utils.json_to_sheet(exportRows);
        worksheet["!cols"] = Object.keys(exportRows[0] || {}).map(column => ({
            wch: Math.min(Math.max(column.length + 2, 12), 35)
        }));
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Cercles");
        XLSX.utils.book_append_sheet(workbook,
            XLSX.utils.json_to_sheet(STATE.selectedPolicies), "Polices");
        XLSX.writeFile(workbook, `havoc_conflagration_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    function initResponsiveLayout() {
        const workspace = document.querySelector("#conflagWorkspace");
        const button = document.querySelector("#btnToggleConfig");
        if (!workspace || !button) return;
        if (window.innerWidth <= 900) workspace.classList.add("config-collapsed");
        button.addEventListener("click", () => {
            workspace.classList.toggle(window.innerWidth <= 900
                ? "config-mobile-open" : "config-collapsed");
            setTimeout(() => ConflagMap.invalidateSize(), 100);
        });
        window.addEventListener("resize", () => ConflagMap.invalidateSize());
    }

    function boot() {
        ConflagMap.init({
            onSelectionChange: handlePolygonSelection,
            onError: message => setStatus(message, true)
        });
        renderResults();
        initResponsiveLayout();
        document.querySelector("#portfolio-file")?.addEventListener("change", handleFileLoad);
        document.querySelector("#btnRun")?.addEventListener("click", runAnalysis);
        document.querySelector("#btnReset")?.addEventListener("click", resetAll);
        document.querySelector("#btnExportResults")?.addEventListener("click", exportSelectedResults);
    }

    boot();
})();
