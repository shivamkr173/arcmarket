const express = require("express");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const { requireAuthApi } = require("../middleware/requireAuth");
const { notifyUser, notifyAdmins, recordAuditEvent } = require("../utils/notify");
const { getBaseUrl } = require("../utils/activity");
const { sendOrderConfirmationEmail, sendOrderCancelledEmail } = require("../utils/mailer");

const router = express.Router();

const FREE_SHIPPING_THRESHOLD = 1499;
const SHIPPING_FEE = 99;

router.use(requireAuthApi);

// Compute coupon discount against a subtotal
function calculateCouponDiscount(coupon, subtotal) {
  if (!coupon || !coupon.isActive) return { valid: false, error: "Invalid or inactive coupon code." };
  if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
    return { valid: false, error: "This coupon has expired." };
  }
  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
    return { valid: false, error: "This coupon has reached its usage limit." };
  }
  if (subtotal < coupon.minOrder) {
    return { valid: false, error: `Minimum order of ₹${coupon.minOrder.toLocaleString("en-IN")} required for ${coupon.code}.` };
  }

  let discount = 0;
  if (coupon.discountType === "percent") {
    discount = Math.round((subtotal * coupon.value) / 100);
    if (coupon.maxDiscount > 0) discount = Math.min(discount, coupon.maxDiscount);
  } else {
    discount = Math.round(coupon.value);
  }
  discount = Math.min(discount, subtotal);
  return { valid: true, discount };
}

// ===========================================================
// SERVER-SYNCED CART
// ===========================================================
router.get("/cart", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("cart");
    res.json({ cart: user.cart || [] });
  } catch (err) {
    console.error("Get cart error:", err);
    res.status(500).json({ error: "Could not load bag." });
  }
});

// Replace/sync entire bag from client (merges items safely against Product DB)
router.post("/cart/sync", async (req, res) => {
  try {
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    const merged = new Map();

    for (const raw of rawItems.slice(0, 30)) {
      const name = String(raw.name || "").trim();
      const size = String(raw.size || "Standard").trim().slice(0, 30);
      const qty = Math.min(Math.max(Math.round(Number(raw.qty) || 1), 1), 50);
      if (!name) continue;

      const dbProduct = await Product.findOne({ name, isActive: true });
      if (!dbProduct) continue;

      const key = `${dbProduct.name}::${size}`;
      const existing = merged.get(key);
      if (existing) {
        existing.qty = Math.min(existing.qty + qty, 50);
      } else {
        merged.set(key, {
          productId: dbProduct._id,
          name: dbProduct.name,
          price: dbProduct.price,
          size,
          qty,
          image: dbProduct.image || "image/dress.jpg",
        });
      }
    }

    const user = await User.findById(req.session.userId);
    user.cart = Array.from(merged.values());
    await user.save();

    res.json({ success: true, cart: user.cart });
  } catch (err) {
    console.error("Sync cart error:", err);
    res.status(500).json({ error: "Could not sync bag." });
  }
});

router.delete("/cart", async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.session.userId, { $set: { cart: [] } });
    res.json({ success: true, cart: [] });
  } catch (err) {
    console.error("Clear cart error:", err);
    res.status(500).json({ error: "Could not clear bag." });
  }
});

// ===========================================================
// COUPONS
// ===========================================================
router.post("/coupons/validate", async (req, res) => {
  try {
    const code = String(req.body.code || "").toUpperCase().trim();
    const subtotal = Number(req.body.subtotal) || 0;
    if (!code) return res.status(400).json({ error: "Enter a coupon code." });

    const coupon = await Coupon.findOne({ code });
    const result = calculateCouponDiscount(coupon, subtotal);
    if (!result.valid) {
      return res.status(400).json({ error: result.error });
    }

    res.json({
      success: true,
      coupon: {
        code: coupon.code,
        description: coupon.description,
        discountType: coupon.discountType,
        value: coupon.value,
      },
      discount: result.discount,
    });
  } catch (err) {
    console.error("Validate coupon error:", err);
    res.status(500).json({ error: "Could not validate coupon." });
  }
});

router.get("/coupons/active", async (req, res) => {
  try {
    const now = new Date();
    const coupons = await Coupon.find({
      isActive: true,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    })
      .select("code description discountType value minOrder maxDiscount")
      .sort({ minOrder: 1 });
    res.json({ coupons });
  } catch (err) {
    console.error("Active coupons error:", err);
    res.status(500).json({ error: "Could not load coupons." });
  }
});

// ===========================================================
// WISHLIST
// ===========================================================
router.get("/wishlist", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("wishlist");
    res.json({ wishlist: user.wishlist });
  } catch (err) {
    console.error("Get wishlist error:", err);
    res.status(500).json({ error: "Could not load wishlist." });
  }
});

