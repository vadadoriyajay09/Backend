require("dotenv").config();
const { validateEnv } = require("./utils/envValidation");
validateEnv();

const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const morgan = require("morgan");
const mongoSanitize = require("express-mongo-sanitize");
const xss = require("xss-clean");
const rateLimit = require("express-rate-limit");
const hpp = require("hpp");
const errorMiddleware = require("./errors/error");

const app = express();
app.set("trust proxy", 1);
app.set("json replacer", (key, value) => key === "razorpay_signature" ? undefined : value);
const server = http.createServer(app);

// ==================== 🛡 SECURITY MIDDLEWARE ====================

// Add HTTP security headers
app.use(helmet());

app.use(compression());

// CORS setup (configure your frontend origin in production)
const allowedOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests without an Origin header
      if (!origin) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Not allowed by CORS"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Turnstile-Token", "Idempotency-Key"],
    credentials: true,
  })
);
// app.use(
//   cors({
//     origin: process.env.CORS_ORIGIN || "*",
//     methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
//     allowedHeaders: ["Content-Type", "Authorization", "X-Turnstile-Token", "Idempotency-Key"],
//     credentials: true,
//   })
// );

// Limit repeated requests to public APIs (brute-force / DDoS protection)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // limit each IP to 1000 requests per windowMs
  message: {
    success: false,
    message: "Too many requests from this IP, please try again later.",
  },
});
app.use("/api", limiter);
const storefront = require("./middleware/storefront");
// Apply privacy filtering even for non-cached requests and alternate route casing.
app.use("/api/v1/customer", (req, res, next) => {
  const send = res.json.bind(res);
  res.json = value => {
    if (res.statusCode !== 200 || !value?.success || !/^\/(product|wishlist|order|offer|category)\//i.test(req.path))
      return send(value);
    return res.type("json").send(JSON.stringify(value, storefront.publicFields));
  };
  next();
});
// Signature verification requires the exact bytes received, before JSON parsing.
app.post("/api/v1/payment/razorpay/webhook", express.raw({ type: "application/json", limit: "128kb" }),
  require("./controllers/customer/orderController").paymentWebhook);
app.use("/api/v1/admin/blog", express.json({ limit: "2mb" }));
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: false, limit: "128kb", parameterLimit: 200 }));
app.use("/api/v1", storefront.validate);
app.use(mongoSanitize());
app.use("/api/v1/customer", xss());
app.use(hpp({ whitelist: ["category"] }));
// Discounts are applied in the cart before order creation. Prevent double discounts.
app.get("/api/v1/payment/magic/promotions", (req, res) => res.json({ promotions: [] }));
app.get("/api/v1/payment/magic/promotions/apply", (req, res) => res.json({
  failure_code: "REQUIREMENT_NOT_MET", failure_reason: "Apply coupons in your cart before checkout."
}));
app.route("/api/v1/payment/magic/shipping")
  .get(require("./utils/magicCheckout").shipping)
  .post(require("./utils/magicCheckout").shipping);
app.use("/api/v1", storefront.publicCache);

// Hide detailed Express info in errors
app.disable("x-powered-by");

// Log requests (only in development)
if (process.env.NODE_ENV !== "production") {
  app.use(morgan("dev"));
}

// ==================== 🚀 ROUTES ====================

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "🚀 Nutrajun Secure API is running safely.",
  });
});

const routeIndex = require("./routes/index");
app.use("/api/v1", routeIndex);

// Stable media URLs for private Railway Bucket objects (302 to presigned URL)
app.use("/media", require("./routes/mediaRoute"));

// Handle undefined routes (404)
app.all("*", (req, res) => {
  res.status(404).json({
    success: false,
    message: `Can't find ${req.originalUrl} on this server.`,
  });
});

// ==================== 🧱 ERROR HANDLER ====================
app.use(errorMiddleware);

// ==================== ⚡ EXIT HANDLERS ====================
process.on("uncaughtException", (err) => {
  console.error("UNCAUGHT EXCEPTION 💥 Shutting down...");
  console.error(err.name, err.message);
  process.exit(1);
});

process.on("unhandledRejection", (err) => {
  console.error("UNHANDLED REJECTION 💥 Shutting down...");
  console.error(err.name, err.message);
  server.close(() => process.exit(1));
});

process.on("SIGTERM", () => {
  console.log("👋 SIGTERM RECEIVED. Shutting down gracefully.");
  server.close(() => console.log("💤 Process terminated."));
});

process.on("exit", () => console.log("🛑 App exiting..."));

// ==================== EXPORT ====================
module.exports = { app, server };
