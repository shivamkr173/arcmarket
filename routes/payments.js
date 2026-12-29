const crypto = require("crypto");
const express = require("express");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const { requireAuthApi } = require("../middleware/requireAuth");
const { createRateLimiter } = require("../middleware/rateLimit");
const { notifyUser, notifyAdmins, recordAuditEvent } = require("../utils/notify");
const { getBaseUrl } = require("../utils/activity");
const { sendOrderConfirmationEmail } = require("../utils/mailer");

const router = express.Router();

const FREE_SHIPPING_THRESHOLD = 1499;
const SHIPPING_FEE = 99;

const paymentLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  message: "Too many payment attempts. Please wait a moment and try again.",
});

// In-memory store for short-lived demo/pending payment intents (cleaned up automatically)
const pendingDemoPayments = new Map();

function isRazorpayConfigured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

function calculateCouponDiscount(coupon, subtotal) {
  if (!coupon || !coupon.isActive) return { valid: false, error: "Invalid or inactive coupon code." };
  if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
    return { valid: false, error: "This coupon has expired." };
  }
  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
    return { valid: false, error: "This coupon has reached its usage limit." };
  }
  if (subtotal < coupon.minOrder) {
    return {
      valid: false,
      error: `Minimum order of ₹${coupon.minOrder.toLocaleString("en-IN")} required for ${coupon.code}.`,
    };
  }

  let discount = 0;
  if (coupon.discountType === "percent") {
    discount = Math.round((subtotal * coupon.value) / 100);
    if (coupon.maxDiscount > 0) discount = Math.min(discount, coupon.maxDiscount);
  } else {
    discount = Math.round(coupon.value);
  }
  return { valid: true, discount: Math.min(discount, subtotal) };
}