router.post("/wishlist", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    let price = Number(req.body.price);

    if (!name || name.length > 150) {
      return res.status(400).json({ error: "Valid product name is required." });
    }

    const dbProduct = await Product.findOne({ name });
    if (dbProduct) {
      price = dbProduct.price;
    } else if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: "Valid product price is required." });
    }

    const user = await User.findById(req.session.userId);
    if (user.wishlist.some((item) => item.name === name)) {
      return res.status(409).json({ error: "This item is already in your wishlist." });
    }

    user.wishlist.push({ name, price });
    await user.save();
    res.json({ success: true, wishlist: user.wishlist });
  } catch (err) {
    console.error("Add wishlist error:", err);
    res.status(500).json({ error: "Could not add item to wishlist." });
  }
});

router.delete("/wishlist/:itemId", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    user.wishlist = user.wishlist.filter((item) => item._id.toString() !== req.params.itemId);
    await user.save();
    res.json({ success: true, wishlist: user.wishlist });
  } catch (err) {
    console.error("Remove wishlist error:", err);
    res.status(500).json({ error: "Could not remove item from wishlist." });
  }
});

// ===========================================================
// ORDERS (Full Checkout, Details, Invoice, Cancel)
// ===========================================================
router.get("/orders", async (req, res) => {
  try {
    const orders = await Order.find({ user: req.session.userId }).sort({ createdAt: -1 });
    res.json({ orders });
  } catch (err) {
    console.error("Get orders error:", err);
    res.status(500).json({ error: "Could not load orders." });
  }
});

router.get("/orders/:id", async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate("user", "firstName lastName email phone")
      .populate("statusHistory.updatedBy", "firstName lastName role");

    if (!order) return res.status(404).json({ error: "Order not found." });

    const isOwner = String(order.user._id || order.user) === String(req.session.userId);
    const isStaff = ["employee", "admin"].includes(req.currentUser.role);
    if (!isOwner && !isStaff) {
      return res.status(403).json({ error: "Access denied." });
    }

    res.json({ order });
  } catch (err) {
    console.error("Order detail error:", err);
    res.status(500).json({ error: "Could not load order details." });
  }
});

