const express = require("express");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const { requireRoleApi } = require("../middleware/requireAuth");
const { logActivity, getBaseUrl } = require("../utils/activity");
const { notifyUser } = require("../utils/notify");
const { sendOrderStatusEmail, sendOrderCancelledEmail } = require("../utils/mailer");

const router = express.Router();

// Accessible to employees and admins (customers blocked with 403)
router.use(requireRoleApi("employee", "admin"));

// GET /api/employee/overview
router.get("/overview", async (req, res) => {
  try {
    const [
      totalOrders,
      processingCount,
      confirmedCount,
      shippedCount,
      outForDeliveryCount,
      deliveredCount,
      cancelledCount,
      lowStockProducts,
      totalCustomers,
      totalProducts,
    ] = await Promise.all([
      Order.countDocuments(),
      Order.countDocuments({ status: "Processing" }),
      Order.countDocuments({ status: "Confirmed" }),
      Order.countDocuments({ status: "Shipped" }),
      Order.countDocuments({ status: "Out for Delivery" }),
      Order.countDocuments({ status: "Delivered" }),
      Order.countDocuments({ status: "Cancelled" }),
      Product.find({ stock: { $lte: 10 }, isActive: true }).sort({ stock: 1 }).limit(10),
      User.countDocuments({ role: "customer" }),
      Product.countDocuments({ isActive: true }),
    ]);

    res.json({
      stats: {
        totalOrders,
        pendingOrders: processingCount + confirmedCount,
        inTransitOrders: shippedCount + outForDeliveryCount,
        deliveredOrders: deliveredCount,
        cancelledOrders: cancelledCount,
        lowStockCount: lowStockProducts.length,
        totalCustomers,
        totalProducts,
      },
      lowStockProducts,
    });
  } catch (err) {
    console.error("Employee overview error:", err);
    res.status(500).json({ error: "Could not load employee overview." });
  }
});

// GET /api/employee/orders?status=Processing&q=...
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
      .limit(200);

    const q = String(req.query.q || "").trim().toLowerCase();
    const filtered = q
      ? orders.filter((o) => {
          const idMatch = o._id.toString().toLowerCase().includes(q);
          const nameMatch = `${o.user?.firstName || ""} ${o.user?.lastName || ""}`.toLowerCase().includes(q);
          const emailMatch = (o.user?.email || "").toLowerCase().includes(q);
          const itemMatch = o.items.some((i) => i.name.toLowerCase().includes(q));
          return idMatch || nameMatch || emailMatch || itemMatch;
        })
      : orders;

    res.json({ orders: filtered });
  } catch (err) {
    console.error("Employee orders error:", err);
    res.status(500).json({ error: "Could not load orders." });
  }
});

// PUT /api/employee/orders/:id/status
router.put("/orders/:id/status", async (req, res) => {
  try {
    const status = String(req.body.status || "").trim();
    const note = String(req.body.note || "").trim().slice(0, 200);
    const trackingId = req.body.trackingId !== undefined ? String(req.body.trackingId).trim().slice(0, 60) : undefined;

    if (!Order.STATUSES.includes(status)) {
      return res.status(400).json({ error: "Invalid order status." });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ error: "Order not found." });
    }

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
    const historyNote = note || `Status updated to ${status}${trackingId ? ` (Tracking: ${trackingId})` : ""}`;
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
      `Order #${order._id.toString().slice(-6).toUpperCase()} → ${status}${trackingId ? ` · Tracking: ${trackingId}` : ""}`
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
        emailPromise.catch((err) => console.error("Order update email error:", err.message));
      }
    }

    res.json({ success: true, order });
  } catch (err) {
    console.error("Update order status error:", err);
    res.status(500).json({ error: "Could not update order status." });
  }
});

// GET /api/employee/products
router.get("/products", async (req, res) => {
  try {
    const products = await Product.find({}).sort({ category: 1, name: 1 });
    res.json({ products });
  } catch (err) {
    console.error("Employee products error:", err);
    res.status(500).json({ error: "Could not load products." });
  }
});

// PUT /api/employee/products/:id/stock
router.put("/products/:id/stock", async (req, res) => {
  try {
    const stock = Number(req.body.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 100000) {
      return res.status(400).json({ error: "Stock must be a non-negative integer." });
    }

    const update = { stock };
    if (typeof req.body.isActive === "boolean") {
      update.isActive = req.body.isActive;
    }

    const product = await Product.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!product) {
      return res.status(404).json({ error: "Product not found." });
    }

    res.json({ success: true, product });
  } catch (err) {
    console.error("Update stock error:", err);
    res.status(500).json({ error: "Could not update stock." });
  }
});

// GET /api/employee/customers (read-only lookup, no sensitive auth fields)
router.get("/customers", async (req, res) => {
  try {
    const customers = await User.find({ role: "customer" })
      .select("firstName lastName email phone city state isActive createdAt arcPoints")
      .sort({ createdAt: -1 })
      .limit(200);

    const orderStats = await Order.aggregate([
      {
        $group: {
          _id: "$user",
          orderCount: { $sum: 1 },
          totalSpent: { $sum: "$total" },
        },
      },
    ]);
    const statsMap = new Map(orderStats.map((s) => [String(s._id), s]));

    const result = customers.map((c) => {
      const s = statsMap.get(String(c._id)) || { orderCount: 0, totalSpent: 0 };
      return {
        _id: c._id,
        firstName: c.firstName,
        lastName: c.lastName,
        email: c.email,
        phone: c.phone || "",
        city: c.city || "",
        state: c.state || "",
        isActive: c.isActive !== false,
        arcPoints: c.arcPoints || 0,
        orderCount: s.orderCount,
        totalSpent: s.totalSpent,
        createdAt: c.createdAt,
      };
    });

    res.json({ customers: result });
  } catch (err) {
    console.error("Employee customers error:", err);
    res.status(500).json({ error: "Could not load customers." });
  }
});

module.exports = router;
