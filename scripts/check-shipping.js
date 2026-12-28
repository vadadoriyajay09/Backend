const assert = require("node:assert/strict");
const Order = require("../models/orderModel");
const Customer = require("../models/customerModel");
const { addressError, countries, shippingRules } = require("../utils/shipping");
const { formatShipping } = require("../utils/formatShipping");

for (const country of countries) {
  assert.equal(shippingRules(country).country, country);
  shippingRules(country).postalError("sample");
}

for (const destination of [
  { country: "United Arab Emirates", state: "دبي" },
  { country: "United Kingdom", city: "London", pincode: "SW1A 1AA" },
  { country: "Canada", city: "Montréal", state: "Québec", pincode: "H2Y 1C6" },
  { country: "United States", city: "Boston", state: "MA", pincode: "02108" },
  { country: "India", city: "સુરત", state: "ગુજરાત", pincode: "395006" },
  { country: "Singapore", pincode: "018956" }
]) {
  const address = { type: "home", address_line_1: "12 Main Street", ...destination };
  assert.equal(addressError(address), "");
  const customer = new Customer({ email: "sample@example.com", addresses: [address] });
  assert.ifError(customer.validateSync());
  const order = new Order({
    orderID: "test",
    customer_details: { email: customer.email, name: "Sample", phone: "+14155550123" },
    shipping_address: customer.addresses[0].toObject(),
    payment: { product_total: 100, total_amount: 100 }
  });
  assert.ifError(order.validateSync());
  assert.equal(order.shipping_address.pincode, destination.pincode || "");
  assert.ok(formatShipping(order.shipping_address).endsWith(destination.country));
}
assert.ok(addressError({ address_line_1: "1 Street", country: "IN", city: "Surat", state: "Gujarat", pincode: "12" }));
assert.ok(addressError({ country: "unknown" }));
console.log("Shipping rules, profile, order and address formatting checks passed.");
