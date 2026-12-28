// Isolated smoke test. No production databases, payment, storage, SMS, or email providers.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const sharp = require("sharp");
const { MongoMemoryServer } = require("mongodb-memory-server-core");
Object.assign(process.env, {
  NODE_ENV: "production", JWT_SECRET_KEY: crypto.randomUUID(), RAZORPAY_KEY_ID: "mock",
  RAZORPAY_KEY_SECRET: crypto.randomUUID(), RAZORPAY_WEBHOOK_SECRET: crypto.randomUUID(),
  TURNSTILE_SECRET_KEY: "", RESEND_API_KEY: "test", CORS_ORIGIN: "https://example.org"
});
const { server } = require("../app");
const Product = require("../models/productModel");
const Customer = require("../models/customerModel");
const Order = require("../models/orderModel");
const { generateToken } = require("../utils/tokenGenerator");
const mail = require("../utils/sendMail");
const razorpay = require("../utils/razorpayClient");

async function run() {
  const mongo = await MongoMemoryServer.create();
  try {
    await mongoose.connect(mongo.getUri());
    await Promise.all([Order.init(), Product.init(), Customer.init()]);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const user = await Customer.create({ email: "buyer@example.org", name: "Buyer" });
    const token = generateToken(user);
    const { insertedId } = await Product.collection.insertOne({
      name: "Demo", sku: "Fruit", status: 1, inquiry: 0, qty: 8, stock_availability: 1,
      price: { website_price: 100, shipping_charge: 5 }, reviews: [{ visible: 1, user_detail: { name: "Reviewer", email: "hidden" } }]
    });
    async function call(path, expected, body, headers = {}) {
      const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/v1/" + path, {
        method: body ? "POST" : "GET", body: body && JSON.stringify(body),
        headers: { "Content-Type": "application/json", Authorization: token, ...headers }
      });
      const text = await response.text();
      assert.equal(response.status, expected, path + " " + text.slice(0, 120));
      return text && JSON.parse(text);
    }
    const catalog = "customer/product/all?productType=0";
    const first = await call(catalog, 200);
    assert.equal(first.data[0].reviews[0].user_detail.email, undefined);
    await Product.updateOne({ _id: insertedId }, { name: "Updated" });
    assert.equal((await call(catalog, 200)).data[0].name, "Demo");
    await call("customer/get/" + user.id, 200);
    await call("customer/get/" + new mongoose.Types.ObjectId(), 403);
    await call("customer/wishlist/ids", 200);
    await call("customer/cart/add", 200, { product_id: String(insertedId), quantity: 2 });
    assert.equal((await call("customer/cart/items", 200)).total_price, 200);
    mail.ORDEREmail = async () => {};
    let otp;
    mail.OTPEmail = async (_, subject, html) => { if (subject === "Your OTP Code") otp = html.match(/>(\d{6})<\/h2>/)[1]; };
    await call("customer/auth/login/send-otp", 200, { email: user.email });
    const verify = { email: user.email, otp };
    await call("customer/auth/login/verify-otp", 200, verify);
    await call("customer/auth/login/verify-otp", 400, verify);
    let count = 0;
    razorpay.orders.create = async data => ({ ...data, id: "order_" + ++count });
    const body = { items: [{ product: String(insertedId), quantity: 2 }],
      customer_details: { name: user.name, email: user.email, phone: "+14155550123" },
      shipping_address: { type: "home", country: "United Arab Emirates", state: "Dubai", address_line_1: "Test Street" } };
    const key = { "Idempotency-Key": crypto.randomUUID() };
    const placed = await call("customer/order/create", 201, body, key);
    assert.equal((await call("customer/order/create", 200, body, key)).data._id, placed.data._id);
    assert.equal(placed.razorpayKeyId, "mock");
    assert.equal(count, 1);
    assert.equal((await call(catalog, 200)).data[0].name, "Updated");
    const payment = { id: "pay_test", order_id: "order_1", amount: 21000, currency: "INR", status: "captured" };
    razorpay.payments.fetch = async () => payment;
    const proof = { razorpay_payment_id: payment.id, razorpay_order_id: payment.order_id, order_id: placed.data._id,
      razorpay_signature: crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update("order_1|pay_test").digest("hex") };
    await call("customer/order/verify-payment", 200, proof);
    const webhook = { event: "payment.captured", payload: { payment: { entity: payment } } };
    await call("payment/razorpay/webhook", 200, webhook, { "X-Razorpay-Signature":
      crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(JSON.stringify(webhook)).digest("hex") });
    assert.equal((await Product.findById(insertedId)).qty, 6);
    const sample = await sharp({ create: { width: 960, height: 600, channels: 3, background: "#116544" } }).png().toBuffer();
    const webp = await require("../utils/imageVariants").resize(sample, 480);
    const info = await sharp(webp).metadata();
    assert.equal(info.width, 480);
    assert.equal(info.format, "webp");
    console.log("Storefront cache, privacy, cart, OTP, payment replay, webhook and WebP tests passed.");
  } finally {
    server.close();
    await mongoose.disconnect();
    await mongo.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
