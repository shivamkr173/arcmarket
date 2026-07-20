const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { requireAuthApi } = require("../middleware/requireAuth");

const router = express.Router();

// user-agent string se ek chhota sa readable device/browser naam banata hai
// (security.html ke "Active Sessions" me dikhane ke liye)
function friendlyDeviceName(userAgent) {
  if (!userAgent) return "Unknown device";
  const ua = userAgent.toLowerCase();

  let device = "Desktop";
  if (ua.includes("iphone")) device = "iPhone";
  else if (ua.includes("ipad")) device = "iPad";
  else if (ua.includes("android")) device = ua.includes("mobile") ? "Android Phone" : "Android Tablet";
  else if (ua.includes("macintosh")) device = "Mac";
  else if (ua.includes("windows")) device = "Windows PC";
  else if (ua.includes("linux")) device = "Linux PC";

  let browser = "Browser";
  if (ua.includes("edg/")) browser = "Edge";
  else if (ua.includes("chrome/") && !ua.includes("edg/")) browser = "Chrome";
  else if (ua.includes("firefox/")) browser = "Firefox";
  else if (ua.includes("safari/") && !ua.includes("chrome/")) browser = "Safari";

  return `${device} · ${browser}`;
}

// helper: user ke activityLog me ek naya event push karo, sirf latest 20 rakho
async function logActivity(userId, type, meta) {
  await User.findByIdAndUpdate(userId, {
    $push: {
      activityLog: {
        $each: [{ type, meta, at: new Date() }],
        $position: 0,
        $slice: 20,
      },
    },
  });
}

// ---------------------------------------------------------
// POST /api/register  -> naya account banata hai
// ---------------------------------------------------------
router.post("/register", async (req, res) => {
  try {
    const { firstName, lastName, email, phone, gender, password } = req.body;

    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({ error: "Please fill first name, last name, email aur password." });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password kam se kam 8 characters ka hona chahiye." });
    }

    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(409).json({ error: "Is email se pehle se ek account bana hua hai. Login kar lo." });
    }

    // password ko kabhi bhi plain text me save nahi karte - hamesha hash karke
    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.toLowerCase().trim(),
      phone: phone || "",
      gender: gender || "",
      password: hashedPassword,
    });

    // register hote hi user ko turant logged-in kar do (session bana do)
    req.session.userId = user._id;
    req.session.userAgent = friendlyDeviceName(req.headers["user-agent"]);
    req.session.ip = req.ip;
    req.session.loginAt = new Date();

    await logActivity(user._id, "login", `Account created · ${req.session.userAgent} · ${req.ip}`);

    res.json({
      success: true,
      user: {
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
      },
    });
  } catch (err) {
    console.error("Register error:", err);
    res.status(500).json({ error: "Kuch galat ho gaya, thodi der baad try karo." });
  }
});

// ---------------------------------------------------------
// POST /api/login  -> existing user ko login karta hai
// ---------------------------------------------------------
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email aur password dono zaroori hai." });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(401).json({ error: "Email ya password galat hai." });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: "Email ya password galat hai." });
    }

    req.session.userId = user._id;
    req.session.userAgent = friendlyDeviceName(req.headers["user-agent"]);
    req.session.ip = req.ip;
    req.session.loginAt = new Date();

    await logActivity(user._id, "login", `${req.session.userAgent} · ${req.ip}`);

    res.json({
      success: true,
      user: {
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
      },
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Kuch galat ho gaya, thodi der baad try karo." });
  }
});

// ---------------------------------------------------------
// POST /api/logout  -> session khatam kar deta hai
// ---------------------------------------------------------
router.post("/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error("Logout error:", err);
      return res.status(500).json({ error: "Logout nahi ho paaya, dubara try karo." });
    }
    res.clearCookie("connect.sid");
    res.json({ success: true });
  });
});

// ---------------------------------------------------------
// GET /api/me  -> abhi kaun login hai, uski details deta hai
// dashboard.html / profile.html / security.html / navbar isko call karke
// asli naam-email dikhayenge
// ---------------------------------------------------------
router.get("/me", requireAuthApi, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("-password");
    if (!user) {
      return res.status(401).json({ loggedIn: false });
    }
    res.json({ loggedIn: true, user });
  } catch (err) {
    console.error("Me error:", err);
    res.status(500).json({ error: "Kuch galat ho gaya." });
  }
});

// ---------------------------------------------------------
// PUT /api/me  -> logged-in user ki profile details update karta hai
// (Personal Information aur Contact & Location dono sections isi se save hote hain)
// ---------------------------------------------------------
router.put("/me", requireAuthApi, async (req, res) => {
  try {
    const { firstName, lastName, phone, dob, gender, city, state, pincode, country } = req.body;

    const updateFields = {};
    if (firstName !== undefined && firstName.trim()) updateFields.firstName = firstName.trim();
    if (lastName !== undefined && lastName.trim()) updateFields.lastName = lastName.trim();
    if (phone !== undefined) updateFields.phone = phone.trim();
    if (dob !== undefined) updateFields.dob = dob.trim();
    if (gender !== undefined) updateFields.gender = gender;
    if (city !== undefined) updateFields.city = city.trim();
    if (state !== undefined) updateFields.state = state.trim();
    if (pincode !== undefined) updateFields.pincode = pincode.trim();
    if (country !== undefined) updateFields.country = country.trim();

    const user = await User.findByIdAndUpdate(req.session.userId, updateFields, {
      new: true,
      runValidators: true,
    }).select("-password");

    if (!user) {
      return res.status(404).json({ error: "User nahi mila." });
    }

    res.json({ success: true, user });
  } catch (err) {
    console.error("Update profile error:", err);
    res.status(500).json({ error: "Profile update nahi ho paayi." });
  }
});

module.exports = router;
