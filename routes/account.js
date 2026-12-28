const express = require("express");
const User = require("../models/User");
const Order = require("../models/Order");
const Product = require("../models/Product");
const { requireAuthApi } = require("../middleware/requireAuth");

const router = express.Router();

// All routes below require an authenticated active user
router.use(requireAuthApi);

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

    // Prefer authoritative DB price if product exists in catalog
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
// ORDERS (server-side price & qty verification)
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

router.post("/orders", async (req, res) => {
  try {
    const { items, shippingAddress } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Your cart is empty." });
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

    const verifiedItems = [];
    const stockUpdates = [];

    for (const rawItem of items) {
      const name = String(rawItem.name || "").trim();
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

      // Always trust the MongoDB catalog price, NEVER client-supplied price
      verifiedItems.push({
        name: dbProduct.name,
        price: dbProduct.price,
        qty,
      });
      stockUpdates.push({ id: dbProduct._id, qty });
    }

    const total = verifiedItems.reduce((sum, item) => sum + item.price * item.qty, 0);
    const pointsEarned = Math.round(total * 0.05);

    const cleanAddress = {
      fullName: String(shippingAddress.fullName).trim().slice(0, 80),
      phone: String(shippingAddress.phone).trim().slice(0, 20),
      line1: String(shippingAddress.line1).trim().slice(0, 200),
      city: String(shippingAddress.city).trim().slice(0, 60),
      state: String(shippingAddress.state).trim().slice(0, 60),
      pincode: String(shippingAddress.pincode).trim().slice(0, 15),
    };

    const order = await Order.create({
      user: req.session.userId,
      items: verifiedItems,
      total,
      shippingAddress: cleanAddress,
      status: "Processing",
      statusHistory: [{ status: "Processing", note: "Order placed by customer", updatedBy: req.session.userId }],
      pointsEarned,
    });

    // Decrement stock & credit Arc Points
    await Promise.all([
      ...stockUpdates.map((u) => Product.findByIdAndUpdate(u.id, { $inc: { stock: -u.qty } })),
      User.findByIdAndUpdate(req.session.userId, { $inc: { arcPoints: pointsEarned } }),
    ]);

    res.json({ success: true, order });
  } catch (err) {
    console.error("Create order error:", err);
    res.status(500).json({ error: "Could not place order. Please try again." });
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

    if (!address) {
      return res.status(404).json({ error: "Address not found." });
    }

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
