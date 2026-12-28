const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { requireAuthApi, homePageForRole } = require("../middleware/requireAuth");
const { createRateLimiter } = require("../middleware/rateLimit");
const { logActivity, establishSession, revokeUserSessions, getBaseUrl } = require("../utils/activity");
const { isSmtpConfigured, sendPasswordResetEmail } = require("../utils/mailer");

const router = express.Router();

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: "Too many auth attempts. Please wait a few minutes and try again.",
});

const resetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many password reset requests. Please wait a few minutes.",
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeUser(user) {
  return {
    _id: user._id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone || "",
    gender: user.gender || "",
    role: user.role || "customer",
    isActive: user.isActive !== false,
    authProvider: user.authProvider || "local",
    emailVerified: Boolean(user.emailVerified),
    hasPassword: Boolean(user.password),
    city: user.city || "",
    state: user.state || "",
    pincode: user.pincode || "",
    country: user.country || "India",
    dob: user.dob || "",
    arcPoints: user.arcPoints || 0,
    twoFactor: user.twoFactor,
    createdAt: user.createdAt,
  };
}

// POST /api/register -> creates a customer account ONLY (never accepts role from client)
router.post("/register", authLimiter, async (req, res) => {
  try {
    const { firstName, lastName, email, phone, gender, password } = req.body;

    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({ error: "Please fill first name, last name, email and password." });
    }
    const cleanEmail = String(email).toLowerCase().trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(409).json({ error: "An account with this email already exists. Please log in." });
    }

    const hashedPassword = await bcrypt.hash(String(password), 10);

    const user = await User.create({
      firstName: String(firstName).trim().slice(0, 60),
      lastName: String(lastName).trim().slice(0, 60),
      email: cleanEmail,
      phone: String(phone || "").trim().slice(0, 20),
      gender: String(gender || "").trim().slice(0, 20),
      password: hashedPassword,
      role: "customer",
      isActive: true,
      authProvider: "local",
    });

    await establishSession(req, user);
    await logActivity(user._id, "login", `Account created · ${req.session.userAgent} · ${req.ip}`);

    res.json({
      success: true,
      user: sanitizeUser(user),
      redirectTo: "index.html",
    });
  } catch (err) {
    console.error("Register error:", err);
    res.status(500).json({ error: "Something went wrong. Please try again later." });
  }
});

// POST /api/login -> authenticates customer, employee, or admin
router.post("/login", authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are both required." });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    if (user.isActive === false) {
      return res.status(403).json({ error: "Your account has been suspended. Please contact support." });
    }

    if (!user.password) {
      return res.status(400).json({
        error: `This account uses ${user.authProvider || "social"} sign-in. Continue with ${user.authProvider || "OAuth"} or use Forgot Password to set a password.`,
      });
    }

    const isMatch = await bcrypt.compare(String(password), user.password);
    if (!isMatch) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    await establishSession(req, user);
    await logActivity(user._id, "login", `${req.session.userAgent} · ${req.ip}`);

    res.json({
      success: true,
      user: sanitizeUser(user),
      redirectTo: homePageForRole(user.role),
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Something went wrong. Please try again later." });
  }
});

// POST /api/logout
router.post("/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error("Logout error:", err);
      return res.status(500).json({ error: "Could not log out. Please try again." });
    }
    res.clearCookie("connect.sid");
    res.json({ success: true });
  });
});

