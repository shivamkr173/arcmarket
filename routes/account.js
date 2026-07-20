const express = require("express");
const User = require("../models/User");
const Order = require("../models/Order");
const { requireAuthApi } = require("../middleware/requireAuth");

const router = express.Router();

// Saare routes yahan sirf logged-in user hi use kar sakta hai
router.use(requireAuthApi);

// ===========================================================
// WISHLIST
// ===========================================================

// GET /api/wishlist -> current user ki wishlist
router.get("/wishlist", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("wishlist");
    res.json({ wishlist: user.wishlist });
  } catch (err) {
    console.error("Get wishlist error:", err);
    res.status(500).json({ error: "Wishlist load nahi ho paayi." });
  }
});

// POST /api/wishlist -> ek naya item wishlist me add karo { name, price }
router.post("/wishlist", async (req, res) => {
  try {
    const { name, price } = req.body;
    if (!name || price === undefined) {
      return res.status(400).json({ error: "Product name aur price zaroori hai." });
    }

    const user = await User.findById(req.session.userId);
    const alreadyExists = user.wishlist.some((item) => item.name === name);
    if (alreadyExists) {
      return res.status(409).json({ error: "Yeh item pehle se wishlist me hai." });
    }

    user.wishlist.push({ name, price });
    await user.save();
    res.json({ success: true, wishlist: user.wishlist });
  } catch (err) {
    console.error("Add wishlist error:", err);
    res.status(500).json({ error: "Wishlist me add nahi ho paaya." });
  }
});

// DELETE /api/wishlist/:itemId -> wishlist se ek item hatao
router.delete("/wishlist/:itemId", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    user.wishlist = user.wishlist.filter(
      (item) => item._id.toString() !== req.params.itemId
    );
    await user.save();
    res.json({ success: true, wishlist: user.wishlist });
  } catch (err) {
    console.error("Remove wishlist error:", err);
    res.status(500).json({ error: "Wishlist se hataya nahi ja saka." });
  }
});

// ===========================================================
// ORDERS
// ===========================================================

// GET /api/orders -> current user ke saare orders, sabse naya sabse pehle
router.get("/orders", async (req, res) => {
  try {
    const orders = await Order.find({ user: req.session.userId }).sort({ createdAt: -1 });
    res.json({ orders });
  } catch (err) {
    console.error("Get orders error:", err);
    res.status(500).json({ error: "Orders load nahi ho paaye." });
  }
});

// POST /api/orders -> cart ke items se ek naya order banao (Checkout button se call hota hai)
// body: { items: [{ name, price, qty }], shippingAddress: {...} }
router.post("/orders", async (req, res) => {
  try {
    const { items, shippingAddress } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Cart khali hai, order nahi ban sakta." });
    }
    if (
      !shippingAddress ||
      !shippingAddress.fullName ||
      !shippingAddress.phone ||
      !shippingAddress.line1 ||
      !shippingAddress.city ||
      !shippingAddress.state ||
      !shippingAddress.pincode
    ) {
      return res.status(400).json({ error: "Delivery address zaroori hai order place karne ke liye." });
    }

    const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
    const pointsEarned = Math.round(total * 0.05); // 5% of order value Arc Points ke roop me

    const order = await Order.create({
      user: req.session.userId,
      items,
      total,
      shippingAddress,
      pointsEarned,
    });

    // user ke total Arc Points me add karo
    await User.findByIdAndUpdate(req.session.userId, { $inc: { arcPoints: pointsEarned } });

    res.json({ success: true, order });
  } catch (err) {
    console.error("Create order error:", err);
    res.status(500).json({ error: "Order place nahi ho paaya, dubara try karo." });
  }
});

// ===========================================================
// ADDRESSES
// ===========================================================

// GET /api/addresses -> current user ke saare saved addresses
router.get("/addresses", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("addresses");
    res.json({ addresses: user.addresses });
  } catch (err) {
    console.error("Get addresses error:", err);
    res.status(500).json({ error: "Addresses load nahi ho paaye." });
  }
});

// POST /api/addresses -> naya address add karo
router.post("/addresses", async (req, res) => {
  try {
    const { label, fullName, phone, line1, city, state, pincode, isDefault } = req.body;
    if (!fullName || !phone || !line1 || !city || !state || !pincode) {
      return res.status(400).json({ error: "Saari address fields bharo." });
    }

    const user = await User.findById(req.session.userId);

    // agar yeh naya address default set ho raha hai, baaki sabka default hata do
    if (isDefault || user.addresses.length === 0) {
      user.addresses.forEach((addr) => (addr.isDefault = false));
    }

    user.addresses.push({
      label: label || "Home",
      fullName,
      phone,
      line1,
      city,
      state,
      pincode,
      isDefault: isDefault || user.addresses.length === 0,
    });

    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Add address error:", err);
    res.status(500).json({ error: "Address add nahi ho paaya." });
  }
});

// PUT /api/addresses/:addressId -> existing address edit karo
router.put("/addresses/:addressId", async (req, res) => {
  try {
    const { label, fullName, phone, line1, city, state, pincode } = req.body;
    const user = await User.findById(req.session.userId);
    const address = user.addresses.id(req.params.addressId);

    if (!address) {
      return res.status(404).json({ error: "Address nahi mila." });
    }

    if (label !== undefined) address.label = label;
    if (fullName !== undefined) address.fullName = fullName;
    if (phone !== undefined) address.phone = phone;
    if (line1 !== undefined) address.line1 = line1;
    if (city !== undefined) address.city = city;
    if (state !== undefined) address.state = state;
    if (pincode !== undefined) address.pincode = pincode;

    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Edit address error:", err);
    res.status(500).json({ error: "Address update nahi ho paaya." });
  }
});

// PUT /api/addresses/:addressId/default -> is address ko default bana do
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
    res.status(500).json({ error: "Default address set nahi ho paaya." });
  }
});

// DELETE /api/addresses/:addressId -> address hatao
router.delete("/addresses/:addressId", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    user.addresses = user.addresses.filter(
      (addr) => addr._id.toString() !== req.params.addressId
    );
    // agar koi default nahi bacha aur addresses maujood hain, pehle wale ko default bana do
    if (user.addresses.length > 0 && !user.addresses.some((a) => a.isDefault)) {
      user.addresses[0].isDefault = true;
    }
    await user.save();
    res.json({ success: true, addresses: user.addresses });
  } catch (err) {
    console.error("Delete address error:", err);
    res.status(500).json({ error: "Address delete nahi ho paaya." });
  }
});

module.exports = router;
