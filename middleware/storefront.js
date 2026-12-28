const { rateLimit } = require("express-rate-limit");
const axios = require("axios");
const fail = (res, status, message) => res.status(status).json({ success: false, message });

function limit(max, minutes = 1, keyGenerator) {
  return rateLimit({
    windowMs: minutes * 60000, limit: max, standardHeaders: "draft-7", legacyHeaders: false,
    ...(keyGenerator && { keyGenerator }),
    message: { success: false, message: "Too many attempts. Please try again later." }
  });
}

function invalid(input, depth = 0) {
  if (!input || typeof input !== "object") return false;
  return depth > 16 || Object.keys(input).some(key =>
    key.startsWith("$") || key.includes(".") || ["__proto__", "constructor", "prototype"].includes(key)
    || invalid(input[key], depth + 1));
}

function validate(req, res, next) {
  res.set("Cache-Control", "private, no-store");
  if (invalid(req.body) || invalid(req.query)) return fail(res, 400, "Invalid request fields.");
  if (/^\/(customer|blog|contact|affiliate|gallery)(\/|$)/.test(req.path)) {
    for (const key of ["search", "query"]) {
      const term = req.query[key];
      if (term === undefined) continue;
      if (typeof term !== "string" || term.length > 120) return fail(res, 400, "Invalid search.");
      req.query[key] = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  if (/^\/(admin|customer)\/auth\//.test(req.path) && !req.path.startsWith("/customer/auth/sms/") &&
      req.path !== "/customer/auth/google") {
    const { email, otp } = req.body || {};
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        (otp !== undefined && (typeof otp !== "string" || !/^\d{6}$/.test(otp))))
      return fail(res, 400, "Enter a valid email and verification code.");
  }
  next();
}

function owner(req, res, next) {
  if ((req.params.customerId || req.params.id) !== String(req.id)) return fail(res, 403, "Access denied.");
  next();
}

async function challenge(req, res, next) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return next();
  const response = req.get("X-Turnstile-Token");
  if (!response || response.length > 2048) return fail(res, 403, "Complete the security check.");
  try {
    const { data } = await axios.post("https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { secret, response, remoteip: req.ip }, { timeout: 8000 });
    const hosts = (process.env.TURNSTILE_HOSTNAMES || "nutrajun.com,www.nutrajun.com").split(",").map(h => h.trim());
    if (data.success !== true || !hosts.includes(data.hostname)) return fail(res, 403, "Please retry the security check.");
    next();
  } catch { return fail(res, 503, "Security check unavailable. Please retry."); }
}

function publicFields(key, value) {
  if (key === "user_detail" && value) return { name: value.name, country: value.country, profile_photo: value.profile_photo };
  if (key === "reviews" && Array.isArray(value)) return value.filter(review => review.visible !== 0);
  return value;
}

const cache = new Map();
let bytes = 0;
let revision = 0;
function drop(key) {
  bytes -= cache.get(key)?.size || 0;
  cache.delete(key);
}
function clearCatalog() { cache.clear(); bytes = 0; revision++; }

function publicCache(req, res, next) {
  if (req.method !== "GET") {
    if (/^\/(admin\/|customer\/(review|order)\/)/.test(req.path)) {
      res.once("finish", () => {
        if (res.statusCode < 400) clearCatalog();
      });
    }
    return next();
  }
  if (!/^\/(customer\/(product\/(all|home|index|one\/[^/]+)|category\/(all|one\/[^/]+)|banner\/all|offer\/(home|product\/[^/]+))|blog(\/[^/]+)?|gallery)$/.test(req.path)) return next();
  const cacheable = req.originalUrl.length <= 512 && !req.query.search;
  const key = req.originalUrl;
  const hit = cache.get(key);
  if (hit?.until > Date.now()) return res.type("json").send(hit.data);
  drop(key);
  const version = revision;
  const json = res.json.bind(res);
  res.json = data => {
    if (res.statusCode === 200 && data?.success === true && version === revision) {
      const serialized = JSON.stringify(data, publicFields);
      const size = Buffer.byteLength(serialized);
      if (cacheable && size < 1024 * 1024) {
        drop(key);
        while (cache.size >= 150 || bytes + size > 12 * 1024 * 1024) drop(cache.keys().next().value);
        bytes += size;
        cache.set(key, { data: serialized, size, until: Date.now() + (key.includes("/offer/") ? 15000 : 60000) });
      }
      return res.type("json").send(serialized);
    }
    return json(data);
  };
  next();
}
module.exports = { limit, validate, owner, challenge, publicCache, clearCatalog, publicFields };
