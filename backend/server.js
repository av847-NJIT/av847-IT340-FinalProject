// Wanderlist back-end API (Milestone 3)
// Features: register, login with MFA (TOTP), saved country lists, reviews,
// CSV/TXT/KML export, CSV import, custom application logging.
const express = require("express");
const mongoose = require("mongoose");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { generateSecret, verifyTotp, otpauthUrl } = require("./totp");
const { log } = require("./logger");
const { STATUSES, cleanText, toCsv, toTxt, toKml, parseImport } = require("./listformats");

if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
    console.error("Missing MONGO_URI or JWT_SECRET. Check your .env file.");
    process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET;

const app = express();
app.use(express.json({ limit: "200kb" })); // large enough for a CSV import

mongoose
    .connect(process.env.MONGO_URI)
    .then(() => console.log("MongoDB connected"))
    .catch((err) => {
        console.error("MongoDB connection failed:", err.message);
        process.exit(1);
    });

// ---------------------------------------------------------------- Models

const User = mongoose.model(
    "User",
    new mongoose.Schema({
        username: { type: String, required: true, unique: true },
        email: { type: String, required: true, unique: true },
        passwordHash: { type: String, required: true },
        mfaEnabled: { type: Boolean, default: false },
        mfaSecret: { type: String },
        mfaLastStep: { type: Number, default: 0 }, // blocks reusing a code
        createdAt: { type: Date, default: Date.now },
    })
);

const listSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    code: { type: String, required: true },
    name: { type: String, required: true },
    capital: { type: String, default: "" },
    region: { type: String, default: "" },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    status: { type: String, enum: STATUSES, default: "want" },
    notes: { type: String, default: "" },
    createdAt: { type: Date, default: Date.now },
});
listSchema.index({ user: 1, code: 1 }, { unique: true });
const ListItem = mongoose.model("ListItem", listSchema);

const Comment = mongoose.model(
    "Comment",
    new mongoose.Schema({
        target: { type: String, required: true, index: true }, // "country:JP" or "spot:N123"
        targetName: { type: String, default: "" },
        user: { type: mongoose.Schema.Types.ObjectId, required: true },
        username: { type: String, required: true },
        rating: { type: Number, required: true, min: 1, max: 5 },
        text: { type: String, required: true },
        createdAt: { type: Date, default: Date.now },
    })
);

// ---------------------------------------------------------------- Helpers

const isString = (v) => typeof v === "string";
const clientIp = (req) => req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown";
const clean = (s, n = 40) => cleanText(String(s)).replace(/\s+/g, " ").slice(0, n);
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

const codeOk = (v) => isString(v) && /^[A-Za-z]{2}$/.test(v);
const targetOk = (v) => isString(v) && /^(country|spot):[A-Za-z0-9_-]{1,40}$/.test(v);

// Password hashing: salted scrypt, stored as "salt:hash"
const hashPassword = (password) =>
    new Promise((resolve, reject) => {
        const salt = crypto.randomBytes(16).toString("hex");
        crypto.scrypt(password, salt, 64, (err, key) =>
            err ? reject(err) : resolve(`${salt}:${key.toString("hex")}`)
        );
    });

const verifyPassword = (password, stored) =>
    new Promise((resolve, reject) => {
        const [salt, hash] = stored.split(":");
        crypto.scrypt(password, salt, 64, (err, key) =>
            err ? reject(err) : resolve(crypto.timingSafeEqual(Buffer.from(hash, "hex"), key))
        );
    });

// Tiny in-memory limiter: 5 failures per key per 10 minutes
const failures = new Map();
const recent = (key) => {
    const now = Date.now();
    const list = (failures.get(key) || []).filter((t) => now - t < 10 * 60 * 1000);
    failures.set(key, list);
    return list;
};
const tooMany = (key) => recent(key).length >= 5;
const recordFailure = (key) => recent(key).push(Date.now());

const accessToken = (user) =>
    jwt.sign({ sub: user._id, username: user.username, purpose: "access" }, JWT_SECRET, { expiresIn: "1h" });