// POST /api/forgot-password -> generates SHA-256 hashed 15-minute reset token
router.post("/forgot-password", resetLimiter, async (req, res) => {
  try {
    const cleanEmail = String(req.body.email || "").toLowerCase().trim();
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    const genericMsg = "If an account exists for this email, a password reset link has been sent.";
    const user = await User.findOne({ email: cleanEmail });
    if (!user || user.isActive === false) {
      return res.json({ success: true, message: genericMsg });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");

    user.resetPasswordTokenHash = tokenHash;
    user.resetPasswordExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    const resetUrl = `${getBaseUrl(req)}/reset-password.html?token=${rawToken}`;
    const mailResult = await sendPasswordResetEmail({
      to: user.email,
      name: user.firstName,
      resetUrl,
    });

    await logActivity(user._id, "password_reset_requested", `Reset requested · ${req.ip}`);

    if (mailResult.sent) {
      return res.json({ success: true, message: genericMsg });
    }

    // If SMTP is not configured, allow a direct reset link ONLY in development or explicit DEMO mode
    const allowDemoLink =
      process.env.NODE_ENV !== "production" || process.env.ALLOW_DEMO_RESET_LINK === "true";

    if (allowDemoLink) {
      return res.json({
        success: true,
        message: "SMTP is not configured, so a demo reset link has been generated below (valid for 15 minutes).",
        demoResetUrl: `/reset-password.html?token=${rawToken}`,
      });
    }

    return res.status(503).json({
      error: "Email service (SMTP) is not configured yet. Please ask the administrator to configure SMTP settings.",
    });
  } catch (err) {
    console.error("Forgot password error:", err);
    res.status(500).json({ error: "Could not process password reset request." });
  }
});

// POST /api/reset-password -> verifies reset token, sets new password, revokes old sessions
router.post("/reset-password", resetLimiter, async (req, res) => {
  try {
    const token = String(req.body.token || "").trim();
    const newPassword = String(req.body.newPassword || "");

    if (!token) {
      return res.status(400).json({ error: "Reset token is missing." });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: "New password must be at least 8 characters." });
    }

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const user = await User.findOne({
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpiresAt: { $gt: new Date() },
    });

    if (!user) {
      return res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    await user.save();

    await revokeUserSessions(user._id);
    await logActivity(user._id, "password_changed", "Password reset via recovery link");

    res.json({ success: true, message: "Password reset successfully. You can now sign in." });
  } catch (err) {
    console.error("Reset password error:", err);
    res.status(500).json({ error: "Could not reset password." });
  }
});

// GET /api/me
router.get("/me", requireAuthApi, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("-password -resetPasswordTokenHash");
    if (!user || user.isActive === false) {
      return res.status(401).json({ loggedIn: false });
    }
    res.json({ loggedIn: true, user: sanitizeUser(user), smtpConfigured: isSmtpConfigured() });
  } catch (err) {
    console.error("Me error:", err);
    res.status(500).json({ error: "Could not load account details." });
  }
});

// PUT /api/me
router.put("/me", requireAuthApi, async (req, res) => {
  try {
    const { firstName, lastName, phone, dob, gender, city, state, pincode, country } = req.body;

    const updateFields = {};
    if (firstName !== undefined && String(firstName).trim()) updateFields.firstName = String(firstName).trim().slice(0, 60);
    if (lastName !== undefined && String(lastName).trim()) updateFields.lastName = String(lastName).trim().slice(0, 60);
    if (phone !== undefined) updateFields.phone = String(phone).trim().slice(0, 20);
    if (dob !== undefined) updateFields.dob = String(dob).trim().slice(0, 20);
    if (gender !== undefined) updateFields.gender = String(gender).trim().slice(0, 20);
    if (city !== undefined) updateFields.city = String(city).trim().slice(0, 60);
    if (state !== undefined) updateFields.state = String(state).trim().slice(0, 60);
    if (pincode !== undefined) updateFields.pincode = String(pincode).trim().slice(0, 15);
    if (country !== undefined) updateFields.country = String(country).trim().slice(0, 60);

    const user = await User.findByIdAndUpdate(req.session.userId, updateFields, {
      new: true,
      runValidators: true,
    }).select("-password -resetPasswordTokenHash");

    if (!user) {
      return res.status(404).json({ error: "User not found." });
    }

    res.json({ success: true, user: sanitizeUser(user) });
  } catch (err) {
    console.error("Update profile error:", err);
    res.status(500).json({ error: "Could not update profile." });
  }
});

module.exports = router;
