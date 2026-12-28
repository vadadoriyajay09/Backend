const Cart = require("../../models/cartModel");
const Product = require("../../models/productModel");
const { activeOffers } = require("../../utils/offerHelper");

function quantities(items) {
  if (!Array.isArray(items) || items.length > 50) return null;
  const result = new Map();
  for (const item of items) {
    const id = item?.product_id;
    const qty = item?.quantity;
    if (typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id) ||
        result.has(id) || !Number.isSafeInteger(qty) || qty < 1) return null;
    result.set(id, qty);
  }
  return result;
}

async function quote(requested) {
  const products = await Product.find({ _id: { $in: [...requested.keys()] }, status: 1 })
    .select("name title sku short_description price images main_image qty stock_availability product_details").lean();
  const priceFor = await activeOffers([...requested.keys()]);
  const byId = new Map(products.map(p => [String(p._id), p]));
  const result = { success: true, data: { items: [] }, adjusted: false,
    shipping_charge: 0, subtotal_price: 0, total_discount: 0, total_price: 0, total_quantity: 0 };
  for (const [id, count] of requested) {
    const product = byId.get(id);
    const quantity = product && product.stock_availability !== 0 ? Math.min(product.qty, count) : 0;
    if (quantity !== count) result.adjusted = true;
    if (!quantity) continue;
    const base = Number(product.price.website_price);
    const unit = (priceFor(id, base)) ?? base;
    const size = {
      package_weight: product.product_details?.package_weight || "",
      number_of_piecces: product.product_details?.number_of_piecces || "",
    };
    delete product.product_details;
    result.data.items.push({ product, quantity, size,
      price: { item_price: base, discount_amount: base - unit, total_price: quantity * unit } });
    result.shipping_charge += Number(product.price.shipping_charge || 0) * quantity;
    result.subtotal_price += base * quantity;
    result.total_discount += (base - unit) * quantity;
    result.total_price += unit * quantity;
    result.total_quantity += quantity;
  }
  return result;
}

exports.preview = async (req, res, next) => {
  try {
    const items = quantities(req.body.items);
    if (!items) return res.status(400).json({ message: "Invalid cart or more than 50 products." });
    res.json(await quote(items));
  } catch (error) { next(error); }
};

exports.merge = async (req, res, next) => {
  try {
    const { mergeId, items } = req.body;
    const incoming = quantities(items);
    if (!incoming?.size || typeof mergeId !== "string" || !/^[a-f0-9-]{36}$/.test(mergeId))
      return res.status(400).json({ message: "Invalid guest cart." });
    const customer_id = req.user._id;
    const cart = await Cart.findOne({ customer_id }) || new Cart({ customer_id });
    if (cart.guestMerges.includes(mergeId)) return res.json({ success: true, adjusted: true });
    for (const line of cart.items) {
      const id = String(line.product);
      incoming.set(id, (incoming.get(id) || 0) + line.quantity);
    }
    const result = await quote(incoming);
    cart.items = result.data.items.map(line => ({ ...line, product: line.product._id }));
    cart.guestMerges.push(mergeId);
    cart.updated_at = new Date();
    await cart.save();
    res.json({ success: true, adjusted: result.adjusted });
  } catch (error) {
    if (error.code === 11000 || error.name === "VersionError")
      return res.status(409).json({ message: "Cart changed. Please retry." });
    next(error);
  }
};