// Compute authoritative order totals strictly from MongoDB catalog
async function computeVerifiedCheckout({ userId, items, couponCode, redeemPoints }) {
  if (!items || !Array.isArray(items) || items.length === 0) {
    throw { status: 400, message: "Your bag is empty." };
  }
  if (items.length > 30) {
    throw { status: 400, message: "Too many items in a single order." };
  }

  const verifiedItems = [];
  const stockUpdates = [];

  for (const rawItem of items) {
    const name = String(rawItem.name || "").trim();
    const size = String(rawItem.size || "Standard").trim().slice(0, 30);
    const qty = Number(rawItem.qty);

    if (!name || !Number.isInteger(qty) || qty < 1 || qty > 50) {
      throw { status: 400, message: `Invalid item or quantity for "${name || "unknown"}".` };
    }

    const dbProduct = await Product.findOne({ name, isActive: true });
    if (!dbProduct) {
      throw { status: 400, message: `Product "${name}" is not available.` };
    }
    if (dbProduct.stock < qty) {
      throw { status: 409, message: `Only ${dbProduct.stock} left in stock for "${name}".` };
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

  const subtotal = verifiedItems.reduce((sum, i) => sum + i.price * i.qty, 0);
  const shippingFee = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE;

  let discount = 0;
  let appliedCoupon = null;
  if (couponCode && String(couponCode).trim()) {
    const coupon = await Coupon.findOne({ code: String(couponCode).toUpperCase().trim() });
    const check = calculateCouponDiscount(coupon, subtotal);
    if (!check.valid) throw { status: 400, message: check.error };
    discount = check.discount;
    appliedCoupon = coupon;
  }

  const user = await User.findById(userId);
  let pointsUsed = 0;
  if (redeemPoints && user.arcPoints > 0) {
    const maxRedeemable = Math.floor(Math.max(0, subtotal - discount) * 0.2);
    pointsUsed = Math.min(user.arcPoints, maxRedeemable);
  }

  const total = Math.max(0, subtotal - discount - pointsUsed + shippingFee);
  const pointsEarned = Math.round(total * 0.05);

  return {
    verifiedItems,
    stockUpdates,
    subtotal,
    shippingFee,
    discount,
    appliedCoupon,
    pointsUsed,
    pointsEarned,
    total,
  };
}

function validateAddress(shippingAddress) {
  if (
    !shippingAddress ||
    !String(shippingAddress.fullName || "").trim() ||
    !String(shippingAddress.phone || "").trim() ||
    !String(shippingAddress.line1 || "").trim() ||
    !String(shippingAddress.city || "").trim() ||
    !String(shippingAddress.state || "").trim() ||
    !String(shippingAddress.pincode || "").trim()
  ) {
    throw { status: 400, message: "Complete delivery address is required." };
  }
  return {
    fullName: String(shippingAddress.fullName).trim().slice(0, 80),
    phone: String(shippingAddress.phone).trim().slice(0, 20),
    line1: String(shippingAddress.line1).trim().slice(0, 200),
    city: String(shippingAddress.city).trim().slice(0, 60),
    state: String(shippingAddress.state).trim().slice(0, 60),
    pincode: String(shippingAddress.pincode).trim().slice(0, 15),
  };
}

async function finalizeOrder({
  userId,
  computed,
  cleanAddress,
  paymentMethod,
  paymentStatus,
  paymentProvider,
  paymentId,
  razorpayOrderId = "",
  paymentMeta = {},
  baseUrl = "",
}) {
  const order = await Order.create({
    user: userId,
    items: computed.verifiedItems,
    subtotal: computed.subtotal,
    shippingFee: computed.shippingFee,
    discount: computed.discount,
    couponCode: computed.appliedCoupon ? computed.appliedCoupon.code : null,
    pointsUsed: computed.pointsUsed,
    total: computed.total,
    paymentMethod,
    paymentStatus,
    paymentProvider,
    paymentId,
    razorpayOrderId,
    paymentMeta: {
      upiId: String(paymentMeta.upiId || "").slice(0, 80),
      cardBrand: String(paymentMeta.cardBrand || "").slice(0, 30),
      cardLast4: String(paymentMeta.cardLast4 || "").replace(/\D/g, "").slice(-4),
      bankName: String(paymentMeta.bankName || "").slice(0, 60),
    },
    shippingAddress: cleanAddress,
    status: "Processing",
    statusHistory: [
      {
        status: "Processing",
        note: `Order placed via ${paymentMethod}${paymentStatus === "Paid" ? ` (Paid · ${paymentId})` : " (Pay on Delivery)"}`,
        updatedBy: userId,
      },
    ],
    pointsEarned: computed.pointsEarned,
  });

  const ops = [
    ...computed.stockUpdates.map((u) => Product.findByIdAndUpdate(u.id, { $inc: { stock: -u.qty } })),
    User.findByIdAndUpdate(userId, {
      $inc: { arcPoints: computed.pointsEarned - computed.pointsUsed },
      $set: { cart: [] },
    }),
  ];
  if (computed.appliedCoupon) {
    ops.push(Coupon.findByIdAndUpdate(computed.appliedCoupon._id, { $inc: { usedCount: 1 } }));
  }
  await Promise.all(ops);

  const ordNum = order.orderNumber || `ARC-${order._id.toString().slice(-6).toUpperCase()}`;
  await notifyUser(userId, {
    category: "order",
    title: `Order Confirmed — ${ordNum}`,
    message: `Paid ₹${order.total.toLocaleString("en-IN")} via ${paymentMethod} (${paymentId}).`,
    link: `order.html?id=${order._id}`,
  });
  await notifyAdmins({
    category: "order",
    title: `New Paid Order — ${ordNum}`,
    message: `₹${order.total.toLocaleString("en-IN")} paid via ${paymentMethod} (${paymentId}).`,
    link: `order.html?id=${order._id}`,
  });
  await recordAuditEvent({
    actorId: userId,
    action: "order_placed",
    details: `${ordNum} · ₹${order.total} · ${paymentMethod} (${paymentId})`,
  });

  const customer = await User.findById(userId).select("firstName lastName email notifications");
  if (customer?.email && customer.notifications?.orderUpdates !== false) {
    const cleanBase = String(baseUrl || process.env.BASE_URL || "https://arcmarket.onrender.com").replace(/\/+$/, "");
    const customerName = `${customer.firstName || ""} ${customer.lastName || ""}`.trim() || cleanAddress.fullName;
    sendOrderConfirmationEmail({
      to: customer.email,
      name: customerName,
      order,
      orderUrl: `${cleanBase}/order.html?id=${order._id}`,
    }).catch((err) => console.error("Order confirmation email error:", err.message));
  }

  return order;
}

// Public config (exposes ONLY public key ID, never secret)
router.get("/config", (req, res) => {
  res.json({
    razorpayEnabled: isRazorpayConfigured(),
    razorpayKeyId: isRazorpayConfigured() ? process.env.RAZORPAY_KEY_ID : null,
    mode: isRazorpayConfigured() ? "live_razorpay" : "sandbox_demo",
  });
});

// ===========================================================
// LIVE RAZORPAY CHECKOUT (when RAZORPAY_KEY_ID & SECRET are set)
// ===========================================================
router.post("/razorpay/create-order", requireAuthApi, paymentLimiter, async (req, res) => {
  try {
    if (!isRazorpayConfigured()) {
      return res.status(503).json({ error: "Razorpay keys are not configured yet. Use sandbox gateway or add keys in Render." });
    }

    const cleanAddress = validateAddress(req.body.shippingAddress);
    const computed = await computeVerifiedCheckout({
      userId: req.session.userId,
      items: req.body.items,
      couponCode: req.body.couponCode,
      redeemPoints: req.body.redeemPoints,
    });

    const amountPaise = Math.max(100, Math.round(computed.total * 100));
    const authHeader =
      "Basic " +
      Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");

    const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: `arc_${Date.now().toString(36)}`,
        notes: {
          userId: String(req.session.userId),
        },
      }),
    });

    const rzpOrder = await rzpRes.json();
    if (!rzpRes.ok || !rzpOrder.id) {
      console.error("Razorpay order creation failed:", rzpOrder);
      return res.status(502).json({ error: rzpOrder.error?.description || "Could not initiate Razorpay payment." });
    }

    // Bind checkout snapshot to user session to prevent tampering before verify
    req.session.pendingRzp = {
      razorpayOrderId: rzpOrder.id,
      amountPaise,
      items: req.body.items,
      shippingAddress: cleanAddress,
      couponCode: req.body.couponCode || null,
      redeemPoints: Boolean(req.body.redeemPoints),
    };

    res.json({
      success: true,
      keyId: process.env.RAZORPAY_KEY_ID,
      razorpayOrderId: rzpOrder.id,
      amount: amountPaise,
      currency: "INR",
      total: computed.total,
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("Razorpay create error:", err);
    res.status(500).json({ error: "Could not start payment." });
  }
});

