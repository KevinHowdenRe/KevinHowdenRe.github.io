(() => {
    "use strict";

    // =====================================================
    // NEW CONFLAGRATION ANALYSIS (STEP 3)
    // Compare newly calculated circles with historic accumulation members.
    // This module does not calculate circles or modify the map.
    // =====================================================

    function getId(row) {
        const value = row?.id_policy ?? row?.policy_id;
        return value === null || value === undefined || String(value).trim() === ""
            ? null : String(value).trim();
    }

    function getClusterIds(cluster) {
        // ConflagGrid / conflag.js output: cluster.ids is the list of member IDs.
        if (!Array.isArray(cluster?.ids)) {
            throw new Error("Chaque cercle calculé doit contenir un tableau 'ids'.");
        }
        return [...new Set(cluster.ids.map(id => String(id).trim()).filter(Boolean))];
    }

    function readHistoricAccumulations(rows) {
        if (!Array.isArray(rows)) {
            throw new Error("L'onglet accumulations doit être un tableau de lignes.");
        }
        // The previous export's 'Cercles' sheet contains one row per member
        // with cluster_number and id_policy. Other columns are preserved upstream.
        const ids = new Set();
        const clusterByPolicy = new Map();
        const clusterMembers = new Map();

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const id = getId(row);
            if (!id) {
                throw new Error(`accumulations : id_policy manquant à la ligne ${i + 2}.`);
            }
            ids.add(id);
            const clusterNumber = row.cluster_number ?? row.rank ?? null;
            if (clusterNumber !== null && String(clusterNumber).trim() !== "") {
                const clusterId = String(clusterNumber).trim();
                if (!clusterByPolicy.has(id)) clusterByPolicy.set(id, new Set());
                clusterByPolicy.get(id).add(clusterId);
                if (!clusterMembers.has(clusterId)) clusterMembers.set(clusterId, new Set());
                clusterMembers.get(clusterId).add(id);
            }
        }
        return { ids, clusterByPolicy, clusterMembers };
    }

    /**
     * Analyze Step 2 circles against the historic 'accumulations' worksheet.
     *
     * @param {Array<object>} clusters - Calculated circles with an `ids` array.
     * @param {Array<object>} newBusiness - New policies with id_policy/policy_id.
     * @param {Array<object>} accumulations - Historical export, one row per
     *   member policy, with id_policy/policy_id and optional cluster_number.
     * @returns {{circles: Array<object>, relevantCircles: Array<object>, summary: object}}
     */
    function analyze(clusters, newBusiness, accumulations) {
        if (!Array.isArray(clusters) || !Array.isArray(newBusiness)) {
            throw new Error("clusters et newBusiness doivent être des tableaux.");
        }
        const newIds = new Set();
        for (let i = 0; i < newBusiness.length; i++) {
            const id = getId(newBusiness[i]);
            if (!id) throw new Error(`new_business : id_policy manquant à la ligne ${i + 2}.`);
            if (newIds.has(id)) throw new Error(`new_business : identifiant dupliqué : ${id}`);
            newIds.add(id);
        }
        const historic = readHistoricAccumulations(accumulations);
        const overlap = [...newIds].find(id => historic.ids.has(id));
        if (overlap) {
            throw new Error(`Identifiant présent dans new_business et accumulations : ${overlap}`);
        }

        const circles = clusters.map((cluster, index) => {
            const memberIds = getClusterIds(cluster);
            const newPolicyIds = memberIds.filter(id => newIds.has(id));
            const historicPolicyIds = memberIds.filter(id => historic.ids.has(id));
            const historicClusterIds = [...new Set(historicPolicyIds.flatMap(id =>
                [...(historic.clusterByPolicy.get(id) ?? [])]
            ))].sort();
            const containsNewBusiness = newPolicyIds.length > 0;
            const hasHistoricMembers = historicPolicyIds.length > 0;
            const status = !containsNewBusiness
                ? "NO_NEW_BUSINESS"
                : hasHistoricMembers
                    ? "EXISTING_ACCUMULATION_MEMBERS"
                    : "ENTIRELY_NEW";

            return {
                ...cluster,
                rank: cluster.rank ?? index + 1,
                containsNewBusiness,
                newPolicyIds,
                newPolicyCount: newPolicyIds.length,
                historicPolicyIds,
                historicPolicyCount: historicPolicyIds.length,
                historicClusterIds,
                status
            };
        });
        const relevantCircles = circles.filter(circle => circle.containsNewBusiness);
        const matchedNewIds = new Set(relevantCircles.flatMap(circle => circle.newPolicyIds));
        return {
            circles,
            relevantCircles,
            summary: {
                totalCircles: circles.length,
                circlesWithNewBusiness: relevantCircles.length,
                entirelyNewCircles: relevantCircles.filter(c => c.status === "ENTIRELY_NEW").length,
                circlesWithHistoricMembers: relevantCircles.filter(c => c.status === "EXISTING_ACCUMULATION_MEMBERS").length,
                circlesWithoutNewBusiness: circles.length - relevantCircles.length,
                totalNewPolicies: newIds.size,
                newPoliciesInCircles: matchedNewIds.size,
                newPoliciesOutsideCircles: newIds.size - matchedNewIds.size
            }
        };
    }

    window.NewConflagAnalysis = { analyze };
})();
