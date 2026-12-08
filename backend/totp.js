// Time-based one-time passwords (RFC 6238) using only Node's built-in crypto.
const crypto = require("crypto");

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf) {
    let bits = 0;
    let value = 0;
    let out = "";
    for (const byte of buf) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += B32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
}

function base32Decode(str) {
    let bits = 0;
    let value = 0;
    const out = [];
    for (const ch of str.replace(/=+$/, "").toUpperCase()) {
        const idx = B32.indexOf(ch);
        if (idx === -1) throw new Error("Invalid base32 character");
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
}

function hotp(key, counter) {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const hmac = crypto.createHmac("sha1", key).update(msg).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const bin =
        ((hmac[offset] & 0x7f) << 24) |
        (hmac[offset + 1] << 16) |
        (hmac[offset + 2] << 8) |
        hmac[offset + 3];
    return String(bin % 1000000).padStart(6, "0");
}

function generateSecret() {
    return base32Encode(crypto.randomBytes(20));
}

// Returns the matching 30-second step number, or -1 if the code is wrong.
// Accepts one step either side to allow for small clock differences.
function verifyTotp(secret, code, now = Date.now(), window = 1) {
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) return -1;
    const key = base32Decode(secret);
    const step = Math.floor(now / 30000);
    for (let i = -window; i <= window; i++) {
        const expected = hotp(key, step + i);
        if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))) {
            return step + i;
        }
    }
    return -1;
}

function otpauthUrl(secret, account, issuer = "Wanderlist") {
    return (
        `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}` +
        `?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
    );
}

module.exports = { generateSecret, verifyTotp, otpauthUrl, hotp, base32Decode, base32Encode };