router.post("/razorpay/verify", requireAuthApi, paymentLimiter, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, paymentMethod } = req.body;
    const pending = req.session.pendingRzp;

    if (!isRazorpayConfigured()) {
      return res.status(503).json({ error: "Razorpay is not configured." });
    }
    if (!pending || pending.razorpayOrderId !== razorpay_order_id) {
      return res.status(400).json({ error: "Payment session expired or mismatched. Please retry." });
    }
    if (!razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: "Missing payment verification details." });
    }

    const expectedSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    const sigValid =
      expectedSig.length === String(razorpay_signature).length &&
      crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(String(razorpay_signature)));

    if (!sigValid) {
      return res.status(400).json({ error: "Payment signature verification failed." });
    }

    const computed = await computeVerifiedCheckout({
      userId: req.session.userId,
      items: pending.items,
      couponCode: pending.couponCode,
      redeemPoints: pending.redeemPoints,
    });

    const method = ["UPI", "CARD"].includes(paymentMethod) ? paymentMethod : "UPI";
    const order = await finalizeOrder({
      userId: req.session.userId,
      computed,
      cleanAddress: pending.shippingAddress,
      paymentMethod: method,
      paymentStatus: "Paid",
      paymentProvider: "razorpay",
      paymentId: String(razorpay_payment_id),
      razorpayOrderId: String(razorpay_order_id),
      baseUrl: getBaseUrl(req),
    });

    delete req.session.pendingRzp;
    res.status(201).json({ success: true, order });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("Razorpay verify error:", err);
    res.status(500).json({ error: "Could not verify payment." });
  }
});

