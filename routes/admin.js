const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const Review = require("../models/Review");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const { requireRoleApi } = require("../middleware/requireAuth");
const { logActivity, revokeUserSessions, getBaseUrl } = require("../utils/activity");
const { notifyUser } = require("../utils/notify");
const { sendOrderStatusEmail, sendOrderCancelledEmail } = require("../utils/mailer");

const router = express.Router();

router.use(requireRoleApi("admin"));

const ALLOWED_ROLES = ["customer", "employee", "admin"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// GET /api/admin/overview
router.get("/overview", async (req, res) => {
  try {
    const [
      revenueAgg,
      totalOrders,
      pendingOrders,
      deliveredOrders,
      customersCount,
      employeesCount,
      adminsCount,
      activeProducts,
      activeCoupons,
      totalReviews,
      recentOrders,
    ] = await Promise.all([
      Order.aggregate([
        { $match: { status: { $ne: "Cancelled" } } },
        { $group: { _id: null, totalRevenue: { $sum: "$total" } } },
      ]),
      Order.countDocuments(),
      Order.countDocuments({ status: { $in: ["Processing", "Confirmed"] } }),
      Order.countDocuments({ status: "Delivered" }),
      User.countDocuments({ role: "customer" }),
      User.countDocuments({ role: "employee" }),
      User.countDocuments({ role: "admin" }),
      Product.countDocuments({ isActive: true }),
      Coupon.countDocuments({ isActive: true }),
      Review.countDocuments(),
      Order.find({})
        .populate("user", "firstName lastName email")
        .sort({ createdAt: -1 })
        .limit(8),
    ]);

    res.json({
      stats: {
        totalRevenue: revenueAgg[0]?.totalRevenue || 0,
        totalOrders,
        pendingOrders,
        deliveredOrders,
        customersCount,
        employeesCount,
        adminsCount,
        activeProducts,
        activeCoupons,
        totalReviews,
      },
      recentOrders,
    });
  } catch (err) {
    console.error("Admin overview error:", err);
    res.status(500).json({ error: "Could not load admin overview." });
  }
});

// ===========================================================
// USER & ROLE MANAGEMENT
// ===========================================================
router.get("/users", async (req, res) => {
  try {
    const filter = {};
    if (req.query.role && ALLOWED_ROLES.includes(req.query.role)) {
      filter.role = req.query.role;
    }
    const [users, orderAgg] = await Promise.all([
      User.find(filter)
        .select("-password -resetPasswordTokenHash -resetPasswordExpiresAt -otpChallenge -totpSetupKey")
        .sort({ createdAt: -1 }),
      Order.aggregate([
        {
          $group: {
            _id: "$user",
            orderCount: { $sum: 1 },
            totalSpent: {
              $sum: { $cond: [{ $ne: ["$status", "Cancelled"] }, "$total", 0] },
            },
            lastOrderAt: { $max: "$createdAt" },
          },
        },
      ]),
    ]);

    const aggMap = new Map(orderAgg.map((a) => [String(a._id), a]));
    const enriched = users.map((u) => {
      const obj = u.toObject();
      const s = aggMap.get(String(u._id)) || { orderCount: 0, totalSpent: 0, lastOrderAt: null };
      obj.orderCount = s.orderCount;
      obj.totalSpent = s.totalSpent;
      obj.lastOrderAt = s.lastOrderAt;
      obj.passwordStatus = u.authProvider !== "local" && !u.createdAt ? "OAuth" : "Encrypted (bcrypt)";
      return obj;
    });

    res.json({ users: enriched });
  } catch (err) {
    console.error("Admin users error:", err);
    res.status(500).json({ error: "Could not load users." });
  }
});

router.post("/users", async (req, res) => {
  try {
    const { firstName, lastName, email, password, role, phone } = req.body;
    const cleanEmail = String(email || "").toLowerCase().trim();
    const targetRole = String(role || "employee").trim();

    if (!firstName || !cleanEmail || !password) {
      return res.status(400).json({ error: "First name, email and password are required." });
    }
    if (!EMAIL_RE.test(cleanEmail)) return res.status(400).json({ error: "Please enter a valid email address." });
    if (!ALLOWED_ROLES.includes(targetRole)) return res.status(400).json({ error: "Invalid role." });
    if (String(password).length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });

    const existing = await User.findOne({ email: cleanEmail });
    if (existing) return res.status(409).json({ error: "A user with this email already exists." });

    const hashedPassword = await bcrypt.hash(String(password), 10);
    const user = await User.create({
      firstName: String(firstName).trim().slice(0, 60),
      lastName: String(lastName || "").trim().slice(0, 60),
      email: cleanEmail,
      phone: String(phone || "").trim().slice(0, 20),
      password: hashedPassword,
      role: targetRole,
      isActive: true,
      emailVerified: true,
      authProvider: "local",
    });

    await logActivity(req.session.userId, "user_created", `Created ${targetRole}: ${cleanEmail}`);
    res.status(201).json({
      success: true,
      user: {
        _id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
        createdAt: user.createdAt,
      },
    });
  } catch (err) {
    console.error("Admin create user error:", err);
    res.status(500).json({ error: "Could not create user." });
  }
});

