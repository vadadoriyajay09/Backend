const Cart = require("../../models/cartModel");
const Product = require("../../models/productModel");
const Offer = require("../../models/offerModel");
const { StatusCodes } = require("http-status-codes");
const ErrorHandler = require("../../middleware/errorHandler");
const { getActiveDiscountedPrice, activeOffers } = require("../../utils/offerHelper");


exports.addToCart = async (req, res, next) => {
  try {
    const customer_id = req.user._id;
    const { product_id, quantity } = req.body;

    if (!customer_id) {
      return next(
        new ErrorHandler("Customer ID is missing", StatusCodes.BAD_REQUEST)
      );
    }

    const product = await Product.findById(product_id);
    if (!product) {
      return next(new ErrorHandler("Product not found", StatusCodes.NOT_FOUND));
    }

    const size = {
      package_weight: product.product_details.package_weight || "",
      number_of_piecces: product.product_details.number_of_piecces || "",
    };

    const base_price = Number(product.price?.website_price || 0);

    // Apply offer discount if active
    const discountedPriceValue = await getActiveDiscountedPrice(product_id, base_price);
    const discount_amount = discountedPriceValue !== null ? (base_price - discountedPriceValue) : 0;
    const final_unit_price = base_price - discount_amount;


    const qty = Number(quantity);
    if (!Number.isSafeInteger(qty) || qty < 1 || !product.stock_availability || product.status !== 1)
      return next(new ErrorHandler("Invalid quantity or unavailable product.", 400));
    let cart = await Cart.findOne({ customer_id });
    if (!cart) {
      cart = new Cart({ customer_id, items: [] });
    }

    const existingItemIndex = cart.items.findIndex(
      (item) =>
        item.product.toString() === product_id &&
        item.size.package_weight === size.package_weight &&
        item.size.number_of_piecces === size.number_of_piecces
    );

    if ((cart.items[existingItemIndex]?.quantity || 0) + qty > product.qty)
      return next(new ErrorHandler("Insufficient stock.", 409));
    if (existingItemIndex > -1) {
      cart.items[existingItemIndex].quantity += qty;
      cart.items[existingItemIndex].price.item_price = base_price;
      cart.items[existingItemIndex].price.discount_amount = discount_amount;
      cart.items[existingItemIndex].price.total_price =
        cart.items[existingItemIndex].quantity * final_unit_price;
    } else {
      cart.items.push({
        product: product_id,
        size,
        quantity: qty,
        price: {
          item_price: base_price,
          discount_amount: discount_amount,
          total_price: qty * final_unit_price,
        },
      });
    }

    cart.updated_at = Date.now();
    await cart.save();

    res.status(StatusCodes.OK).json({
      success: true,
      message: "Cart updated successfully",
      data: cart,
    });
  } catch (error) {
    next(
      new ErrorHandler(
        error.message,
        error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR
      )
    );
  }
};

exports.getCart = async (req, res, next) => {
  try {
    const customer_id = req.user._id;

    const cart = await Cart.findOne({ customer_id }).populate({
      path: "items.product",
      select: "name title short_description price images main_image qty stock_availability",
    });

    if (!cart || cart.items.length === 0) {
      return res.status(StatusCodes.OK).json({
        success: true,
        message: "Cart is empty",
        data: { items: [] },
        total_quantity: 0,
        total_price: 0,
      });
    }

    const priceFor = await activeOffers(cart.items.filter(line => line.product).map(line => line.product._id));
    for (const line of cart.items) {
      if (!line.product) continue;
      const base = Number(line.product.price.website_price);
      const unit = priceFor(line.product._id, base) ?? base;
      line.price = { item_price: base, discount_amount: base - unit, total_price: unit * line.quantity };
    }
    let shipping_charge = 0;
    let total_quantity = 0;
    let total_price = 0;
    let total_discount = 0;
    let subtotal_price = 0; // sum of original (base) prices

    cart.items.forEach((item) => {
      shipping_charge += Number(item.product?.price?.shipping_charge || 0) * item.quantity;
      total_quantity += item.quantity;
      subtotal_price += (item.price?.item_price || 0) * item.quantity;
      total_discount += (item.price?.discount_amount || 0) * item.quantity;
      total_price += item.price?.total_price || 0; // final price to pay
    });

    res.status(StatusCodes.OK).json({
      success: true,
      message: "Cart retrieved successfully",
      data: cart,
      shipping_charge,
      total_quantity,
      subtotal_price,
      total_discount,
      total_price,
    });
  } catch (error) {
    next(new ErrorHandler(error.message, error.statusCode || 500));
  }
};

exports.removeItem = async (req, res, next) => {
  try {
    const customer_id = req.user._id;

    const { product_id } = req.body;

    const cart = await Cart.findOne({ customer_id });

    if (!cart) return next(new ErrorHandler("Cart not found", 404));

    cart.items = cart.items.filter(
      (item) => item.product.toString() !== product_id
    );

    await cart.save();

    return exports.getCart(req, res, next);
  } catch (error) {
    next(new ErrorHandler(error.message, error.statusCode || 500));
  }
};

exports.updateQuantity = async (req, res, next) => {
  try {
    const customer_id = req.user._id;
    const { product_id, quantity } = req.body;

    const cart = await Cart.findOne({ customer_id });
    if (!cart) return next(new ErrorHandler("Cart not found", 404));

    const itemIndex = cart.items.findIndex(
      (item) => item.product.toString() === product_id
    );
    if (itemIndex === -1) return next(new ErrorHandler("Item not found", 404));

    if (Number(quantity) === 0) {
      cart.items.splice(itemIndex, 1);
    } else {
      const product = await Product.findById(product_id);
      if (!product) return next(new ErrorHandler("Product not found", 404));

      if (!Number.isSafeInteger(Number(quantity)) || Number(quantity) < 1 || quantity > product.qty ||
          !product.stock_availability || product.status !== 1) return next(new ErrorHandler("Invalid quantity or insufficient stock.", 409));
      const basePrice = product?.price?.website_price || 0;
      
      // Apply offer discount if active
      const discountedValue = await getActiveDiscountedPrice(product_id, basePrice);
      const discount_amount = discountedValue !== null ? (basePrice - discountedValue) : 0;
      const finalPrice = basePrice - discount_amount;


      cart.items[itemIndex].quantity = quantity;
      cart.items[itemIndex].price = {
        item_price: basePrice,
        discount_amount: discount_amount,
        total_price: finalPrice * quantity,
      };
    }

    cart.updated_at = Date.now();
    await cart.save();

    return exports.getCart(req, res, next);
  } catch (error) {
    next(new ErrorHandler(error.message, error.statusCode || 500));
  }
};

exports.clearCart = async (req, res, next) => {
  try {
    const customer_id = req.user._id;

    const cart = await Cart.findOne({ customer_id });
    if (!cart) return next(new ErrorHandler("Cart not found", 404));

    cart.items = [];
    await cart.save();

    res.status(StatusCodes.OK).json({
      success: true,
      message: "Cart cleared",
      data: cart,
    });
  } catch (error) {
    next(new ErrorHandler(error.message, error.statusCode || 500));
  }
};
