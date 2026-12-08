// Export (CSV, TXT, KML) and import (CSV) helpers for the saved country list.
const STATUS_LABEL = { want: "Want to Visit", planning: "Planning", visited: "Visited" };
const STATUSES = Object.keys(STATUS_LABEL);
const LABEL_TO_STATUS = Object.fromEntries(
    Object.entries(STATUS_LABEL).map(([k, v]) => [v.toLowerCase(), k])
);
const HEADER = ["code", "name", "capital", "region", "lat", "lng", "status", "notes"];

// Control characters (except tab/newline) are not allowed in stored text or XML.
const cleanText = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");

// ---------- Export ----------

// Cells starting with = + - @ can run as formulas in Excel, so they get a leading '.
const csvText = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvNum = (v) => (typeof v === "number" ? String(v) : "");

function toCsv(items) {
    const rows = items.map((i) =>
        [
            csvText(i.code),
            csvText(i.name),
            csvText(i.capital),
            csvText(i.region),
            csvNum(i.lat),
            csvNum(i.lng),
            csvText(i.status),
            csvText(i.notes),
        ].join(",")
    );
    return [HEADER.join(","), ...rows].join("\r\n") + "\r\n";
}

function toTxt(items) {
    const lines = ["Wanderlist travel bucket list", ""];
    for (const status of STATUSES) {
        const group = items.filter((i) => i.status === status);
        lines.push(`${STATUS_LABEL[status]} (${group.length})`);
        for (const i of group) {
            lines.push(`  - ${i.name} (${i.code})${i.capital ? ", capital " + i.capital : ""}`);
            if (i.notes) lines.push(`      Notes: ${i.notes.replace(/\s+/g, " ")}`);
        }
        lines.push("");
    }
    return lines.join("\n");
}

const xml = (s) =>
    String(s == null ? "" : s).replace(/[<>&"']/g, (c) => ({
        "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;",
    }[c]));

// KML files can be imported into Google My Maps.
function toKml(items) {
    const marks = items
        .filter((i) => typeof i.lat === "number" && typeof i.lng === "number")
        .map((i) => {
            const desc = `${STATUS_LABEL[i.status] || i.status}${i.capital ? " - " + i.capital : ""}${i.notes ? "\n" + i.notes : ""}`;
            return (
                `  <Placemark>\n    <name>${xml(i.name)}</name>\n    <description>${xml(desc)}</description>\n` +
                `    <Point><coordinates>${i.lng},${i.lat},0</coordinates></Point>\n  </Placemark>`
            );
        })
        .join("\n");
    return (
        `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n` +
        `  <name>Wanderlist</name>\n${marks}\n</Document>\n</kml>\n`
    );
}

// ---------- Import ----------

function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQuotes) {
            if (c === '"') {
                if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
            } else cell += c;
        } else if (c === '"') inQuotes = true;
        else if (c === ",") { row.push(cell); cell = ""; }
        else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
        else if (c !== "\r") cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
}

// Every row is checked strictly; bad rows are skipped, never stored.
function parseImport(text, maxRows = 250) {
    const table = parseCsv(String(text).replace(/^\uFEFF/, ""));
    if (table.length < 2) return { error: "The file has no data rows." };

    const header = table[0].map((h) => h.trim().toLowerCase());
    const idx = Object.fromEntries(HEADER.map((h) => [h, header.indexOf(h)]));
    if (idx.code < 0 || idx.name < 0) {
        return { error: "The file needs at least 'code' and 'name' columns." };
    }

    const get = (row, key) => {
        const i = idx[key];
        let v = i >= 0 && row[i] != null ? row[i].trim() : "";
        if (v.startsWith("'")) v = v.slice(1);
        return cleanText(v);
    };
    const num = (v) => (v === "" ? null : Number(v));

    const rows = [];
    let skipped = 0;
    for (const row of table.slice(1, maxRows + 1)) {
        if (row.every((c) => c.trim() === "")) continue;
        const code = get(row, "code").toUpperCase();
        const name = get(row, "name");
        const rawStatus = (get(row, "status") || "want").toLowerCase();
        const status = STATUSES.includes(rawStatus) ? rawStatus : LABEL_TO_STATUS[rawStatus];
        const lat = num(get(row, "lat"));
        const lng = num(get(row, "lng"));
        const ok =
            /^[A-Z]{2}$/.test(code) &&
            name && name.length <= 100 &&
            status &&
            (lat === null || (Number.isFinite(lat) && Math.abs(lat) <= 90)) &&
            (lng === null || (Number.isFinite(lng) && Math.abs(lng) <= 180));
        if (!ok) { skipped++; continue; }
        rows.push({
            code, name, status, lat, lng,
            capital: get(row, "capital").slice(0, 100),
            region: get(row, "region").slice(0, 50),
            notes: get(row, "notes").slice(0, 500),
        });
    }
    if (table.length - 1 > maxRows) skipped += table.length - 1 - maxRows;
    return { rows, skipped };
}

module.exports = { STATUS_LABEL, STATUSES, cleanText, toCsv, toTxt, toKml, parseImport };