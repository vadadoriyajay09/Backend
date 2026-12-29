const express = require("express");
const router = express.Router()
const { protectRoute, allowAccess } = require("../middleware/auth");

const customerAuthController = require("../controllers/customer/customerAuthController");
const customerController = require("../controllers/customer/customerController");
const customerProductController = require("../controllers/customer/productCustomer");
const customerCategoryController = require("../controllers/customer/categoryCoustomer");
const cartController = require("../controllers/customer/cartController");
const orderController = require("../controllers/customer/orderController");
const paymentController = require("../controllers/paymentController");
const wishlistController = require("../controllers/customer/wishlistController");
const offerCustomerController = require("../controllers/customer/offerCustomerController");
const bannerCustomerController = require("../controllers/customer/bannerCustomerController");
const Order = require("../models/orderModel");
const { createContact } = require("../controllers/admin/contactController");
const { createAffiliate } = require("../controllers/admin/affiliateController");
const { getAllGalleryMainWeb } = require("../controllers/admin/galleryController");
const { uploadFile } = require("../middleware/multer-s3-upload");

const uploadReviewPhoto = uploadFile("reviews").single("image");


const { limit, owner, challenge } = require("../middleware/storefront");
const perCustomer = req => String(req.id);
const perEmail = req => req.body.email.trim().toLowerCase();
router.use("/customer/product", limit(100));
router.use("/customer/cart", limit(40));
router.use("/customer/coupon/validate", limit(20));
router.use(["/customer/auth/login/send-otp", "/customer/auth/register/send-otp"],
  limit(12, 10), limit(3, 10, perEmail), challenge);
router.use(["/customer/auth/login/verify-otp", "/customer/auth/register/verify-otp"],
  limit(20, 10), limit(5, 5, perEmail));
router.use("/customer/auth/sms/send", challenge);
router.use("/customer/auth/google", limit(10, 15));
router.use(["/contact/sent", "/affiliate/join"], limit(3, 10), challenge);
const guestCart = require("../controllers/customer/guestCart");
router.post("/customer/cart/preview", guestCart.preview);
router.post("/customer/cart/merge", protectRoute, allowAccess(["customer"]), guestCart.merge);
router.use("/customer/auth/sms", require("../controllers/customer/smsLogin"));

// Register OTP routes
router.post("/customer/auth/register/send-otp", customerAuthController.sendRegisterOTP);
router.post("/customer/auth/register/verify-otp", customerAuthController.verifyRegisterOTP);

router.post("/customer/auth/login/send-otp", customerAuthController.sendLoginOTP);
router.post("/customer/auth/login/verify-otp", customerAuthController.verifyLoginOTP);

router.post("/customer/auth/google", customerAuthController.googleAuth);

router.post("/customer/auth/check-customer", limit(5, 10), customerAuthController.checkCustomerByEmail);

// profile
router.get("/customer/get/:id", protectRoute, allowAccess(["customer"]), owner, customerController.getCustomerData);
router.put("/customer/update/:id", protectRoute, allowAccess(["customer"]), owner, customerController.updateCustomerData);
router.get("/customer/profile-status/:id", protectRoute, allowAccess(["customer"]), owner, customerController.checkProfileCompletion);

//Product 
router.get("/customer/product/index", async (req, res, next) => {
  try {
    const data = await require("../models/productModel").find({ status: 1 })
      .select("name title inquiry").sort({ createdAt: -1, _id: -1 }).lean();
    res.json({ success: true, data });
  } catch (error) { next(error); }
});
router.get("/customer/wishlist/ids", protectRoute, allowAccess(["customer"]), async (req, res, next) => {
  try {
    const list = await require("../models/wishlistModel").findOne({ customer: req.id }).select("items.product").lean();
    res.json({ success: true, data: (list?.items || []).map(item => item.product) });
  } catch (error) { next(error); }
});
router.get("/customer/product/home", customerProductController.getProductsCustomerHome)
router.get("/customer/product/all", customerProductController.getAllProductsCustomer)
router.get("/customer/product/one/:id", customerProductController.getSingleProductCustomer)

//Offer
router.get("/customer/offer/home", offerCustomerController.getHomeOffers);
router.get("/customer/offer/product/:productId", offerCustomerController.getOfferForProduct);

