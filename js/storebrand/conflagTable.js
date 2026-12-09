(() => {
    "use strict";

    // =====================================================
    // CONFLAG TABLE - PRESENTATION ONLY
    // =====================================================
    const currencyFormatter = new Intl.NumberFormat("fr-FR", {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0
    });

    function formatSI(value) {
        if (value === null || value === undefined || value === "") return "—";
        const number = Number(value);
        return Number.isFinite(number) ? currencyFormatter.format(number) : "—";
    }

    function formatInteger(value) {
        if (value === null || value === undefined || value === "") return "—";
        const number = Number(value);
        return Number.isFinite(number)
            ? number.toLocaleString("fr-FR", { maximumFractionDigits: 0 })
            : "—";
    }

    function formatCoordinate(value) {
        if (value === null || value === undefined || value === "") return "—";
        const number = Number(value);
        return Number.isFinite(number) ? number.toFixed(5) : "—";
    }

    function updateExportButton(hasResults) {
        const button = document.querySelector("#btnExportResults");
        if (button) button.disabled = !hasResults;
    }

    function render(clusters = [], options = {}) {
        const tbody = document.querySelector("#resultsTableBody");
        const resultCount = document.querySelector("#resultCount");
        if (!tbody) return;

        const rows = Array.isArray(clusters) ? clusters : [];
		const showStatus = rows.some(cluster => cluster.status != null);
		const table = tbody.closest("table");
		const headerRow = table?.querySelector("thead tr");

		if (headerRow) {
			headerRow.querySelector(".status-column")?.remove();

			if (showStatus) {
				const th = document.createElement("th");
				th.className = "status-column";
				th.textContent = "Status";
				headerRow.appendChild(th);
			}
}
        const onClusterClick = options.onClusterClick;
        tbody.replaceChildren();

        if (!rows.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = showStatus ? 8 : 7;
            cell.className = "text-secondary";
            cell.textContent = "Aucun résultat à afficher.";
            row.appendChild(cell);
            tbody.appendChild(row);
        } else {
            for (const cluster of rows) {
				
                const row = document.createElement("tr");
                row.dataset.rank = String(cluster.rank ?? "");
                const values = [
                    formatInteger(cluster.rank),
                    formatSI(cluster.sum_si),
                    formatInteger(cluster.nb_obs),
                    formatInteger(cluster.dedup_removed_points),
                    formatSI(cluster.dedup_removed_si),
                    formatCoordinate(cluster.center_lat),
                    formatCoordinate(cluster.center_lon)
                ];
                for (const value of values) {
                    const cell = document.createElement("td");
                    cell.textContent = value;
                    row.appendChild(cell);
                }
				if (showStatus) {
					const cell = document.createElement("td");

					const labels = {
						NO_NEW_BUSINESS: "No new business",
						EXISTING_ACCUMULATION_MEMBERS: "Existing accumulation",
						ENTIRELY_NEW: "Entirely new"
					};

					cell.textContent = labels[cluster.status] ?? "—";

					row.appendChild(cell);
				}

                if (typeof onClusterClick === "function") {
                    row.style.cursor = "pointer";
                    row.addEventListener("click", () => onClusterClick(cluster));
                }
                tbody.appendChild(row);
            }
        }

        if (resultCount) {
            resultCount.textContent = `${rows.length.toLocaleString("fr-FR")} conflagration${rows.length > 1 ? "s" : ""}`;
        }
        updateExportButton(rows.length > 0);
    }

    window.ConflagTable = { render };
})();
