const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const { requireRoleApi } = require("../middleware/requireAuth");
const { logActivity, revokeUserSessions } = require("../utils/activity");

const router = express.Router();

// Strictly admin-only routes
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
      Order.find({})
        .populate("user", "firstName lastName email")
        .sort({ createdAt: -1 })
        .limit(8),
    ]);

    const totalRevenue = revenueAgg[0]?.totalRevenue || 0;

    res.json({
      stats: {
        totalRevenue,
        totalOrders,
        pendingOrders,
        deliveredOrders,
        customersCount,
        employeesCount,
        adminsCount,
        activeProducts,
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

    const users = await User.find(filter)
      .select("-password -resetPasswordTokenHash -resetPasswordExpiresAt -activityLog")
      .sort({ createdAt: -1 });

    res.json({ users });
  } catch (err) {
    console.error("Admin users error:", err);
    res.status(500).json({ error: "Could not load users." });
  }
});

// POST /api/admin/users -> create customer / employee / admin account
router.post("/users", async (req, res) => {
  try {
    const { firstName, lastName, email, password, role, phone } = req.body;
    const cleanEmail = String(email || "").toLowerCase().trim();
    const targetRole = String(role || "employee").trim();

    if (!firstName || !cleanEmail || !password) {
      return res.status(400).json({ error: "First name, email and password are required." });
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (!ALLOWED_ROLES.includes(targetRole)) {
      return res.status(400).json({ error: "Invalid role." });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(409).json({ error: "A user with this email already exists." });
    }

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

// PUT /api/admin/users/:id/role
router.put("/users/:id/role", async (req, res) => {
  try {
    const newRole = String(req.body.role || "").trim();
    if (!ALLOWED_ROLES.includes(newRole)) {
      return res.status(400).json({ error: "Invalid role." });
    }
    if (String(req.params.id) === String(req.session.userId) && newRole !== "admin") {
      return res.status(400).json({ error: "You cannot remove your own admin role." });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role: newRole },
      { new: true }
    ).select("-password -resetPasswordTokenHash");

    if (!user) {
      return res.status(404).json({ error: "User not found." });
    }

    await logActivity(req.session.userId, "role_changed", `${user.email} → ${newRole}`);
    res.json({ success: true, user });
  } catch (err) {
    console.error("Admin change role error:", err);
    res.status(500).json({ error: "Could not update user role." });
  }
});

// PUT /api/admin/users/:id/status (activate / suspend)
router.put("/users/:id/status", async (req, res) => {
  try {
    const isActive = Boolean(req.body.isActive);
    if (String(req.params.id) === String(req.session.userId) && !isActive) {
      return res.status(400).json({ error: "You cannot suspend your own account." });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { isActive },
      { new: true }
    ).select("-password -resetPasswordTokenHash");

    if (!user) {
      return res.status(404).json({ error: "User not found." });
    }

    if (!isActive) {
      await revokeUserSessions(user._id);
    }
    await logActivity(req.session.userId, "user_status_changed", `${user.email} → ${isActive ? "active" : "suspended"}`);

    res.json({ success: true, user });
  } catch (err) {
    console.error("Admin status error:", err);
    res.status(500).json({ error: "Could not update account status." });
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
    const price = Number(req.body.price);
    const stock = req.body.stock === undefined ? 25 : Number(req.body.stock);
    const category = String(req.body.category || "Luxury").trim().slice(0, 50);
    const page = ["index", "new", "catalog"].includes(req.body.page) ? req.body.page : "catalog";
    const description = String(req.body.description || "").trim().slice(0, 500);

    if (!name || name.length > 150) {
      return res.status(400).json({ error: "Valid product name is required." });
    }
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: "Price must be a valid non-negative number." });
    }
    if (!Number.isInteger(stock) || stock < 0) {
      return res.status(400).json({ error: "Stock must be a non-negative integer." });
    }

    const exists = await Product.findOne({ name });
    if (exists) {
      return res.status(409).json({ error: "A product with this name already exists." });
    }

    const product = await Product.create({ name, price, stock, category, page, description, isActive: true });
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
    }
    if (req.body.price !== undefined) {
      const price = Number(req.body.price);
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: "Invalid price." });
      update.price = price;
    }
    if (req.body.stock !== undefined) {
      const stock = Number(req.body.stock);
      if (!Number.isInteger(stock) || stock < 0) return res.status(400).json({ error: "Invalid stock." });
      update.stock = stock;
    }
    if (req.body.category !== undefined) update.category = String(req.body.category).trim().slice(0, 50);
    if (req.body.description !== undefined) update.description = String(req.body.description).trim().slice(0, 500);
    if (typeof req.body.isActive === "boolean") update.isActive = req.body.isActive;

    const product = await Product.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!product) {
      return res.status(404).json({ error: "Product not found." });
    }
    res.json({ success: true, product });
  } catch (err) {
    console.error("Admin update product error:", err);
    res.status(500).json({ error: "Could not update product." });
  }
});

router.delete("/products/:id", async (req, res) => {
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) {
      return res.status(404).json({ error: "Product not found." });
    }
    res.json({ success: true });
  } catch (err) {
    console.error("Admin delete product error:", err);
    res.status(500).json({ error: "Could not delete product." });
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
    if (!Order.STATUSES.includes(status)) {
      return res.status(400).json({ error: "Invalid order status." });
    }

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });

    order.status = status;
    order.updatedBy = req.session.userId;
    order.statusHistory.push({
      status,
      note: note || `Updated by Admin to ${status}`,
      updatedBy: req.session.userId,
      at: new Date(),
    });
    await order.save();

    res.json({ success: true, order });
  } catch (err) {
    console.error("Admin order status error:", err);
    res.status(500).json({ error: "Could not update order status." });
  }
});

module.exports = router;
