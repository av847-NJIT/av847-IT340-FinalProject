// My List page: view and edit saved countries, export the list, import a CSV.
renderNav("mylist");

(() => {
    if (!isLoggedIn()) {
        location.href = "login.html";
        return;
    }

    const tabsEl = document.getElementById("tabs");
    const itemsEl = document.getElementById("items");
    const msg = document.getElementById("list-msg");
    const ioMsg = document.getElementById("io-msg");
    const fileInput = document.getElementById("import-file");
    let items = [];
    let filter = "all";

    function say(node, text) { node.textContent = text; }

    function renderTabs() {
        const tabs = [["all", "All"], ...Object.entries(STATUS_LABEL)];
        tabsEl.replaceChildren(...tabs.map(([key, label]) => {
            const count = key === "all" ? items.length : items.filter((i) => i.status === key).length;
            const a = el("a", {
                href: "#", text: `${label} (${count})`,
                onclick: (e) => { e.preventDefault(); filter = key; render(); },
            });
            if (key === filter) a.setAttribute("aria-current", "true");
            return el("li", {}, a);
        }));
    }

    function row(item) {
        const select = statusSelect(item.status, "Status for " + item.name);
        const notes = el("textarea", { rows: "2", maxlength: "500", "aria-label": "Notes for " + item.name });
        notes.value = item.notes || "";
        const rowMsg = el("span", { class: "muted small", role: "status" });

        const patch = async (body, okText) => {
            try {
                const { item: updated } = await api("/list/" + item.code, { method: "PATCH", body: JSON.stringify(body) });
                Object.assign(item, updated);
                rowMsg.textContent = okText;
                renderTabs();
            } catch (err) { rowMsg.textContent = err.message; }
        };

        select.addEventListener("change", () => patch({ status: select.value }, "Status updated"));

        return el("li", { class: "row list-row" },
            el("div", { class: "list-main" },
                el("h3", {}, el("a", { href: "country.html?code=" + encodeURIComponent(item.code), text: item.name })),
                el("p", { class: "muted small", text: `${item.code} \u00b7 ${item.capital || "No capital"} \u00b7 ${item.region || "Unknown region"}` }),
                notes),
            el("div", { class: "card-actions" },
                select,
                el("button", { class: "btn btn-small", type: "button", text: "Save notes", onclick: () => patch({ notes: notes.value }, "Notes saved") }),
                el("button", {
                    class: "btn btn-small btn-ghost", type: "button", text: "Remove",
                    onclick: async () => {
                        try { await api("/list/" + item.code, { method: "DELETE" }); items = items.filter((i) => i !== item); render(); }
                        catch (err) { rowMsg.textContent = err.message; }
                    },
                }),
                rowMsg));
    }

    function render() {
        renderTabs();
        const shown = items.filter((i) => filter === "all" || i.status === filter);
        itemsEl.replaceChildren(...(shown.length ? shown.map(row)
            : [el("li", { class: "muted" }, "Nothing here yet. Find countries on the Explore page.")]));
    }

    async function load() {
        try {
            ({ items } = await api("/list"));
            say(msg, "");
            render();
        } catch (err) { say(msg, err.message); }
    }

    async function download(format) {
        try {
            const res = await fetch(`${API}/export?format=${format}`, { headers: { Authorization: "Bearer " + getToken() } });
            if (!res.ok) throw new Error("Export failed.");
            const url = URL.createObjectURL(await res.blob());
            const a = el("a", { href: url, download: "wanderlist." + format });
            document.body.append(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            say(ioMsg, "Exported wanderlist." + format);
        } catch (err) { say(ioMsg, err.message); }
    }

    document.querySelectorAll("[data-export]").forEach((b) =>
        b.addEventListener("click", () => download(b.dataset.export)));

    fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        if (!file) return;
        if (file.size > 150000) { say(ioMsg, "That file is too large (150 KB max)."); return; }
        try {
            const csv = await file.text();
            const r = await api("/import", { method: "POST", body: JSON.stringify({ csv }) });
            say(ioMsg, `Imported ${r.imported} countries. Skipped ${r.skipped} invalid rows.`);
            load();
        } catch (err) { say(ioMsg, err.message); }
        fileInput.value = "";
    });

    load();
})();