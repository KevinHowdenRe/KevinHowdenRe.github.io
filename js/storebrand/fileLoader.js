(() => {

    "use strict";


    // =====================================================
    // FILE LOADER
    // =====================================================

    async function load(file, options = {}) {
        if (!file) {
            throw new Error("Aucun fichier sélectionné.");
        }


        const extension = file.name
            .split(".")
            .pop()
            .toLowerCase();


        let data;


        switch (extension) {

            case "csv":
                data = await loadCSV(file);
                break;

            case "xlsx":
            case "xls":
                data = await loadExcel(file);
                break;

            default:
                throw new Error(
                    "Format non supporté. Utilisez un fichier CSV ou Excel."
                );

        }


        if (!data.length) {
            throw new Error("Le fichier ne contient aucune donnée.");
        }


        validateColumns(
            data,
            options.requiredColumns || []
        );

        return {
            data,
            fileName: file.name,
            fileType: extension
        };

    }


    // =====================================================
    // CSV
    // =====================================================

    function loadCSV(file) {

        return new Promise((resolve, reject) => {

            Papa.parse(file, {

                header: true,

                skipEmptyLines: true,

                dynamicTyping: true,

                complete: (results) => {

                    if (results.errors.length) {

                        reject(
                            new Error(
                                results.errors[0].message
                            )
                        );

                        return;

                    }


                    resolve(results.data);

                },

                error: (error) => {
                    reject(error);
                }

            });

        });

    }


    // =====================================================
    // EXCEL
    // =====================================================

    async function loadExcel(file) {

        const buffer =
            await file.arrayBuffer();


        const workbook =
            XLSX.read(buffer, {
                type: "array"
            });


        const firstSheet =
            workbook.SheetNames[0];


        const worksheet =
            workbook.Sheets[firstSheet];


        return XLSX.utils.sheet_to_json(
            worksheet,
            {
                defval: null
            }
        );

    }
	// =====================================================
	// MULTI-SHEET EXCEL
	// =====================================================
	async function loadWorkbook(file) {
		if (!file) {
			throw new Error("Aucun fichier sélectionné.");
		}

		const buffer = await file.arrayBuffer();
		const workbook = XLSX.read(buffer, { type: "array" });

		function getSheet(name) {
			const worksheet = workbook.Sheets[name];

			if (!worksheet) return null;

			const data = XLSX.utils.sheet_to_json(worksheet, {
				defval: null
			});

			return data.map(row => ({
				...row,
				...(row.id_policy == null && row.policy_id != null
					? { id_policy: row.policy_id }
					: {})
			}));
		}

		const portfolio = getSheet("Portfolio");

		if (!portfolio?.length) {
			throw new Error("L'onglet Portfolio est obligatoire et ne peut pas être vide.");
		}

		return {
			portfolio,
			newBusiness: getSheet("new_business"),
			accumulations: getSheet("accumulations")
		};
	}

    // =====================================================
    // VALIDATION
    // =====================================================

    function validateColumns(data, requiredColumns) {

        if (!requiredColumns.length) {
            return;
        }


        const columns =
            Object.keys(data[0]);


        const missingColumns =
            requiredColumns.filter(
                column => !columns.includes(column)
            );


        if (missingColumns.length) {

            throw new Error(
                "Colonne(s) manquante(s) : " +
                missingColumns.join(", ")
            );

        }

    }


    // =====================================================
    // PUBLIC API
    // =====================================================

    window.FileLoader = {
        load,
		loadWorkbook
    };

})();