// Short-lived token that proves the password step passed; only good for MFA calls
const pendingToken = (user) =>
    jwt.sign({ sub: user._id, purpose: "mfa" }, JWT_SECRET, { expiresIn: "5m" });

function readPending(token) {
    try {
        const p = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
        return p.purpose === "mfa" ? p.sub : null;
    } catch {
        return null;
    }
}

function auth(req, res, next) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    try {
        const p = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
        if (p.purpose !== "access") throw new Error("wrong token type");
        req.user = { id: p.sub, username: p.username };
        next();
    } catch {
        log("AUTH_REJECTED", { path: req.path, ip: clientIp(req) }, "warn");
        res.status(401).json({ error: "Please log in." });
    }
}

// ---------------------------------------------------------------- Auth

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

app.post("/api/register", wrap(async (req, res) => {
    const { username, email, password } = req.body || {};
    const ip = clientIp(req);
    const reject = (reason, msg) => {
        log("REGISTER_REJECTED", { reason, ip }, "warn");
        return res.status(400).json({ error: msg });
    };

    if (![username, email, password].every(isString)) return reject("bad_types", "Invalid input.");
    if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) return reject("bad_username", "Username must be 3-30 letters, numbers, or underscores.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reject("bad_email", "Invalid email.");
    if (password.length < 8 || password.length > 128) return reject("bad_password_length", "Password must be 8-128 characters.");

    try {
        const passwordHash = await hashPassword(password);
        await User.create({ username, email: email.toLowerCase(), passwordHash });
        // The password itself is never logged, only proof that it was hashed.
        log("REGISTER_SUCCESS", {
            user: username, ip, pwAlgo: "scrypt", pwHashPrefix: passwordHash.split(":")[1].slice(0, 12),
        });
        res.status(201).json({ message: "Account created." });
    } catch (err) {
        if (err.code === 11000) {
            log("REGISTER_REJECTED", { reason: "duplicate", ip }, "warn");
            return res.status(409).json({ error: "Username or email already in use." });
        }
        throw err;
    }
}));

// Step 1: password. Never returns a full access token on its own.
app.post("/api/login", wrap(async (req, res) => {
    const { username, password } = req.body || {};
    const ip = clientIp(req);
    if (![username, password].every(isString)) return res.status(400).json({ error: "Invalid input." });

    const key = `login:${ip}:${username.toLowerCase().slice(0, 30)}`;
    if (tooMany(key)) {
        log("RATE_LIMITED", { scope: "login", user: clean(username, 30), ip }, "warn");
        return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    }

    const user = await User.findOne({ username });
    const ok = user && (await verifyPassword(password, user.passwordHash));
    if (!ok) {
        recordFailure(key);
        log("LOGIN_FAILED", { user: clean(username, 30), ip }, "warn");
        return res.status(401).json({ error: "Invalid username or password." });
    }

    failures.delete(key);
    log("LOGIN_PASSWORD_OK", { user: user.username, ip, mfaEnabled: user.mfaEnabled });
    res.json({ step: user.mfaEnabled ? "mfa" : "setup", pendingToken: pendingToken(user) });
}));

// Step 2a: first-time MFA setup returns a secret for an authenticator app
app.post("/api/mfa/setup", wrap(async (req, res) => {
    const { pendingToken: token } = req.body || {};
    if (!isString(token)) return res.status(400).json({ error: "Invalid input." });
    const userId = readPending(token);
    if (!userId) return res.status(401).json({ error: "Session expired. Please log in again." });

    const user = await User.findById(userId);
    if (!user) return res.status(401).json({ error: "Session expired. Please log in again." });
    if (user.mfaEnabled) return res.status(400).json({ error: "Two-step login is already set up." });

    const secret = generateSecret();
    user.mfaSecret = secret;
    await user.save();
    log("MFA_SETUP_STARTED", { user: user.username, ip: clientIp(req) });
    res.json({ secret, otpauth: otpauthUrl(secret, user.username) });
}));

