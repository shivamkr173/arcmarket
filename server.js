require("dotenv").config();

const path = require("path");
const dns = require("dns");
const express = require("express");
const mongoose = require("mongoose");
const session = require("express-session");
const MongoStore = require("connect-mongo");

// Workaround for ISP/campus DNS blocking MongoDB Atlas SRV lookups
dns.setServers(["8.8.8.8", "8.8.4.4"]);

const Product = require("./models/Product");
const { seedCatalogIfEmpty } = require("./scripts/seed");

const productRoutes = require("./routes/products");
const paymentRoutes = require("./routes/payments");
const authRoutes = require("./routes/auth");
const oauthRoutes = require("./routes/oauth");
const accountRoutes = require("./routes/account");
const securityRoutes = require("./routes/security");
const notificationRoutes = require("./routes/notifications");
const employeeRoutes = require("./routes/employee");
const adminRoutes = require("./routes/admin");
const { requireAuthPage, requireRolePage } = require("./middleware/requireAuth");

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const SESSION_SECRET = process.env.SESSION_SECRET || (IS_PRODUCTION ? "" : "arcmarket-dev-secret-change-me");

app.set("trust proxy", 1);

if (!MONGODB_URI) {
  console.error("ERROR: MONGODB_URI .env file me set nahi hai. .env.example dekho.");
  process.exit(1);
}

if (!SESSION_SECRET) {
  console.error("ERROR: SESSION_SECRET must be set when NODE_ENV=production.");
  process.exit(1);
}

// Basic security headers (zero extra dependency)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// Connect to MongoDB & seed initial catalog + coupons idempotently
mongoose
  .connect(MONGODB_URI)
  .then(async () => {
    console.log("✅ MongoDB connected");
    try {
      const added = await seedCatalogIfEmpty();
      if (added > 0) console.log(`✅ Seeded ${added} catalog product(s)`);
    } catch (seedErr) {
      console.error("⚠️ Catalog seed warning:", seedErr.message);
    }
  })
  .catch((err) => {
    console.error("❌ MongoDB connection error:", err.message);
    process.exit(1);
  });

app.use(
  express.json({
    limit: "1mb",
    verify: (req, res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith("/api/payments/razorpay/webhook")) {
        req.rawBody = buf.toString("utf8");
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Sessions stored in MongoDB (connect-mongo)
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: MONGODB_URI }),
    cookie: {
      maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
      httpOnly: true,
      secure: IS_PRODUCTION,
      sameSite: "lax",
    },
  })
);

// OAuth routes (/auth/google, /auth/github, /api/oauth/status)
app.use(oauthRoutes);

// API routes
app.use("/api/products", productRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api", authRoutes);
app.use("/api", accountRoutes);
app.use("/api", securityRoutes);
app.use("/api/employee", employeeRoutes);
app.use("/api/admin", adminRoutes);

// ===========================================================
// Protected HTML pages (mounted BEFORE express.static)
// ===========================================================
// Customer panel
app.get("/dashboard.html", requireRolePage("customer"), (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

// Employee panel (accessible to employees and admins)
app.get("/employee.html", requireRolePage("employee", "admin"), (req, res) => {
  res.sendFile(path.join(__dirname, "public", "employee.html"));
});

// Admin panel (strictly admin only)
app.get("/admin.html", requireRolePage("admin"), (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// Shared authenticated account & order pages (all roles)
app.get("/checkout.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "checkout.html"));
});
app.get("/order.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "order.html"));
});
app.get("/notifications.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "notifications.html"));
});
app.get("/profile.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "profile.html"));
});
app.get("/security.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "security.html"));
});

// Static assets & public pages
app.use(express.static(path.join(__dirname, "public")));

app.listen(PORT, () => {
  console.log(`🚀 ArcMarket server running at http://localhost:${PORT}`);
});