router.put("/users/:id/role", async (req, res) => {
  try {
    const newRole = String(req.body.role || "").trim();
    if (!ALLOWED_ROLES.includes(newRole)) return res.status(400).json({ error: "Invalid role." });
    if (String(req.params.id) === String(req.session.userId) && newRole !== "admin") {
      return res.status(400).json({ error: "You cannot remove your own admin role." });
    }
    const user = await User.findByIdAndUpdate(req.params.id, { role: newRole }, { new: true }).select("-password -resetPasswordTokenHash");
    if (!user) return res.status(404).json({ error: "User not found." });
    await logActivity(req.session.userId, "role_changed", `${user.email} → ${newRole}`);
    res.json({ success: true, user });
  } catch (err) {
    console.error("Admin change role error:", err);
    res.status(500).json({ error: "Could not update user role." });
  }
});

router.put("/users/:id/status", async (req, res) => {
  try {
    const isActive = Boolean(req.body.isActive);
    if (String(req.params.id) === String(req.session.userId) && !isActive) {
      return res.status(400).json({ error: "You cannot suspend your own account." });
    }
    const user = await User.findByIdAndUpdate(req.params.id, { isActive }, { new: true }).select("-password -resetPasswordTokenHash");
    if (!user) return res.status(404).json({ error: "User not found." });
    if (!isActive) await revokeUserSessions(user._id);
    await logActivity(req.session.userId, "user_status_changed", `${user.email} → ${isActive ? "active" : "suspended"}`);
    res.json({ success: true, user });
  } catch (err) {
    console.error("Admin status error:", err);
    res.status(500).json({ error: "Could not update account status." });
  }
});

// GET /api/admin/users/:id/details -> complete non-sensitive user profile, orders, addresses & activity
router.get("/users/:id/details", async (req, res) => {
  try {
    const user = await User.findById(req.params.id).select(
      "-password -resetPasswordTokenHash -resetPasswordExpiresAt -otpChallenge -totpSetupKey"
    );
    if (!user) return res.status(404).json({ error: "User not found." });

    const orders = await Order.find({ user: user._id }).sort({ createdAt: -1 }).limit(15);
    res.json({ user, orders });
  } catch (err) {
    console.error("Admin user details error:", err);
    res.status(500).json({ error: "Could not load user details." });
  }
});

// ===========================================================
// ADMIN NOTIFICATIONS & PLATFORM AUDIT LOGS
// ===========================================================
router.get("/notifications", async (req, res) => {
  try {
    const notifications = await Notification.find({ audience: "admin" }).sort({ createdAt: -1 }).limit(100);
    const unreadCount = await Notification.countDocuments({ audience: "admin", isRead: false });
    res.json({ notifications, unreadCount });
  } catch (err) {
    console.error("Admin notifications error:", err);
    res.status(500).json({ error: "Could not load admin notifications." });
  }
});