// Step 2b: check the 6-digit code, then issue the real access token
app.post("/api/mfa/verify", wrap(async (req, res) => {
    const { pendingToken: token, code } = req.body || {};
    const ip = clientIp(req);
    if (![token, code].every(isString)) return res.status(400).json({ error: "Invalid input." });
    const userId = readPending(token);
    if (!userId) return res.status(401).json({ error: "Session expired. Please log in again." });

    const key = `mfa:${userId}`;
    if (tooMany(key)) {
        log("RATE_LIMITED", { scope: "mfa", ip }, "warn");
        return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    }

    const user = await User.findById(userId);
    if (!user || !user.mfaSecret) return res.status(400).json({ error: "Set up two-step login first." });

    const step = verifyTotp(user.mfaSecret, code.trim());
    if (step === -1 || step <= user.mfaLastStep) {
        recordFailure(key);
        log("MFA_FAILED", { user: user.username, ip }, "warn");
        return res.status(401).json({ error: "Invalid code. Check the time on your device and try again." });
    }

    const firstTime = !user.mfaEnabled;
    user.mfaEnabled = true;
    user.mfaLastStep = step;
    await user.save();
    failures.delete(key);

    if (firstTime) log("MFA_ENABLED", { user: user.username, ip });
    log("LOGIN_SUCCESS", { user: user.username, ip, mfa: true });
    res.json({ token: accessToken(user), username: user.username });
}));

// ---------------------------------------------------------------- Saved list

function validateListBody(b) {
    const { code, name, capital, region, lat, lng, status } = b || {};
    if (!codeOk(code) || !isString(name) || !name.trim() || name.length > 100) return null;
    if (capital != null && (!isString(capital) || capital.length > 100)) return null;
    if (region != null && (!isString(region) || region.length > 50)) return null;
    for (const [v, max] of [[lat, 90], [lng, 180]]) {
        if (v != null && !(typeof v === "number" && Math.abs(v) <= max)) return null;
    }
    if (status != null && !STATUSES.includes(status)) return null;
    return {
        code: code.toUpperCase(),
        name: cleanText(name).trim(),
        capital: cleanText(capital || ""),
        region: cleanText(region || ""),
        lat: lat == null ? null : lat,
        lng: lng == null ? null : lng,
        status: status || "want",
    };
}