//Banner
router.get("/customer/banner/all", bannerCustomerController.getActiveBanners);

//Category
router.get("/customer/category/all", customerCategoryController.getAllCategories)
router.get("/customer/category/one/:categoryId", customerCategoryController.getCategoryById)

//Review
router.post("/customer/review/add/:productId", protectRoute, allowAccess(["customer"]), uploadReviewPhoto, customerProductController.addReviewCustomer)

//Cart
router.post("/customer/cart/add", protectRoute, allowAccess(["customer"]), cartController.addToCart)
router.get("/customer/cart/items", protectRoute, allowAccess(["customer"]), cartController.getCart)
router.put("/customer/cart/item/remove", protectRoute, allowAccess(["customer"]), cartController.removeItem)
router.put("/customer/cart/item/update-quantity", protectRoute, allowAccess(["customer"]), cartController.updateQuantity)
router.delete("/customer/cart/clear", protectRoute, allowAccess(["customer"]), cartController.clearCart)

// wishlist
router.post("/customer/wishlist/add", protectRoute, allowAccess(["customer"]), wishlistController.addToWishlist);
router.get("/customer/wishlist", protectRoute, allowAccess(["customer"]), wishlistController.getWishlist);
router.delete("/customer/wishlist/remove/:productId", protectRoute, allowAccess(["customer"]), wishlistController.removeFromWishlist);
router.delete("/customer/wishlist/clear", protectRoute, allowAccess(["customer"]), wishlistController.clearWishlist);
router.get("/customer/wishlist/check/:productId", protectRoute, allowAccess(["customer"]), wishlistController.checkWishlistProduct);

// Guest endpoints never grant access to an account or order history.
const guestCheckout = (req, res, next) => {
  req.guestCheckout = true;
  next();
};
router.post("/customer/order/guest/create", limit(5), challenge, guestCheckout, orderController.placeOrder);
router.post("/customer/order/guest/verify-payment", limit(20), guestCheckout, orderController.verifyPaymentStatus);

//order
router.post("/customer/order/create", protectRoute, allowAccess(["customer"]), limit(5, 1, perCustomer), orderController.placeOrder)
// router.get("/customer/order/verify-payment/:order_id", protectRoute, allowAccess(["customer"]), orderController.verifyPaymentStatus)
router.post("/customer/order/verify-payment", protectRoute, allowAccess(["customer"]), orderController.verifyPaymentStatus)
router.get("/customer/order/all/:customerId", protectRoute, allowAccess(["customer"]), owner, orderController.getCustomerAllOrders)
router.get("/customer/order/one/:customerId/:orderId", protectRoute, allowAccess(["customer"]), owner, orderController.getCustomerOrderById)
// Guest carts can preview public promotions. Order creation still validates the coupon.
router.post("/customer/coupon/validate", (req, res, next) =>
  req.headers.authorization ? protectRoute(req, res, next) : next(), orderController.validateCoupon)
router.get("/customer/coupon/list", orderController.getActiveCoupons)

router.get("/payment/status/:payment_id", protectRoute, allowAccess(["admin", "customer"]), async (req, res, next) => {
  try {
    if (req.user.role !== "admin" && !await Order.exists({ customer: req.id,
      "payment.payment_details.razorpay_payment_id": req.params.payment_id })) return res.sendStatus(404);
    next();
  } catch (error) { next(error); }
}, paymentController.checkPaymentStatus);

router.get("/blog", customerController.getBlogs)
router.get("/blog/:id", customerController.getBlog)
router.post("/contact/sent", createContact);
router.post("/affiliate/join", createAffiliate);
router.get("/gallery", getAllGalleryMainWeb);

router.get("/order/invoice/:orderId", protectRoute, allowAccess(["admin", "customer"]), async (req, res, next) => {
  const orderId = req.params.orderId;
  const query = { _id: orderId };
  if (req.user.role === "customer") query.customer = req.id;
  let order;
  try { order = await Order.findOne(query).lean().populate("items.product"); }
  catch (error) { return next(error); }
  if (!order) return res.sendStatus(404);

  paymentController.generateInvoicePDF(order, (err, filePath) => {
    if (err) {
      return res.status(500).json({ message: "Error generating invoice." });
    }
    res.download(filePath);
  });
});

module.exports = router