router.post("/notifications/read-all", async (req, res) => {
  try {
    await Notification.updateMany({ audience: "admin", isRead: false }, { $set: { isRead: true } });
    res.json({ success: true });
  } catch (err) {
    console.error("Admin read-all error:", err);
    res.status(500).json({ error: "Could not update notifications." });
  }
});

router.get("/audit", async (req, res) => {
  try {
    const filter = {};
    if (req.query.action) filter.action = String(req.query.action).trim();
    const logs = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(200);
    res.json({ logs });
  } catch (err) {
    console.error("Admin audit error:", err);
    res.status(500).json({ error: "Could not load audit logs." });
  }
});

// ===========================================================
// PAYMENTS & SETTLEMENTS LEDGER (Startup Finance View)
// ===========================================================
router.get("/payments", async (req, res) => {
  try {
    const orders = await Order.find({})
      .populate("user", "firstName lastName email phone")
      .sort({ createdAt: -1 })
      .limit(500);

    let grossRevenue = 0;
    let paidOnline = 0;
    let paidCod = 0;
    let pendingCod = 0;
    let refundedAmount = 0;

    for (const o of orders) {
      if (o.paymentStatus === "Refunded") {
        refundedAmount += Number(o.total || 0);
        continue;
      }
      if (o.status === "Cancelled") continue;

      grossRevenue += Number(o.total || 0);
      if (o.paymentMethod === "COD") {
        if (o.paymentStatus === "Paid") paidCod += Number(o.total || 0);
        else pendingCod += Number(o.total || 0);
      } else if (o.paymentStatus === "Paid") {
        paidOnline += Number(o.total || 0);
      }
    }

    // Standard Razorpay India fee estimate: 2% + 18% GST (= 2.36%) on online transactions
    const estimatedGatewayFee = Math.round(paidOnline * 0.0236);
    const estimatedNetSettlement = Math.max(0, paidOnline - estimatedGatewayFee);

    res.json({
      gateway: {
        razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
        webhookConfigured: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
        businessName: process.env.BUSINESS_NAME || "ArcMarket",
        businessEmail: process.env.BUSINESS_EMAIL || "support@arcmarket.in",
        businessGstin: process.env.BUSINESS_GSTIN || "Not configured",
        webhookUrl: `${process.env.BASE_URL || "https://arcmarket.onrender.com"}/api/payments/razorpay/webhook`,
      },
      summary: {
        grossRevenue,
        paidOnline,
        paidCod,
        pendingCod,
        refundedAmount,
        estimatedGatewayFee,
        estimatedNetSettlement,
      },
      transactions: orders.map((o) => ({
        _id: o._id,
        orderNumber: o.orderNumber || `ARC-${o._id.toString().slice(-6).toUpperCase()}`,
        paymentId: o.paymentId || "",
        razorpayOrderId: o.razorpayOrderId || "",
        paymentProvider: o.paymentProvider || "cod",
        paymentMethod: o.paymentMethod || "COD",
        paymentStatus: o.paymentStatus || "Pending",
        paymentMeta: o.paymentMeta || {},
        total: o.total,
        orderStatus: o.status,
        customerName: `${o.user?.firstName || ""} ${o.user?.lastName || ""}`.trim() || o.shippingAddress?.fullName || "Customer",
        customerEmail: o.user?.email || "",
        customerPhone: o.user?.phone || o.shippingAddress?.phone || "",
        shippingAddress: o.shippingAddress || {},
        createdAt: o.createdAt,
      })),
    });
  } catch (err) {
    console.error("Admin payments error:", err);
    res.status(500).json({ error: "Could not load payments ledger." });
  }
});

