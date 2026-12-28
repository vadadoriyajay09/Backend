const router = require("express").Router();
const mongoose = require("mongoose");
const axios = require("axios");
const crypto = require("crypto");
const Customer = require("../../models/customerModel");
const { generateToken } = require("../../utils/tokenGenerator");
const { OTPEmail } = require("../../utils/sendMail");

const Identity = mongoose.model("SmsIdentity", new mongoose.Schema({
  _id: String, customer: { type: mongoose.Schema.Types.ObjectId, unique: true, required: true }
}));
const Challenge = mongoose.model("SmsChallenge", new mongoose.Schema({
  _id: String, phone: String, sid: String, email: String, digest: String,
  stage: String, attempts: Number, expires: { type: Date, expires: 0 }
}));
const configured = () => Boolean(process.env.TWILIO_ACCOUNT_SID &&
  process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_VERIFY_SERVICE_SID);
const randomId = () => crypto.randomBytes(32).toString("hex");
const digest = (id, code) => crypto.createHmac("sha256", process.env.JWT_SECRET_KEY)
  .update(id + ":" + code).digest("hex");

async function verifyApi(path, fields) {
  const url = "https://verify.twilio.com/v2/Services/" + process.env.TWILIO_VERIFY_SERVICE_SID + "/" + path;
  const { data } = await axios.post(url, new URLSearchParams(fields), {
    auth: { username: process.env.TWILIO_ACCOUNT_SID, password: process.env.TWILIO_AUTH_TOKEN },
    timeout: 12000, maxRedirects: 0
  });
  return data;
}

// Shared across workers. Fixed windows use atomic MongoDB counters and a TTL index.
async function allowed(key, seconds, limit) {
  const period = seconds * 1000;
  const bucket = Math.floor(Date.now() / period);
  const row = await Challenge.findOneAndUpdate({ _id: key + ":" + bucket }, {
    $inc: { attempts: 1 }, $setOnInsert: { expires: new Date((bucket + 1) * period) }
  }, { upsert: true, new: true });
  return row.attempts <= limit;
}

function login(res, user, phone) {
  if (!user || user.status !== 1 || user.role !== "customer")
    return res.status(403).json({ message: "Unable to sign in. Please contact support." });
  res.json({ success: true, token: generateToken(user), data: {
    id: user._id, _id: user._id, email: user.email, name: user.name,
    profile_photo: user.profile_photo, mobile_number: user.mobile_number || phone
  } });
}

router.get("/status", (req, res) => res.json({ enabled: configured() }));
router.post("/:action", async (req, res) => {
  const fail = (message, status = 400) => res.status(status).json({ message });
  const limited = () => fail("Too many attempts. Try later or use email.", 429);
  const invalid = () => fail("Invalid or expired code. Please try again.");
  if (!configured()) return fail("SMS unavailable. Continue with email.", 503);
  const { action } = req.params;
  const { phone, id, code, email } = req.body;
  const expires = new Date(Date.now() + 600000);
  try {
    if (action === "send") {
      if (typeof phone !== "string" || !/^\+[1-9]\d{6,14}$/.test(phone)) return fail("Invalid phone number.");
      if (!await allowed("ip:" + req.ip, 3600, 20) ||
          !await allowed("minute:" + phone, 60, 1) ||
          !await allowed("hour:" + phone, 3600, 5)) return limited();
      const sent = await verifyApi("Verifications", { To: phone, Channel: "sms" });
      if (!sent.sid || sent.status !== "pending" || sent.to !== phone)
        return fail("Could not send SMS. Continue with email.");
      const challenge = await Challenge.create({ _id: randomId(), phone, sid: sent.sid,
        attempts: 0, stage: "sms", expires });
      return res.json({ id: challenge.id });
    }
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) return invalid();
    const active = { _id: id, expires: { $gt: new Date() } };
    if (action === "link") {
      if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return fail("Enter a valid email address.");
      const row = await Challenge.findOneAndDelete({ ...active, stage: "verified" });
      if (!row) return invalid();
      if (!await allowed("email:" + email.toLowerCase(), 3600, 5)) return limited();
      const otp = String(crypto.randomInt(100000, 1000000));
      const key = randomId();
      await OTPEmail(email, "Confirm your Nutrajun SMS login",
        "<p>Use " + otp + " to link " + row.phone + " to your Nutrajun account. This code expires in 10 minutes. Never share it.</p>");
      await Challenge.create({ _id: key, stage: "email", email, phone: row.phone,
        attempts: 0, digest: digest(key, otp), expires });
      return res.json({ id: key });
    }
    if (!["sms", "email"].includes(action) || typeof code !== "string" || !/^\d{4,10}$/.test(code))
      return invalid();
    const row = await Challenge.findOneAndUpdate({ ...active, stage: action, attempts: { $lt: 5 } },
      { $inc: { attempts: 1 } });
    if (!row) return invalid();
    if (action === "sms") {
      const check = await verifyApi("VerificationCheck", { VerificationSid: row.sid, Code: code });
      if (check.status !== "approved" || check.to !== row.phone || check.sid !== row.sid) return invalid();
      if (!await Challenge.findOneAndDelete(active)) return invalid();
      const identity = await Identity.findById(row.phone);
      if (identity) return login(res, await Customer.findById(identity.customer), row.phone);
      const proof = await Challenge.create({ _id: randomId(), stage: "verified", phone: row.phone, expires });
      return res.json({ id: proof.id });
    }
    if (digest(id, code) !== row.digest || !await Challenge.findOneAndDelete(active)) return invalid();
    const user = await Customer.findOneAndUpdate({ email: row.email },
      { $setOnInsert: { email: row.email, mobile_number: row.phone } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    if (user.status !== 1 || user.role !== "customer") return fail("Account unavailable.", 403);
    await Identity.create({ _id: row.phone, customer: user._id });
    return login(res, user, row.phone);
  } catch (error) {
    if (error.code === 11000) return fail("Account already linked. Continue with email.", 409);
    if (error.response?.status === 429) return limited();
    if (action === "sms" && error.response?.status === 404) return invalid();
    return fail("Verification unavailable. Please continue with email.", 503);
  }
});
module.exports = router;
