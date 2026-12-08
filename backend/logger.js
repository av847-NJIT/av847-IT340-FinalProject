// Custom application log: one JSON object per line.
// Every entry is also printed to stdout, so it lands in the system journal too.
const fs = require("fs");
const path = require("path");

const LOG_FILE = process.env.LOG_FILE || "/var/log/wanderlist/app.log";
// Safety net: never let these field names reach the log, whatever the caller passes.
const BLOCKED = /password$|token|secret/i;

let stream = null;
try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    stream = fs.createWriteStream(LOG_FILE, { flags: "a" });
    stream.on("error", (err) => {
        console.error("Log file error:", err.message);
        stream = null;
    });
} catch (err) {
    console.error(`Cannot open ${LOG_FILE}: ${err.message}. Logging to the journal only.`);
}

function log(event, fields = {}, level = "info") {
    const safe = {};
    for (const [k, v] of Object.entries(fields)) {
        if (!BLOCKED.test(k)) safe[k] = v;
    }
    const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...safe });
    if (stream) stream.write(line + "\n");
    console.log(line);
}

module.exports = { log };