router.post("/orders", async (req, res) => {
  try {
    const { items, shippingAddress, couponCode, redeemPoints, paymentMethod } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Your bag is empty." });
    }
    if (items.length > 30) {
      return res.status(400).json({ error: "Too many items in a single order." });
    }
    if (
      !shippingAddress ||
      !String(shippingAddress.fullName || "").trim() ||
      !String(shippingAddress.phone || "").trim() ||
      !String(shippingAddress.line1 || "").trim() ||
      !String(shippingAddress.city || "").trim() ||
      !String(shippingAddress.state || "").trim() ||
      !String(shippingAddress.pincode || "").trim()
    ) {
      return res.status(400).json({ error: "Complete delivery address is required." });
    }

    if (paymentMethod && paymentMethod !== "COD") {
      return res.status(400).json({ error: "Online payments must be completed via the payment gateway." });
    }
    const verifiedItems = [];
    const stockUpdates = [];

    for (const rawItem of items) {
      const name = String(rawItem.name || "").trim();
      const size = String(rawItem.size || "Standard").trim().slice(0, 30);
      const qty = Number(rawItem.qty);

      if (!name || !Number.isInteger(qty) || qty < 1 || qty > 50) {
        return res.status(400).json({ error: `Invalid item or quantity for "${name || "unknown"}".` });
      }

      const dbProduct = await Product.findOne({ name, isActive: true });
      if (!dbProduct) {
        return res.status(400).json({ error: `Product "${name}" is not available in catalog.` });
      }
      if (dbProduct.stock < qty) {
        return res.status(409).json({ error: `Only ${dbProduct.stock} left in stock for "${name}".` });
      }

      verifiedItems.push({
        productId: dbProduct._id,
        name: dbProduct.name,
        price: dbProduct.price,
        size,
        image: dbProduct.image || "image/dress.jpg",
        qty,
      });
      stockUpdates.push({ id: dbProduct._id, qty });
    }

    const subtotal = verifiedItems.reduce((sum, item) => sum + item.price * item.qty, 0);
    const shippingFee = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE;

    // Server-side coupon validation
    let discount = 0;
    let appliedCoupon = null;
    if (couponCode && String(couponCode).trim()) {
      const cleanCode = String(couponCode).toUpperCase().trim();
      const coupon = await Coupon.findOne({ code: cleanCode });
      const check = calculateCouponDiscount(coupon, subtotal);
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }
      discount = check.discount;
      appliedCoupon = coupon;
    }

    // Server-side Arc Points redemption (1 pt = ₹1, capped at 20% of subtotal after discount)
    const user = await User.findById(req.session.userId);
    let pointsUsed = 0;
    if (redeemPoints && user.arcPoints > 0) {
      const maxRedeemable = Math.floor(Math.max(0, subtotal - discount) * 0.2);
      pointsUsed = Math.min(user.arcPoints, maxRedeemable);
    }

    const total = Math.max(0, subtotal - discount - pointsUsed + shippingFee);
    const pointsEarned = Math.round(total * 0.05);

    const cleanAddress = {
      fullName: String(shippingAddress.fullName).trim().slice(0, 80),
      phone: String(shippingAddress.phone).trim().slice(0, 20),
      line1: String(shippingAddress.line1).trim().slice(0, 200),
      city: String(shippingAddress.city).trim().slice(0, 60),
      state: String(shippingAddress.state).trim().slice(0, 60),
      pincode: String(shippingAddress.pincode).trim().slice(0, 15),
    };

    const method = "COD";
    const paymentStatus = "Pending";
    const paymentProvider = "cod";

    const order = await Order.create({
      user: req.session.userId,
      items: verifiedItems,
      subtotal,
      shippingFee,
      discount,
      couponCode: appliedCoupon ? appliedCoupon.code : null,
      pointsUsed,
      total,
      paymentMethod: method,
      paymentStatus,
      paymentProvider,
      shippingAddress: cleanAddress,
      status: "Processing",
      statusHistory: [
        {
          status: "Processing",
          note: `Order placed (Cash on Delivery${appliedCoupon ? ` · Coupon ${appliedCoupon.code}` : ""})`,
          updatedBy: req.session.userId,
        },
      ],
      pointsEarned,
    });

    const dbOps = [
      ...stockUpdates.map((u) => Product.findByIdAndUpdate(u.id, { $inc: { stock: -u.qty } })),
      User.findByIdAndUpdate(req.session.userId, {
        $inc: { arcPoints: pointsEarned - pointsUsed },
        $set: { cart: [] },
      }),
    ];
    if (appliedCoupon) {
      dbOps.push(Coupon.findByIdAndUpdate(appliedCoupon._id, { $inc: { usedCount: 1 } }));
    }
    await Promise.all(dbOps);

    const ordNum = order.orderNumber || `ARC-${order._id.toString().slice(-6).toUpperCase()}`;
    await notifyUser(req.session.userId, {
      category: "order",
      title: `Order Placed — ${ordNum}`,
      message: `Your Cash on Delivery order of ₹${order.total.toLocaleString("en-IN")} is confirmed.`,
      link: `order.html?id=${order._id}`,
    });
    await notifyAdmins({
      category: "order",
      title: `New COD Order — ${ordNum}`,
      message: `₹${order.total.toLocaleString("en-IN")} (Cash on Delivery) placed.`,
      link: `order.html?id=${order._id}`,
    });
    await recordAuditEvent({
      actorId: req.session.userId,
      action: "order_placed",
      details: `${ordNum} · ₹${order.total} · COD`,
      ip: req.ip,
    });

    const customer = await User.findById(req.session.userId).select("firstName lastName email notifications");
    if (customer?.email && customer.notifications?.orderUpdates !== false) {
      const customerName = `${customer.firstName || ""} ${customer.lastName || ""}`.trim() || order.shippingAddress?.fullName;
      sendOrderConfirmationEmail({
        to: customer.email,
        name: customerName,
        order,
        orderUrl: `${getBaseUrl(req)}/order.html?id=${order._id}`,
      }).catch((err) => console.error("COD order email error:", err.message));
    }

    res.status(201).json({ success: true, order });
  } catch (err) {
    console.error("Create order error:", err);
    res.status(500).json({ error: "Could not place order. Please try again." });
  }
});

