// Run with node scripts/check-guest-checkout.js and mongodb-memory-server-core installed.
const { MongoMemoryServer } = require("mongodb-memory-server-core");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomUUID } = require("crypto");
const express = require("express");
const axios = require("axios");
const Product = require("../models/productModel");
const Cart = require("../models/cartModel");
const guest = require("../controllers/customer/guestCart");
const auth = require("../middleware/auth");
process.env.JWT_SECRET_KEY = randomUUID();
process.env.RESEND_API_KEY = "test";
let emailCode;
require("../utils/sendMail").OTPEmail = async (_, __, html) => {
  emailCode = html.match(/Use (\d+)/)[1];
};
const sms = require("../controllers/customer/smsLogin");
const phone = "+14155550123";
axios.post = async (url, fields) => {
  const send = url.endsWith("/Verifications");
  assert.equal(fields.get(send ? "To" : "VerificationSid"), send ? phone : "VE123");
  return { data: { sid: "VE123", to: phone, status: !send && fields.get("Code") === "234567" ? "approved" : "pending" } };
};

async function run() {
  const db = await MongoMemoryServer.create();
  const app = express();
  app.use(express.json());
  app.use("/sms", sms);
  app.post("/preview", guest.preview);
  app.post("/merge", auth.protectRoute, auth.allowAccess(["customer"]), guest.merge);
  app.use((err, req, res, next) => res.status(err.code || 500).json({ message: err.message }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await mongoose.connect(db.getUri());
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));
    const post = async (path, body, status = 200, authorization = "") => {
      const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
        method: "POST", headers: { "Content-Type": "application/json", authorization }, body: JSON.stringify(body)
      });
      const json = await response.json();
      assert.equal(response.status, status, JSON.stringify(json));
      return json;
    };
    delete process.env.TWILIO_AUTH_TOKEN;
    await post("/sms/send", { phone }, 503);
    Object.assign(process.env, { TWILIO_ACCOUNT_SID: "test", TWILIO_AUTH_TOKEN: "test", TWILIO_VERIFY_SERVICE_SID: "test" });
    await post("/sms/send", { phone: "123" }, 400);
    const sent = await post("/sms/send", { phone });
    await post("/sms/send", { phone }, 429);
    await post("/sms/sms", { id: sent.id, code: "123456" }, 400);
    const proof = await post("/sms/sms", { id: sent.id, code: "234567" });
    const email = await post("/sms/link", { id: proof.id, email: "test@example.com" });
    const user = await post("/sms/email", { id: email.id, code: emailCode });
    assert.ok(user.token);
    await post("/sms/email", { id: email.id, code: emailCode }, 400);
    await mongoose.model("SmsChallenge").deleteMany({});
    const again = await post("/sms/send", { phone });
    const returning = await post("/sms/sms", { id: again.id, code: "234567" });
    assert.equal(returning.data.id, user.data.id);

    const { insertedId } = await Product.collection.insertOne({ name: "Test", status: 1, qty: 3,
      stock_availability: 1, price: { website_price: 50, shipping_charge: 5 } });
    const item = { product_id: String(insertedId), quantity: 2, price: 1 };
    const body = { mergeId: randomUUID(), items: [item] };
    const quote = await post("/preview", body);
    assert.equal(quote.total_price, 100);
    assert.equal(quote.shipping_charge, 10);
    await post("/preview", { items: [{ ...item, quantity: -1 }] }, 400);
    await post("/merge", body, 401);
    await post("/merge", body, 200, user.token);
    await post("/merge", body, 200, user.token);
    assert.equal((await Cart.findOne()).items[0].quantity, 2);
    const changed = await post("/merge", { ...body, mergeId: randomUUID() }, 200, user.token);
    assert.equal(changed.adjusted, true);
    assert.equal((await Cart.findOne()).items[0].quantity, 3);
    console.log("SMS login, linking, replay, throttling, guest quote, merge and stock checks passed.");
  } finally {
    server.close();
    await mongoose.disconnect();
    await db.stop();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
