// Country page: details, tourist spots (filter + sort), and reviews.
renderNav("explore");

(() => {
    const code = (new URLSearchParams(location.search).get("code") || "").toUpperCase();
    const header = document.getElementById("country");
    if (!/^[A-Z]{2}$/.test(code)) {
        header.textContent = "No country selected. Go back to Explore and choose one.";
        return;
    }

    const spotForm = document.getElementById("spot-form");
    const kindSel = document.getElementById("kind");
    const radiusSel = document.getElementById("radius");
    const spotSort = document.getElementById("spot-sort");
    const spotName = document.getElementById("spot-name");
    const spotsMsg = document.getElementById("spots-msg");
    const spotsList = document.getElementById("spots");
    const reviewsTitle = document.getElementById("reviews-title");
    const commentList = document.getElementById("comments");
    const commentForm = document.getElementById("comment-form");
    const commentMsg = document.getElementById("comment-msg");

    let country = null;
    let spots = [];
    let target = { id: "country:" + code, name: "" };

    // ---------- Country details ----------
    function renderCountry() {
        const langs = Object.values(country.languages || {}).join(", ") || "Unknown";
        const money = Object.values(country.currencies || {}).map((m) => m.name).join(", ") || "Unknown";
        const select = statusSelect("want", "Save as");
        const msg = el("span", { class: "muted small", role: "status" });
        const fact = (k, v) => [el("dt", { text: k }), el("dd", { text: v })];

        document.title = country.name.common + " - Wanderlist";
        header.replaceChildren(
            flagImg(country),
            el("div", {},
                el("h1", { text: country.name.common }),
                el("dl", { class: "facts" },
                    ...fact("Capital", (country.capital && country.capital[0]) || "None"),
                    ...fact("Region", [country.region, country.subregion].filter(Boolean).join(" / ")),
                    ...fact("Population", (country.population || 0).toLocaleString()),
                    ...fact("Languages", langs),
                    ...fact("Currency", money)
                ),
                el("div", { class: "card-actions" }, select,
                    el("button", {
                        class: "btn btn-small", type: "button", text: "Save to my list",
                        onclick: async () => {
                            try { if (await saveToList(country, select.value)) msg.textContent = "Saved"; }
                            catch (err) { msg.textContent = err.message; }
                        },
                    }), msg)
            )
        );
    }

    // ---------- Tourist spots (OpenStreetMap data through the Overpass API) ----------
    const HISTORIC = '["historic"~"^(castle|monument|memorial|ruins|archaeological_site|fort)$"]';
    const KIND_FILTERS = {
        all: ['["tourism"~"^(attraction|museum|gallery|viewpoint|zoo|theme_park)$"]', HISTORIC],
        museums: ['["tourism"~"^(museum|gallery)$"]'],
        attractions: ['["tourism"="attraction"]'],
        viewpoints: ['["tourism"="viewpoint"]'],
        zoos: ['["tourism"~"^(zoo|theme_park)$"]'],
        historic: [HISTORIC],
    };

    function buildQuery(kind, radius, lat, lon) {
        const filters = KIND_FILTERS[kind] || KIND_FILTERS.all;
        const around = `(around:${Number(radius)},${lat},${lon})`;
        const parts = filters.map((f) => `nwr${f}["name"]${around};`).join("");
        return `[out:json][timeout:25];(${parts});out center 80;`;
    }

    function distanceM(lat1, lon1, lat2, lon2) {
        const rad = (d) => (d * Math.PI) / 180;
        const dLat = rad(lat2 - lat1);
        const dLon = rad(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
        return 2 * 6371000 * Math.asin(Math.sqrt(a));
    }

    // Turns one OpenStreetMap element into the simple object the page uses
    function toSpot(item, origin) {
        const tags = item.tags || {};
        const lat = typeof item.lat === "number" ? item.lat : item.center && item.center.lat;
        const lon = typeof item.lon === "number" ? item.lon : item.center && item.center.lon;
        if (!tags.name || typeof lat !== "number" || typeof lon !== "number") return null;
        return {
            xid: String(item.type || "x")[0] + item.id, // e.g. "n123", "w456"
            name: tags.name,
            kind: tags.tourism || tags.historic || "place",
            wellKnown: Boolean(tags.wikipedia || tags.wikidata),
            lat, lon,
            dist: distanceM(origin[0], origin[1], lat, lon),
        };
    }

    const sortSpots = {
        known: (a, b) => Number(b.wellKnown) - Number(a.wellKnown) || a.dist - b.dist,
        distance: (a, b) => a.dist - b.dist,
        name: (a, b) => a.name.localeCompare(b.name),
    };

    const prettyKind = (kind) => String(kind).replace(/_/g, " ");

    function renderSpots() {
        const text = spotName.value.trim().toLowerCase();
        const shown = spots
            .filter((s) => !text || s.name.toLowerCase().includes(text))
            .sort(sortSpots[spotSort.value]);

        spotsMsg.textContent = shown.length ? `${shown.length} spots shown.` : "No spots match.";
        spotsList.replaceChildren(...shown.map((s) => {
            const info = el("div", {},
                el("strong", { text: s.name }),
                el("div", { class: "muted small", text: `${prettyKind(s.kind)} \u00b7 ${(s.dist / 1000).toFixed(1)} km from the capital${s.wellKnown ? " \u00b7 well known" : ""}` }));
            const actions = el("div", { class: "card-actions" });
            if (/^[A-Za-z0-9_-]{1,40}$/.test(s.xid)) {
                actions.append(el("button", {
                    class: "btn btn-small btn-ghost", type: "button", text: "Reviews",
                    onclick: () => { target = { id: "spot:" + s.xid, name: s.name }; loadComments(); reviewsTitle.scrollIntoView({ behavior: "smooth" }); },
                }));
            }
            actions.append(el("a", {
                class: "btn btn-small btn-ghost", target: "_blank", rel: "noopener", text: "Map",
                href: `https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lon}#map=16/${s.lat}/${s.lon}`,
            }));
            return el("li", { class: "row" }, info, actions);
        }));
    }

    async function loadSpots() {
        const ll = country.capitalInfo && country.capitalInfo.latlng;
        if (!ll) {
            spotsMsg.textContent = "No coordinates are available for this country's capital.";
            spotForm.hidden = true;
            return;
        }
        spotsMsg.textContent = "Loading tourist spots (this can take a few seconds)...";
        spotsList.replaceChildren();
        try {
            const query = buildQuery(kindSel.value, radiusSel.value, Number(ll[0]), Number(ll[1]));
            const res = await fetch(`${EXT_PLACES}?data=${encodeURIComponent(query)}`);
            if (!res.ok) throw new Error("status " + res.status);
            const data = await res.json();
            const unique = new Map();
            for (const item of data.elements || []) {
                const spot = toSpot(item, ll);
                if (spot && !unique.has(spot.name + "|" + spot.kind)) unique.set(spot.name + "|" + spot.kind, spot);
            }
            spots = [...unique.values()];
        } catch (err) {
            spotsMsg.textContent = "The map data service is busy or unreachable. Try again in a moment.";
            return;
        }
        renderSpots();
    }

    // ---------- Reviews ----------
    async function loadComments() {
        reviewsTitle.textContent = "Reviews: " + target.name;
        commentMsg.textContent = "";
        if (!isLoggedIn()) {
            commentForm.hidden = true;
            commentList.replaceChildren(el("li", { class: "muted" }, "Log in to read and write reviews. ",
                el("a", { href: "login.html", text: "Log in" })));
            return;
        }
        commentForm.hidden = false;
        try {
            const { comments } = await api("/comments?target=" + encodeURIComponent(target.id));
            commentList.replaceChildren(...(comments.length ? comments.map((c) => {
                const mine = c.username === getUsername();
                return el("li", { class: "row comment" },
                    el("div", {},
                        el("strong", { text: c.username }),
                        el("span", { class: "stars", "aria-label": c.rating + " out of 5", text: " " + stars(c.rating) }),
                        el("span", { class: "muted small", text: " \u00b7 " + new Date(c.createdAt).toLocaleDateString() }),
                        el("p", { text: c.text })),
                    mine ? el("button", {
                        class: "btn btn-small btn-ghost", type: "button", text: "Delete",
                        onclick: async () => { try { await api("/comments/" + c._id, { method: "DELETE" }); loadComments(); } catch (err) { commentMsg.textContent = err.message; } },
                    }) : null);
            }) : [el("li", { class: "muted" }, "No reviews yet. Be the first.")]));
        } catch (err) {
            commentList.replaceChildren(el("li", { class: "muted", text: err.message }));
        }
    }

    commentForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const rating = Number(document.getElementById("rating").value);
        const textEl = document.getElementById("comment-text");
        try {
            await api("/comments", {
                method: "POST",
                body: JSON.stringify({ target: target.id, targetName: target.name, rating, text: textEl.value }),
            });
            textEl.value = "";
            loadComments();
        } catch (err) {
            commentMsg.textContent = err.message;
        }
    });

    spotForm.addEventListener("submit", (e) => { e.preventDefault(); loadSpots(); });
    spotSort.addEventListener("change", renderSpots);
    spotName.addEventListener("input", renderSpots);
    document.getElementById("country-reviews").addEventListener("click", () => {
        target = { id: "country:" + code, name: country.name.common };
        loadComments();
    });

    (async () => {
        try {
            const res = await fetch(`${EXT_COUNTRIES}/alpha/${code}?fields=${COUNTRY_FIELDS}`);
            if (!res.ok) throw new Error("status " + res.status);
            const data = await res.json();
            country = Array.isArray(data) ? data[0] : data;
        } catch (err) {
            header.textContent = "Could not load this country. Try again in a moment.";
            return;
        }
        target.name = country.name.common;
        renderCountry();
        loadSpots();
        loadComments();
    })();
})();