router.put("/payments/:orderId/status", async (req, res) => {
  try {
    const paymentStatus = String(req.body.paymentStatus || "").trim();
    if (!Order.PAYMENT_STATUSES.includes(paymentStatus)) {
      return res.status(400).json({ error: "Invalid payment status." });
    }
    const order = await Order.findById(req.params.orderId);
    if (!order) return res.status(404).json({ error: "Order not found." });

    order.paymentStatus = paymentStatus;
    order.statusHistory.push({
      status: order.status,
      note: `Payment marked "${paymentStatus}" by Admin`,
      updatedBy: req.session.userId,
      at: new Date(),
    });
    await order.save();
    await logActivity(req.session.userId, "payment_status_updated", `${order.orderNumber} → ${paymentStatus}`, req.ip);

    res.json({ success: true, order });
  } catch (err) {
    console.error("Admin payment status error:", err);
    res.status(500).json({ error: "Could not update payment status." });
  }
});

// ===========================================================
// CSV EXPORTS (Users / Orders / Payments — for Excel, CA & CRM)
// ===========================================================
function csvEscape(v) {
  const s = String(v ?? "").replace(/"/g, '""');
  return `"${s}"`;
}

router.get("/export/:type", async (req, res) => {
  try {
    const type = req.params.type;
    let headers = [];
    let rows = [];

    if (type === "users") {
      const users = await User.find({}).select("-password -resetPasswordTokenHash -otpChallenge -totpSetupKey").sort({ createdAt: -1 });
      headers = ["ID", "First Name", "Last Name", "Email", "Phone", "Gender", "DOB", "City", "State", "Pincode", "Country", "Role", "Provider", "Email Verified", "Phone Verified", "Arc Points", "Active", "Joined"];
      rows = users.map((u) => [
        u._id, u.firstName, u.lastName, u.email, u.phone, u.gender, u.dob, u.city, u.state, u.pincode, u.country,
        u.role, u.authProvider, u.emailVerified, u.phoneVerified, u.arcPoints, u.isActive, u.createdAt?.toISOString(),
      ]);
    } else if (type === "orders" || type === "payments") {
      const orders = await Order.find({}).populate("user", "firstName lastName email phone").sort({ createdAt: -1 });
      headers = ["Order Number", "Date", "Customer Name", "Customer Email", "Customer Phone", "Items", "Address", "Subtotal", "Shipping", "Discount", "Coupon", "Points Used", "Total", "Payment Method", "Payment Status", "Payment Provider", "Txn ID", "Order Status", "Tracking ID"];
      rows = orders.map((o) => [
        o.orderNumber || o._id,
        o.createdAt?.toISOString(),
        `${o.user?.firstName || ""} ${o.user?.lastName || ""}`.trim(),
        o.user?.email || "",
        o.user?.phone || o.shippingAddress?.phone || "",
        (o.items || []).map((i) => `${i.name} (${i.size || "Std"}) x${i.qty}`).join(" | "),
        [o.shippingAddress?.fullName, o.shippingAddress?.line1, o.shippingAddress?.city, o.shippingAddress?.state, o.shippingAddress?.pincode].filter(Boolean).join(", "),
        o.subtotal || o.total,
        o.shippingFee || 0,
        o.discount || 0,
        o.couponCode || "",
        o.pointsUsed || 0,
        o.total,
        o.paymentMethod || "COD",
        o.paymentStatus || "Pending",
        o.paymentProvider || "cod",
        o.paymentId || "",
        o.status,
        o.trackingId || "",
      ]);
    } else {
      return res.status(400).json({ error: "Invalid export type. Use users, orders, or payments." });
    }

    const csv = [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="arcmarket-${type}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    console.error("CSV export error:", err);
    res.status(500).json({ error: "Could not export CSV." });
  }
});

// ===========================================================
// PRODUCT CATALOG CRUD
// ===========================================================
router.get("/products", async (req, res) => {
  try {
    const products = await Product.find({}).sort({ createdAt: -1 });
    res.json({ products });
  } catch (err) {
    console.error("Admin products error:", err);
    res.status(500).json({ error: "Could not load products." });
  }
});

router.post("/products", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const brand = String(req.body.brand || "ArcMarket").trim().slice(0, 60);
    const price = Number(req.body.price);
    const mrp = req.body.mrp !== undefined && req.body.mrp !== "" ? Number(req.body.mrp) : price;
    const stock = req.body.stock === undefined ? 25 : Number(req.body.stock);
    const category = String(req.body.category || "Luxury").trim().slice(0, 50);
    const page = ["index", "new", "catalog"].includes(req.body.page) ? req.body.page : "catalog";
    const image = String(req.body.image || "image/dress.jpg").trim().slice(0, 300);
    const badge = String(req.body.badge || "").trim().slice(0, 20);
    const description = String(req.body.description || "").trim().slice(0, 500);
    const tags = Array.isArray(req.body.tags)
      ? req.body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
      : String(req.body.tags || "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
    const sizes = Array.isArray(req.body.sizes)
      ? req.body.sizes.map((s) => String(s).trim()).filter(Boolean)
      : String(req.body.sizes || "").split(",").map((s) => s.trim()).filter(Boolean);

    if (!name || name.length > 150) return res.status(400).json({ error: "Valid product name is required." });
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: "Price must be a valid non-negative number." });
    if (!Number.isInteger(stock) || stock < 0) return res.status(400).json({ error: "Stock must be a non-negative integer." });

    const exists = await Product.findOne({ name });
    if (exists) return res.status(409).json({ error: "A product with this name already exists." });

    const product = await Product.create({
      name,
      slug: Product.makeSlug(name),
      brand,
      price,
      mrp: Number.isFinite(mrp) && mrp >= price ? mrp : price,
      stock,
      category,
      page,
      image,
      badge,
      description,
      tags,
      sizes: sizes.length ? sizes : ["Standard"],
      isActive: true,
    });
    res.status(201).json({ success: true, product });
  } catch (err) {
    console.error("Admin create product error:", err);
    res.status(500).json({ error: "Could not create product." });
  }
});

