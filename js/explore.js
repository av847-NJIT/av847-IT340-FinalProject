// Explore page: search countries by name, filter by region, sort the results.
renderNav("explore");

(() => {
    const form = document.getElementById("search-form");
    const qInput = document.getElementById("q");
    const regionSel = document.getElementById("region");
    const sortSel = document.getElementById("sort");
    const results = document.getElementById("results");
    const statusEl = document.getElementById("status");
    const moreBtn = document.getElementById("more");
    const PAGE = 24;
    let list = [];
    let shown = 0;

    const sorters = {
        "name-asc": (a, b) => a.name.common.localeCompare(b.name.common),
        "name-desc": (a, b) => b.name.common.localeCompare(a.name.common),
        "pop-desc": (a, b) => b.population - a.population,
        "pop-asc": (a, b) => a.population - b.population,
    };

    async function load(q, region) {
        let url;
        if (q) url = `${EXT_COUNTRIES}/name/${encodeURIComponent(q)}?fields=${COUNTRY_FIELDS}`;
        else if (region) url = `${EXT_COUNTRIES}/region/${encodeURIComponent(region)}?fields=${COUNTRY_FIELDS}`;
        else url = `${EXT_COUNTRIES}/all?fields=${COUNTRY_FIELDS}`;

        const res = await fetch(url);
        if (res.status === 404) return [];
        if (!res.ok) throw new Error("Country service error " + res.status);
        let data = await res.json();
        if (q && region) data = data.filter((c) => c.region === region);
        return data;
    }

    function card(c) {
        const select = statusSelect("want", "Save " + c.name.common + " as");
        const msg = el("span", { class: "muted small", role: "status" });
        const save = el("button", {
            class: "btn btn-small", type: "button", text: "Save",
            onclick: async () => {
                try {
                    if (await saveToList(c, select.value)) msg.textContent = "Saved";
                } catch (err) {
                    msg.textContent = err.message;
                }
            },
        });
        return el("li", { class: "country-card" },
            flagImg(c),
            el("div", { class: "country-body" },
                el("h3", {}, el("a", { href: "country.html?code=" + encodeURIComponent(c.cca2), text: c.name.common })),
                el("p", { class: "muted small", text: `${(c.capital && c.capital[0]) || "No capital"} \u00b7 ${c.region || "Unknown region"}` }),
                el("p", { class: "muted small", text: "Population: " + (c.population || 0).toLocaleString() }),
                el("div", { class: "card-actions" }, select, save, msg)
            )
        );
    }

    function renderMore() {
        list.slice(shown, shown + PAGE).forEach((c) => results.append(card(c)));
        shown = Math.min(shown + PAGE, list.length);
        moreBtn.hidden = shown >= list.length;
    }

    async function run() {
        statusEl.textContent = "Searching...";
        results.replaceChildren();
        moreBtn.hidden = true;
        try {
            list = await load(qInput.value.trim(), regionSel.value);
        } catch (err) {
            statusEl.textContent = "Could not reach the country service. Try again in a moment.";
            return;
        }
        list.sort(sorters[sortSel.value]);
        shown = 0;
        statusEl.textContent = list.length ? `${list.length} countries found.` : "No countries found.";
        renderMore();
    }

    form.addEventListener("submit", (e) => { e.preventDefault(); run(); });
    regionSel.addEventListener("change", run);
    sortSel.addEventListener("change", () => { list.sort(sorters[sortSel.value]); results.replaceChildren(); shown = 0; renderMore(); });
    moreBtn.addEventListener("click", renderMore);
    run();
})();