// Shared helpers for the Explore, Country, and My List pages.
// All page text is inserted with textContent (never innerHTML), so user input cannot inject HTML.
const API = "/api";
const EXT_PLACES = "/external/places"; // nginx on the FE forwards this to the Overpass API (OpenStreetMap)
const COUNTRIES_URL = "data/countries.json"; // static country list served from this site

// Loads the country list once and keeps it for the whole visit
let countriesCache = null;
async function loadCountries() {
    if (!countriesCache) {
        const res = await fetch(COUNTRIES_URL);
        if (!res.ok) throw new Error("Country list error " + res.status);
        countriesCache = await res.json();
    }
    return countriesCache;
}

// Lower-case and strip accents so "cote" matches "Cote d'Ivoire"
const norm = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const popText = (n) => (n ? n.toLocaleString() : "Unknown");
const STATUS_LABEL = { want: "Want to Visit", planning: "Planning", visited: "Visited" };

const getToken = () => localStorage.getItem("token");
const getUsername = () => localStorage.getItem("username");
const isLoggedIn = () => Boolean(getToken() && getUsername());

function clearSession() {
    localStorage.removeItem("token");
    localStorage.removeItem("username");
}

function logout() {
    clearSession();
    location.href = "index.html";
}

function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) node.append(kid);
    return node;
}

// Calls the back-end API. Sends the login token and returns parsed JSON.
async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body) headers["Content-Type"] = "application/json";
    if (getToken()) headers.Authorization = "Bearer " + getToken();
    const res = await fetch(API + path, { ...options, headers });
    if (res.status === 401 && getToken()) {
        clearSession();
        location.href = "login.html";
        throw new Error("Please log in again.");
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Something went wrong.");
    return json;
}

function renderNav(active) {
    const ul = document.querySelector(".nav-links");
    if (!ul) return;
    const link = (href, text, key) => {
        const a = el("a", { href, text });
        if (key === active) a.setAttribute("aria-current", "page");
        return el("li", {}, a);
    };
    const items = [link("index.html", "Explore", "explore")];
    if (isLoggedIn()) {
        items.push(link("mylist.html", "My List", "mylist"));
        items.push(el("li", {}, el("span", { class: "nav-user", text: "Hi, " + getUsername() })));
        items.push(
            el("li", {}, el("a", {
                href: "#", text: "Log out",
                onclick: (e) => { e.preventDefault(); logout(); },
            }))
        );
    } else {
        items.push(link("login.html", "Log in", "login"));
        items.push(link("register.html", "Register", "register"));
    }
    ul.replaceChildren(...items);
}

function flagImg(c) {
    const src = c.flags && c.flags.png;
    if (!src || !src.startsWith("https://")) return el("div", { class: "flag flag-empty" });
    return el("img", {
        class: "flag", src, loading: "lazy",
        alt: (c.flags && c.flags.alt) || "Flag of " + c.name.common,
    });
}

function statusSelect(value = "want", label = "Status") {
    const s = el("select", { "aria-label": label },
        ...Object.entries(STATUS_LABEL).map(([k, v]) => el("option", { value: k, text: v })));
    s.value = value;
    return s;
}

function countryPayload(c, status) {
    const ll = c.capitalInfo && c.capitalInfo.latlng;
    return {
        code: c.cca2,
        name: c.name.common,
        capital: (c.capital && c.capital[0]) || "",
        region: c.region || "",
        lat: ll ? ll[0] : null,
        lng: ll ? ll[1] : null,
        status,
    };
}

async function saveToList(c, status) {
    if (!isLoggedIn()) {
        location.href = "login.html";
        return false;
    }
    await api("/list", { method: "POST", body: JSON.stringify(countryPayload(c, status)) });
    return true;
}

function stars(n) {
    return "\u2605".repeat(n) + "\u2606".repeat(5 - n);
}