router.put("/products/:id", async (req, res) => {
  try {
    const update = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name || name.length > 150) return res.status(400).json({ error: "Invalid product name." });
      update.name = name;
      update.slug = Product.makeSlug(name);
    }
    if (req.body.brand !== undefined) update.brand = String(req.body.brand).trim().slice(0, 60);
    if (req.body.price !== undefined) {
      const price = Number(req.body.price);
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: "Invalid price." });
      update.price = price;
    }
    if (req.body.mrp !== undefined) {
      const mrp = Number(req.body.mrp);
      if (Number.isFinite(mrp) && mrp >= 0) update.mrp = mrp;
    }
    if (req.body.stock !== undefined) {
      const stock = Number(req.body.stock);
      if (!Number.isInteger(stock) || stock < 0) return res.status(400).json({ error: "Invalid stock." });
      update.stock = stock;
    }
    if (req.body.category !== undefined) update.category = String(req.body.category).trim().slice(0, 50);
    if (req.body.page && ["index", "new", "catalog"].includes(req.body.page)) update.page = req.body.page;
    if (req.body.image !== undefined) update.image = String(req.body.image).trim().slice(0, 300);
    if (req.body.badge !== undefined) update.badge = String(req.body.badge).trim().slice(0, 20);
    if (req.body.description !== undefined) update.description = String(req.body.description).trim().slice(0, 500);
    if (req.body.tags !== undefined) {
      update.tags = Array.isArray(req.body.tags)
        ? req.body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
        : String(req.body.tags).split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
    }
    if (req.body.sizes !== undefined) {
      const sizes = Array.isArray(req.body.sizes)
        ? req.body.sizes.map((s) => String(s).trim()).filter(Boolean)
        : String(req.body.sizes).split(",").map((s) => s.trim()).filter(Boolean);
      update.sizes = sizes.length ? sizes : ["Standard"];
    }
    if (typeof req.body.isActive === "boolean") update.isActive = req.body.isActive;

    const product = await Product.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!product) return res.status(404).json({ error: "Product not found." });
    res.json({ success: true, product });
  } catch (err) {
    console.error("Admin update product error:", err);
    res.status(500).json({ error: "Could not update product." });
  }
});