app.get("/api/list", auth, wrap(async (req, res) => {
    const items = await ListItem.find({ user: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json({ items });
}));

app.post("/api/list", auth, wrap(async (req, res) => {
    const v = validateListBody(req.body);
    if (!v) return res.status(400).json({ error: "Invalid input." });
    const { code, ...fields } = v;
    const item = await ListItem.findOneAndUpdate(
        { user: req.user.id, code },
        { $set: fields },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    log("LIST_SAVED", { user: req.user.username, country: code, status: v.status, ip: clientIp(req) });
    res.status(201).json({ item });
}));

app.patch("/api/list/:code", auth, wrap(async (req, res) => {
    const { status, notes } = req.body || {};
    const set = {};
    if (status !== undefined) {
        if (!STATUSES.includes(status)) return res.status(400).json({ error: "Invalid status." });
        set.status = status;
    }
    if (notes !== undefined) {
        if (!isString(notes) || notes.length > 500) return res.status(400).json({ error: "Notes must be 500 characters or fewer." });
        set.notes = cleanText(notes);
    }
    if (!codeOk(req.params.code) || Object.keys(set).length === 0) return res.status(400).json({ error: "Invalid input." });

    const item = await ListItem.findOneAndUpdate(
        { user: req.user.id, code: req.params.code.toUpperCase() }, { $set: set }, { new: true }
    );
    if (!item) return res.status(404).json({ error: "Not in your list." });
    log("LIST_UPDATED", { user: req.user.username, country: item.code, fields: Object.keys(set), ip: clientIp(req) });
    res.json({ item });
}));

app.delete("/api/list/:code", auth, wrap(async (req, res) => {
    if (!codeOk(req.params.code)) return res.status(400).json({ error: "Invalid input." });
    const code = req.params.code.toUpperCase();
    const result = await ListItem.deleteOne({ user: req.user.id, code });
    if (!result.deletedCount) return res.status(404).json({ error: "Not in your list." });
    log("LIST_REMOVED", { user: req.user.username, country: code, ip: clientIp(req) });
    res.json({ message: "Removed." });
}));

// ---------------------------------------------------------------- Reviews

app.get("/api/comments", auth, wrap(async (req, res) => {
    if (!targetOk(req.query.target)) return res.status(400).json({ error: "Invalid input." });
    const comments = await Comment.find({ target: req.query.target })
        .sort({ createdAt: -1 }).limit(100)
        .select("username rating text createdAt").lean();
    res.json({ comments });
}));

app.post("/api/comments", auth, wrap(async (req, res) => {
    const { target, targetName, rating, text } = req.body || {};
    if (!targetOk(target) || !isString(targetName) || targetName.length > 100) return res.status(400).json({ error: "Invalid input." });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: "Rating must be 1 to 5." });
    if (!isString(text) || text.trim().length < 1 || text.length > 1000) return res.status(400).json({ error: "Review must be 1 to 1000 characters." });

    const comment = await Comment.create({
        target, targetName: cleanText(targetName), user: req.user.id,
        username: req.user.username, rating, text: cleanText(text).trim(),
    });
    log("COMMENT_ADDED", { user: req.user.username, target, rating, length: comment.text.length, ip: clientIp(req) });
    res.status(201).json({ comment });
}));

app.delete("/api/comments/:id", auth, wrap(async (req, res) => {
    if (!isString(req.params.id) || !mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid input." });
    const result = await Comment.deleteOne({ _id: req.params.id, user: req.user.id });
    if (!result.deletedCount) return res.status(404).json({ error: "Not found, or not yours." });
    log("COMMENT_DELETED", { user: req.user.username, ip: clientIp(req) });
    res.json({ message: "Deleted." });
}));

// ---------------------------------------------------------------- Import / export

const EXPORTS = {
    csv: { make: toCsv, type: "text/csv; charset=utf-8" },
    txt: { make: toTxt, type: "text/plain; charset=utf-8" },
    kml: { make: toKml, type: "application/vnd.google-earth.kml+xml; charset=utf-8" },
};

app.get("/api/export", auth, wrap(async (req, res) => {
    const format = req.query.format;
    if (!isString(format) || !Object.prototype.hasOwnProperty.call(EXPORTS, format)) {
        return res.status(400).json({ error: "Format must be csv, txt, or kml." });
    }
    const items = await ListItem.find({ user: req.user.id }).sort({ name: 1 }).lean();
    log("LIST_EXPORTED", { user: req.user.username, format, count: items.length, ip: clientIp(req) });
    res.set("Content-Type", EXPORTS[format].type);
    res.set("Content-Disposition", `attachment; filename="wanderlist.${format}"`);
    res.send(EXPORTS[format].make(items));
}));

app.post("/api/import", auth, wrap(async (req, res) => {
    const { csv } = req.body || {};
    if (!isString(csv) || csv.length > 150000) return res.status(400).json({ error: "Send the CSV text (150 KB max)." });

    const parsed = parseImport(csv);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    if (parsed.rows.length) {
        await ListItem.bulkWrite(
            parsed.rows.map(({ code, ...fields }) => ({
                updateOne: {
                    filter: { user: new mongoose.Types.ObjectId(req.user.id), code },
                    update: { $set: fields },
                    upsert: true,
                    setDefaultsOnInsert: true,
                },
            }))
        );
    }
    log("LIST_IMPORTED", {
        user: req.user.username, imported: parsed.rows.length, skipped: parsed.skipped, ip: clientIp(req),
    });
    res.json({ imported: parsed.rows.length, skipped: parsed.skipped });
}));

// ---------------------------------------------------------------- Errors

app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed" || err.type === "entity.too.large") {
        return res.status(400).json({ error: "Invalid request body." });
    }
    log("SERVER_ERROR", { path: req.path, message: err.message }, "error");
    res.status(500).json({ error: "Server error." });
});

app.listen(process.env.PORT || 3000, process.env.HOST || "127.0.0.1", () =>
    console.log(`API listening on ${process.env.HOST || "127.0.0.1"}:${process.env.PORT || 3000}`)
);