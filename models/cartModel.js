const mongoose = require("mongoose");

const cartSchema = new mongoose.Schema({
  guestMerges: [String],
  customer_id: {
    unique: true,
    type: mongoose.Schema.Types.ObjectId,
    ref: "Customer",
    required: true,
  },
  items: [
    {
      product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Product",
        required: true,
      },
      size: {
        package_weight: { type: String },
        number_of_piecces: { type: String },
      },
      price: {
        item_price: { type: Number },      // Base website price
        discount_amount: { type: Number, default: 0 }, // Amount deducted via offer
        total_price: { type: Number },      // (item_price - discount_amount) * quantity
      },
      quantity: {
        type: Number,
        required: true,
        default: 1,
      },
    },
  ],
  updated_at: { type: Date, default: Date.now },
}, { optimisticConcurrency: true });

const Cart = mongoose.model("Cart", cartSchema);
module.exports = Cart;