router.delete("/products/:id", async (req, res) => {
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found." });
    res.json({ success: true });
  } catch (err) {
    console.error("Admin delete product error:", err);
    res.status(500).json({ error: "Could not delete product." });
  }
});

// ===========================================================
// COUPONS CRUD
// ===========================================================
router.get("/coupons", async (req, res) => {
  try {
    const coupons = await Coupon.find({}).sort({ createdAt: -1 });
    res.json({ coupons });
  } catch (err) {
    console.error("Admin coupons error:", err);
    res.status(500).json({ error: "Could not load coupons." });
  }
});

router.post("/coupons", async (req, res) => {
  try {
    const code = String(req.body.code || "").toUpperCase().trim().replace(/[^A-Z0-9_-]/g, "");
    const discountType = req.body.discountType === "flat" ? "flat" : "percent";
    const value = Number(req.body.value);
    const minOrder = Number(req.body.minOrder || 0);
    const maxDiscount = Number(req.body.maxDiscount || 0);
    const usageLimit = Number(req.body.usageLimit || 0);
    const description = String(req.body.description || "").trim().slice(0, 150);
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;

    if (!code || code.length < 3) return res.status(400).json({ error: "Coupon code must be at least 3 characters." });
    if (!Number.isFinite(value) || value < 1) return res.status(400).json({ error: "Discount value must be positive." });
    if (discountType === "percent" && value > 90) return res.status(400).json({ error: "Percent discount cannot exceed 90%." });

    const existing = await Coupon.findOne({ code });
    if (existing) return res.status(409).json({ error: "Coupon code already exists." });

    const coupon = await Coupon.create({
      code,
      description,
      discountType,
      value,
      minOrder: Math.max(0, minOrder),
      maxDiscount: Math.max(0, maxDiscount),
      usageLimit: Math.max(0, Math.round(usageLimit)),
      expiresAt,
      isActive: true,
    });
    res.status(201).json({ success: true, coupon });
  } catch (err) {
    console.error("Admin create coupon error:", err);
    res.status(500).json({ error: "Could not create coupon." });
  }
});

router.put("/coupons/:id", async (req, res) => {
  try {
    const update = {};
    if (typeof req.body.isActive === "boolean") update.isActive = req.body.isActive;
    if (req.body.description !== undefined) update.description = String(req.body.description).trim().slice(0, 150);
    const coupon = await Coupon.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!coupon) return res.status(404).json({ error: "Coupon not found." });
    res.json({ success: true, coupon });
  } catch (err) {
    console.error("Admin update coupon error:", err);
    res.status(500).json({ error: "Could not update coupon." });
  }
});

router.delete("/coupons/:id", async (req, res) => {
  try {
    await Coupon.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error("Admin delete coupon error:", err);
    res.status(500).json({ error: "Could not delete coupon." });
  }
});

// ===========================================================
// REVIEWS MODERATION
// ===========================================================
router.get("/reviews", async (req, res) => {
  try {
    const reviews = await Review.find({})
      .populate("product", "name slug")
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ reviews });
  } catch (err) {
    console.error("Admin reviews error:", err);
    res.status(500).json({ error: "Could not load reviews." });
  }
});