// POST /api/orders/:id/cancel -> customer cancels Processing/Confirmed order
router.post("/orders/:id/cancel", async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });

    if (String(order.user) !== String(req.session.userId)) {
      return res.status(403).json({ error: "You can only cancel your own orders." });
    }
    if (!["Processing", "Confirmed"].includes(order.status)) {
      return res.status(400).json({ error: `Cannot cancel order once it is "${order.status}".` });
    }

    const reason = String(req.body.reason || "Cancelled by customer").trim().slice(0, 200);
    order.status = "Cancelled";
    order.cancelledAt = new Date();
    order.cancelReason = reason;
    if (order.paymentStatus === "Paid") order.paymentStatus = "Refunded";
    order.statusHistory.push({
      status: "Cancelled",
      note: reason,
      updatedBy: req.session.userId,
      at: new Date(),
    });
    await order.save();

    // Restore stock & reverse points
    const restoreOps = order.items.map((item) =>
      item.productId
        ? Product.findByIdAndUpdate(item.productId, { $inc: { stock: item.qty } })
        : Product.findOneAndUpdate({ name: item.name }, { $inc: { stock: item.qty } })
    );
    const pointDelta = (order.pointsUsed || 0) - (order.pointsEarned || 0);
    restoreOps.push(User.findByIdAndUpdate(req.session.userId, { $inc: { arcPoints: pointDelta } }));
    await Promise.all(restoreOps);

    // Ensure arcPoints never goes negative
    await User.updateOne({ _id: req.session.userId, arcPoints: { $lt: 0 } }, { $set: { arcPoints: 0 } });

    const cOrdNum = order.orderNumber || `ARC-${order._id.toString().slice(-6).toUpperCase()}`;
    await notifyUser(req.session.userId, {
      category: "order",
      title: `Order Cancelled — ${cOrdNum}`,
      message: `Your order was cancelled. Stock and any redeemed points have been restored.`,
      link: `order.html?id=${order._id}`,
    });
    await notifyAdmins({
      category: "order",
      title: `Order Cancelled — ${cOrdNum}`,
      message: `Reason: ${reason}`,
      link: `order.html?id=${order._id}`,
    });
    await recordAuditEvent({ actorId: req.session.userId, action: "order_cancelled", details: `${cOrdNum} · ${reason}`, ip: req.ip });

    const customer = await User.findById(order.user).select("firstName lastName email notifications");
    if (customer?.email && customer.notifications?.orderUpdates !== false) {
      const customerName = `${customer.firstName || ""} ${customer.lastName || ""}`.trim() || order.shippingAddress?.fullName;
      sendOrderCancelledEmail({
        to: customer.email,
        name: customerName,
        order,
        reason,
        orderUrl: `${getBaseUrl(req)}/order.html?id=${order._id}`,
      }).catch((err) => console.error("Cancel order email error:", err.message));
    }

    res.json({ success: true, order });
  } catch (err) {
    console.error("Cancel order error:", err);
    res.status(500).json({ error: "Could not cancel order." });
  }
});

// ===========================================================
// ADDRESSES
// ===========================================================
router.get("/addresses", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("addresses");
    res.json({ addresses: user.addresses });
  } catch (err) {
    console.error("Get addresses error:", err);
    res.status(500).json({ error: "Could not load addresses." });
  }
});

router.post("/addresses", async (req, res) => {
  try {
    const { label, fullName, phone, line1, city, state, pincode, isDefault } = req.body;
    if (!fullName || !phone || !line1 || !city || !state || !pincode) {
      return res.status(400).json({ error: "All address fields are required." });
    }

    const user = await User.findById(req.session.userId);
    if (isDefault || user.addresses.length === 0) {
      user.addresses.forEach((addr) => (addr.isDefault = false));
    }

    user.addresses.push({
      label: String(label || "Home").trim().slice(0, 30),
      fullName: String(fullName).trim().slice(0, 80),
      phone: String(phone).trim().slice(0, 20),
      line1: String(line1).trim().slice(0, 200),
      city: String(city).trim().slice(0, 60),
      state: String(state).trim().slice(0, 60),
      pincode: String(pincode).trim().slice(0, 15),
      isDefault: Boolean(isDefault) || user.addresses.length === 0,
    });

    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Add address error:", err);
    res.status(500).json({ error: "Could not add address." });
  }
});

router.put("/addresses/:addressId", async (req, res) => {
  try {
    const { label, fullName, phone, line1, city, state, pincode } = req.body;
    const user = await User.findById(req.session.userId);
    const address = user.addresses.id(req.params.addressId);

    if (!address) return res.status(404).json({ error: "Address not found." });

    if (label !== undefined) address.label = String(label).trim().slice(0, 30);
    if (fullName !== undefined) address.fullName = String(fullName).trim().slice(0, 80);
    if (phone !== undefined) address.phone = String(phone).trim().slice(0, 20);
    if (line1 !== undefined) address.line1 = String(line1).trim().slice(0, 200);
    if (city !== undefined) address.city = String(city).trim().slice(0, 60);
    if (state !== undefined) address.state = String(state).trim().slice(0, 60);
    if (pincode !== undefined) address.pincode = String(pincode).trim().slice(0, 15);

    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Edit address error:", err);
    res.status(500).json({ error: "Could not update address." });
  }
});

router.put("/addresses/:addressId/default", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    user.addresses.forEach((addr) => {
      addr.isDefault = addr._id.toString() === req.params.addressId;
    });
    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Set default address error:", err);
    res.status(500).json({ error: "Could not set default address." });
  }
});

router.delete("/addresses/:addressId", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    user.addresses = user.addresses.filter((addr) => addr._id.toString() !== req.params.addressId);
    if (user.addresses.length > 0 && !user.addresses.some((a) => a.isDefault)) {
      user.addresses[0].isDefault = true;
    }
    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Delete address error:", err);
    res.status(500).json({ error: "Could not delete address." });
  }
});

module.exports = router;
