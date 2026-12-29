const { addressError, shippingRules } = require("./shipping");

function magicItems(items, amount, coupon) {
  return {
    line_items_total: amount,
    line_items: items.map(({ product, name, sku, price, quantity }) => ({
      sku: sku || String(product), variant_id: String(product), name, quantity,
      price: Math.round(price.item_price * 100),
      offer_price: Math.round(price.total_price * 100 / quantity)
    })),
    ...(coupon ? { notes: { prediscount_applied: String(Math.round(coupon * 100)) } } : {})
  };
}

function delivery(details, customer = {}) {
  const a = details?.shipping_address;
  const address = {
    type: "other", address_line_1: a?.line1, address_line_2: a?.line2 || "",
    city: a?.city, state: a?.state, country: shippingRules(a?.country).country,
    pincode: String(a?.zipcode || "").trim()
  };
  const name = a?.name || details?.name || customer.name;
  const phone = a?.contact || details?.contact || customer.phone;
  if (!name || !phone || addressError(address)) return null;
  return { shipping_address: address, customer_details: { name, phone, email: customer.email || details?.email || undefined } };
}

async function shipping(req, res, next) {
  try {
    const input = req.body?.order_id ? req.body : req.query;
    let addresses = input.addresses;
    if (typeof addresses === "string") {
      try { addresses = JSON.parse(addresses); } catch { return res.sendStatus(400); }
    }
    if (typeof input.order_id !== "string" || !Array.isArray(addresses) || addresses.length > 100 ||
        addresses.some(a => !a || typeof a !== "object")) return res.sendStatus(400);
    const order = await require("../models/orderModel").findOne({
      orderID: input.order_id, magicCheckout: true
    }).select("payment.shipping_charge").lean();
    if (!order) return res.sendStatus(404);
    const shipping_fee = Math.round(order.payment.shipping_charge * 100);
    res.json({ addresses: addresses.map(({ id, zipcode, state_code, country }) => ({
      id, zipcode, state_code, country, shipping_methods: [{
        id: "standard", name: "Standard delivery", shipping_fee, cod: false, cod_fee: 0,
        serviceable: Boolean(shippingRules(country).code && !shippingRules(country).postalError(zipcode))
      }]
    })) });
  } catch (error) { next(error); }
}

module.exports = { magicItems, delivery, shipping };