router.delete("/reviews/:id", async (req, res) => {
  try {
    const review = await Review.findByIdAndDelete(req.params.id);
    if (!review) return res.status(404).json({ error: "Review not found." });
    const agg = await Review.aggregate([
      { $match: { product: review.product } },
      { $group: { _id: "$product", avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]);
    await Product.findByIdAndUpdate(review.product, {
      ratingAvg: agg.length ? Math.round(agg[0].avg * 10) / 10 : 0,
      ratingCount: agg.length ? agg[0].count : 0,
    });
    res.json({ success: true });
  } catch (err) {
    console.error("Admin delete review error:", err);
    res.status(500).json({ error: "Could not delete review." });
  }
});

// ===========================================================
// ORDERS MANAGEMENT (Admin)
// ===========================================================
router.get("/orders", async (req, res) => {
  try {
    const filter = {};
    if (req.query.status && Order.STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const orders = await Order.find(filter)
      .populate("user", "firstName lastName email phone")
      .populate("updatedBy", "firstName lastName role")
      .sort({ createdAt: -1 })
      .limit(300);
    res.json({ orders });
  } catch (err) {
    console.error("Admin orders error:", err);
    res.status(500).json({ error: "Could not load orders." });
  }
});

router.put("/orders/:id/status", async (req, res) => {
  try {
    const status = String(req.body.status || "").trim();
    const note = String(req.body.note || "").trim().slice(0, 200);
    const trackingId = req.body.trackingId !== undefined ? String(req.body.trackingId).trim().slice(0, 60) : undefined;
    if (!Order.STATUSES.includes(status)) return res.status(400).json({ error: "Invalid order status." });

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });

    const prevStatus = order.status;
    const prevTrackingId = String(order.trackingId || "");
    order.status = status;
    if (trackingId !== undefined) order.trackingId = trackingId;
    if (status === "Delivered" && order.paymentMethod === "COD") order.paymentStatus = "Paid";
    if (status === "Cancelled") {
      order.cancelledAt = order.cancelledAt || new Date();
      if (note) order.cancelReason = note;
      if (order.paymentStatus === "Paid") order.paymentStatus = "Refunded";
    }
    order.updatedBy = req.session.userId;
    const historyNote = note || `Updated by Admin to ${status}${trackingId ? ` (Tracking: ${trackingId})` : ""}`;
    order.statusHistory.push({
      status,
      note: historyNote,
      updatedBy: req.session.userId,
      at: new Date(),
    });
    await order.save();

    const ordNum = order.orderNumber || `ARC-${order._id.toString().slice(-6).toUpperCase()}`;
    await logActivity(
      req.session.userId,
      "order_status_updated",
      `Admin updated ${ordNum} → ${status}${trackingId ? ` · Tracking: ${trackingId}` : ""}`,
      req.ip
    );

    const statusChanged = prevStatus !== status;
    const trackingChanged = trackingId !== undefined && trackingId !== prevTrackingId;
    if (statusChanged || trackingChanged || note) {
      await notifyUser(order.user, {
        category: "order",
        title: status === "Cancelled" ? `Order Cancelled — ${ordNum}` : `Order ${status} — ${ordNum}`,
        message: order.trackingId
          ? `Tracking ID: ${order.trackingId}${note ? ` · ${note}` : ""}`
          : historyNote,
        link: `order.html?id=${order._id}`,
      });

      const customer = await User.findById(order.user).select("firstName lastName email notifications");
      if (customer?.email && customer.notifications?.orderUpdates !== false) {
        const customerName = `${customer.firstName || ""} ${customer.lastName || ""}`.trim() || order.shippingAddress?.fullName;
        const orderUrl = `${getBaseUrl(req)}/order.html?id=${order._id}`;
        const emailPromise =
          status === "Cancelled"
            ? sendOrderCancelledEmail({ to: customer.email, name: customerName, order, reason: note || order.cancelReason, orderUrl })
            : sendOrderStatusEmail({ to: customer.email, name: customerName, order, note, orderUrl });
        emailPromise.catch((err) => console.error("Admin order update email error:", err.message));
      }
    }

    res.json({ success: true, order });
  } catch (err) {
    console.error("Admin order status error:", err);
    res.status(500).json({ error: "Could not update order status." });
  }
});

module.exports = router;