// ===========================================================
// SANDBOX / DEMO GATEWAY (for UPI, Card & Net Banking OTP flow)
// Works cleanly when Razorpay keys are not yet configured!
// NEVER stores raw card numbers or CVV — only masked last4/brand/UPI ID.
// ===========================================================
router.post("/demo/initiate", requireAuthApi, paymentLimiter, async (req, res) => {
  try {
    const cleanAddress = validateAddress(req.body.shippingAddress);
    const computed = await computeVerifiedCheckout({
      userId: req.session.userId,
      items: req.body.items,
      couponCode: req.body.couponCode,
      redeemPoints: req.body.redeemPoints,
    });

    const paymentMethod = ["UPI", "CARD"].includes(req.body.paymentMethod) ? req.body.paymentMethod : "UPI";
    const meta = req.body.paymentMeta || {};

    if (paymentMethod === "UPI") {
      const upiId = String(meta.upiId || "").trim();
      if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(upiId)) {
        return res.status(400).json({ error: "Enter a valid UPI ID (e.g. yourname@okaxis or 9876543210@ybl)." });
      }
    }

    const intentId = "INT-" + crypto.randomBytes(8).toString("hex").toUpperCase();
    const demoOtp = String(Math.floor(100000 + Math.random() * 900000));

    pendingDemoPayments.set(intentId, {
      intentId,
      userId: String(req.session.userId),
      items: req.body.items,
      shippingAddress: cleanAddress,
      couponCode: req.body.couponCode || null,
      redeemPoints: Boolean(req.body.redeemPoints),
      paymentMethod,
      paymentMeta: {
        upiId: String(meta.upiId || "").trim().slice(0, 80),
        cardBrand: String(meta.cardBrand || "").trim().slice(0, 30),
        cardLast4: String(meta.cardLast4 || "").replace(/\D/g, "").slice(-4),
        bankName: String(meta.bankName || "").trim().slice(0, 60),
      },
      total: computed.total,
      otp: demoOtp,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    // Clean expired intents opportunistically
    for (const [k, v] of pendingDemoPayments.entries()) {
      if (Date.now() > v.expiresAt) pendingDemoPayments.delete(k);
    }

    res.json({
      success: true,
      intentId,
      amount: computed.total,
      paymentMethod,
      demoOtp, // Displayed in sandbox 3DS/UPI verification modal so user can test realistically
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("Demo initiate error:", err);
    res.status(500).json({ error: "Could not start payment verification." });
  }
});

router.post("/demo/confirm", requireAuthApi, paymentLimiter, async (req, res) => {
  try {
    const intentId = String(req.body.intentId || "").trim();
    const otp = String(req.body.otp || "").trim();
    const intent = pendingDemoPayments.get(intentId);

    if (!intent || Date.now() > intent.expiresAt) {
      pendingDemoPayments.delete(intentId);
      return res.status(400).json({ error: "Payment session expired. Please try again." });
    }
    if (intent.userId !== String(req.session.userId)) {
      return res.status(403).json({ error: "Unauthorized payment confirmation." });
    }
    if (otp !== intent.otp) {
      return res.status(400).json({ error: "Incorrect OTP. Please enter the 6-digit verification code shown." });
    }

    pendingDemoPayments.delete(intentId);

    const computed = await computeVerifiedCheckout({
      userId: req.session.userId,
      items: intent.items,
      couponCode: intent.couponCode,
      redeemPoints: intent.redeemPoints,
    });

    const paymentId = "PAY-" + crypto.randomBytes(5).toString("hex").toUpperCase();
    const order = await finalizeOrder({
      userId: req.session.userId,
      computed,
      cleanAddress: intent.shippingAddress,
      paymentMethod: intent.paymentMethod,
      paymentStatus: "Paid",
      paymentProvider: "demo_gateway",
      paymentId,
      paymentMeta: intent.paymentMeta,
      baseUrl: getBaseUrl(req),
    });

    res.status(201).json({ success: true, order });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("Demo confirm error:", err);
    res.status(500).json({ error: "Could not confirm payment." });
  }
});

// ===========================================================
// RAZORPAY WEBHOOK (Server-to-Server Reconciliation)
// Configure URL in Razorpay Dashboard: <BASE_URL>/api/payments/razorpay/webhook
// Events: payment.captured, payment.failed, refund.processed
// ===========================================================
router.post("/razorpay/webhook", async (req, res) => {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      return res.status(503).json({ error: "RAZORPAY_WEBHOOK_SECRET is not configured." });
    }

    const signature = String(req.headers["x-razorpay-signature"] || "");
    const rawBody = req.rawBody ? req.rawBody : JSON.stringify(req.body || {});
    const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");

    const valid =
      expected.length === signature.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));

    if (!valid) {
      return res.status(400).json({ error: "Invalid webhook signature." });
    }

    const event = req.body?.event;
    const paymentEntity = req.body?.payload?.payment?.entity;
    const rzpOrderId = paymentEntity?.order_id;
    const rzpPaymentId = paymentEntity?.id;

    if (event === "payment.captured" && rzpOrderId) {
      const order = await Order.findOne({ razorpayOrderId: rzpOrderId });
      if (order && order.paymentStatus !== "Paid") {
        order.paymentStatus = "Paid";
        order.paymentId = rzpPaymentId || order.paymentId;
        order.statusHistory.push({
          status: order.status,
          note: `Razorpay webhook confirmed payment (${order.paymentId})`,
          at: new Date(),
        });
        await order.save();
        await notifyAdmins({
          category: "order",
          title: `Webhook Confirmed — ${order.orderNumber}`,
          message: `Razorpay confirmed ₹${order.total} (${order.paymentId}).`,
          link: `order.html?id=${order._id}`,
        });
      }
    } else if (event === "refund.processed" && rzpPaymentId) {
      const order = await Order.findOne({ paymentId: rzpPaymentId });
      if (order) {
        order.paymentStatus = "Refunded";
        order.statusHistory.push({
          status: order.status,
          note: `Razorpay refund processed (${rzpPaymentId})`,
          at: new Date(),
        });
        await order.save();
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error("Razorpay webhook error:", err);
    res.status(500).json({ error: "Webhook processing failed." });
  }
});

module.exports = router;
