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

    // ---------- Tourist spots ----------
    const sortSpots = {
        popularity: (a, b) => (b.rate || 0) - (a.rate || 0) || a.dist - b.dist,
        distance: (a, b) => a.dist - b.dist,
        name: (a, b) => a.name.localeCompare(b.name),
    };

    function prettyKind(kinds) {
        const first = (kinds || "").split(",")[0] || "place";
        return first.replace(/_/g, " ");
    }

    function renderSpots() {
        const text = spotName.value.trim().toLowerCase();
        const shown = spots
            .filter((s) => !text || s.name.toLowerCase().includes(text))
            .sort(sortSpots[spotSort.value]);

        spotsMsg.textContent = shown.length ? `${shown.length} spots shown.` : "No spots match.";
        spotsList.replaceChildren(...shown.map((s) => {
            const lat = Number(s.point && s.point.lat);
            const lon = Number(s.point && s.point.lon);
            const kids = [
                el("div", {},
                    el("strong", { text: s.name }),
                    el("div", { class: "muted small", text: `${prettyKind(s.kinds)} \u00b7 ${(s.dist / 1000).toFixed(1)} km from the capital \u00b7 popularity ${s.rate || 0}` })),
            ];
            const actions = el("div", { class: "card-actions" });
            if (/^[A-Za-z0-9_-]{1,40}$/.test(s.xid || "")) {
                actions.append(el("button", {
                    class: "btn btn-small btn-ghost", type: "button", text: "Reviews",
                    onclick: () => { target = { id: "spot:" + s.xid, name: s.name }; loadComments(); reviewsTitle.scrollIntoView({ behavior: "smooth" }); },
                }));
            }
            if (Number.isFinite(lat) && Number.isFinite(lon)) {
                actions.append(el("a", {
                    class: "btn btn-small btn-ghost", target: "_blank", rel: "noopener", text: "Map",
                    href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
                }));
            }
            kids.push(actions);
            return el("li", { class: "row" }, ...kids);
        }));
    }

    async function loadSpots() {
        const ll = country.capitalInfo && country.capitalInfo.latlng;
        if (!ll) {
            spotsMsg.textContent = "No coordinates are available for this country's capital.";
            spotForm.hidden = true;
            return;
        }
        spotsMsg.textContent = "Loading tourist spots...";
        spotsList.replaceChildren();
        try {
            const url = `${EXT_PLACES}/radius?radius=${encodeURIComponent(radiusSel.value)}&lon=${ll[1]}&lat=${ll[0]}` +
                `&kinds=${encodeURIComponent(kindSel.value)}&rate=1&format=json&limit=60`;
            const res = await fetch(url);
            if (!res.ok) throw new Error("status " + res.status);
            spots = (await res.json()).filter((s) => s && s.name);
        } catch (err) {
            spotsMsg.textContent = "Could not load tourist spots right now.";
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