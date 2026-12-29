const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { shipping, delivery } = require("../utils/magicCheckout");
const Order = require("../models/orderModel");

test("missing addresses remain invalid for ordinary and paid orders", () => {
  const order = new Order({ payment: { total_amount: 10, product_total: 10 },
    orderID: "test", customer_details: { email: "buyer@example.org" } });
  assert.ok(order.validateSync());
  order.magicCheckout = true;
  assert.equal(order.validateSync(), undefined);
  order.payment.payment_status = "Paid";
  assert.ok(order.validateSync());
  assert.equal(delivery({}, order.customer_details), null);
});

for (const guestCheckout of [false, true]) test("Magic checkout with verified shipping, guest=" + guestCheckout, async t => {
  process.env.RAZORPAY_KEY_ID = "test";
  process.env.RAZORPAY_KEY_SECRET = "test";
  process.env.RAZORPAY_MAGIC_CHECKOUT = "true";
  const gateway = require("../utils/razorpayClient");
  const Product = require("../models/productModel");
  const id = "123456789012345678901234";
  const mock = (obj, key, fn) => t.mock.method(obj, key, fn);
  mock(require("../utils/offerHelper"), "activeOffers", async () => () => null);
  mock(require("../controllers/emailController"), "sendPlacedOrderMail", async () => {});
  const controller = require("../controllers/customer/orderController");
  mock(require("../models/customerModel"), "findById", () => ({ lean: () => ({ email: "buyer@example.org" }) }));
  mock(Product, "find", () => ({ lean: () => [{ _id: id, name: "Test", price: { website_price: 100,
    shipping_charge: 10 }, qty: 10, stock_availability: 1, status: 1 }] }));
  mock(Product, "updateOne", async () => ({ modifiedCount: 1 }));
  let order, request, result;
  mock(gateway.orders, "create", async body => { request = body; return { id: "order_test", amount: body.amount }; });
  mock(Order, "create", async body => { order = new Order(body); await order.validate(); return order; });
  const res = { status() { return this; }, json(value) { result = value; } };
  const fail = error => { throw error; };
  const user = guestCheckout ? { guestCheckout: true } : { id };
  const key = crypto.randomUUID();
  mock(Order, "findOne", async () => null);
  if (guestCheckout) {
    await assert.rejects(controller.placeOrder({ ...user, get: () => key, body: {
      magicCheckout: true, customer: id } }, res, fail), /Invalid guest checkout/);
  }
  await controller.placeOrder({ ...user, get: () => key, body: { magicCheckout: true,
    items: [{ product: id, quantity: 2 }] } }, res, fail);
  if (guestCheckout) {
    assert.equal(order.customer, undefined);
    assert.equal(result.data.guestCheckout, true);
    assert.equal(result.data.checkoutKey, undefined);
    assert.equal(result.data.customer_details, undefined);
  }
  assert.equal(request.line_items_total, 20000);
  assert.equal(request.amount, 20000);
  assert.equal(order.payment.total_amount, 220);
  Order.findOne.mock.mockImplementation(() => ({ select: () => ({ lean: () => order }) }));
  await shipping({ query: { order_id: request.receipt, addresses: [{ country: "IN", zipcode: "380001" }] } }, res, fail);
  assert.equal(result.addresses[0].shipping_methods[0].shipping_fee, 2000);
  Order.findOne.mock.mockImplementation(async () => order);
  mock(gateway.payments, "fetch", async () => ({ id: "pay_test", order_id: "order_test",
    currency: "INR", status: "captured", amount: 22000 }));
  mock(gateway.orders, "fetch", async () => ({ id: "order_test", customer_details: { email: "guest@example.org",
    shipping_address: { name: "Buyer", contact: "9999999999", line1: "123 Road", city: "Ahmedabad",
      country: "in", state: "Gujarat", zipcode: "380001" } } }));
  mock(Order, "findOneAndUpdate", async (_, update) => {
    order.set(update.$set);
    await order.validate();
    return order;
  });
  await controller.verifyPaymentStatus({ ...user, body: { order_id: String(order._id), razorpay_order_id: "order_test",
    razorpay_payment_id: "pay_test", razorpay_signature: crypto.createHmac("sha256", "test")
      .update("order_test|pay_test").digest("hex") } }, res, fail);
  if (guestCheckout) {
    assert.deepEqual(result, { success: true });
    const filter = Order.findOne.mock.calls.at(-1).arguments[0];
    assert.equal(filter.customer, null);
    assert.equal(filter.guestCheckout, true);
    assert.equal(order.customer_details.email, "guest@example.org");
  } else assert.equal(order.customer_details.email, "buyer@example.org");
  assert.equal(order.payment.payment_status, "Paid");
  assert.equal(order.shipping_address.pincode, "380001");
  assert.equal(order.customer_details.name, "Buyer");
});
