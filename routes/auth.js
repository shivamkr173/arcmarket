const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Notification = require("../models/Notification");
const { requireAuthApi, homePageForRole } = require("../middleware/requireAuth");
const { createRateLimiter } = require("../middleware/rateLimit");
const { logActivity, establishSession, revokeUserSessions, getBaseUrl } = require("../utils/activity");
const { notifyUser, notifyAdmins, recordAuditEvent, hashOtp, generateSixDigitOtp } = require("../utils/notify");
const { isSmtpConfigured, sendPasswordResetEmail, sendOtpEmail } = require("../utils/mailer");

const router = express.Router();

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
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
    phoneVerified: Boolean(user.phoneVerified),
    avatarUrl: user.avatarUrl || "",
    hasPassword: Boolean(user.password),
    city: user.city || "",
    state: user.state || "",
    pincode: user.pincode || "",
    country: user.country || "India",
    dob: user.dob || "",
    arcPoints: user.arcPoints || 0,
    twoFactor: user.twoFactor || { authenticatorEnabled: false, smsEnabled: false, emailEnabled: false },
    notifications: user.notifications || {
      orderUpdates: true,
      smsAlerts: true,
      promoOffers: true,
      securityAlerts: true,
    },
    createdAt: user.createdAt,
  };
}

// POST /api/register -> customer account only
router.post("/register", authLimiter, async (req, res) => {
  try {
    const { firstName, lastName, email, phone, gender, password } = req.body;

    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({ error: "Please fill first name, last name, email and password." });
    }
    const cleanEmail = String(email).toLowerCase().trim();
    if (!EMAIL_RE.test(cleanEmail)) return res.status(400).json({ error: "Please enter a valid email address." });
    if (String(password).length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) return res.status(409).json({ error: "An account with this email already exists. Please log in." });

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
    await logActivity(user._id, "login", `Account created · ${req.session.userAgent}`, req.ip);
    await notifyUser(user._id, {
      category: "account",
      title: "Welcome to ArcMarket!",
      message: "Your account is ready. Verify your email and phone from Profile for extra security.",
      link: "profile.html",
    });
    await notifyAdmins({
      category: "account",
      title: "New User Registered",
      message: `${user.firstName} ${user.lastName} (${user.email}) joined ArcMarket.`,
      link: "admin.html",
      meta: { userId: String(user._id) },
    });

    res.json({ success: true, user: sanitizeUser(user), redirectTo: "index.html" });
  } catch (err) {
    console.error("Register error:", err);
    res.status(500).json({ error: "Something went wrong. Please try again later." });
  }
});

// POST /api/login -> enforces 2FA OTP challenge when enabled
router.post("/login", authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: "Email and password are both required." });

    const cleanEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail });
    if (!user) return res.status(401).json({ error: "Invalid email or password." });
    if (user.isActive === false) {
      return res.status(403).json({ error: "Your account is deactivated or suspended. Contact support." });
    }
    if (!user.password) {
      return res.status(400).json({
        error: `This account uses ${user.authProvider || "social"} sign-in. Continue with ${user.authProvider || "OAuth"} or use Forgot Password.`,
      });
    }

    const isMatch = await bcrypt.compare(String(password), user.password);
    if (!isMatch) return res.status(401).json({ error: "Invalid email or password." });

    const tfa = user.twoFactor || {};
    const methods = [];
    if (tfa.authenticatorEnabled) methods.push("Authenticator");
    if (tfa.smsEnabled) methods.push("SMS");
    if (tfa.emailEnabled) methods.push("Email");

    // Enforce 2FA OTP verification before creating login session
    if (methods.length > 0) {
      const otp = generateSixDigitOtp();
      user.otpChallenge = {
        hash: hashOtp(otp),
        purpose: "login_2fa",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      };
      await user.save();

      req.session.pending2FAUserId = String(user._id);
      await new Promise((resolve) => req.session.save(resolve));

      let emailSent = false;
      if (tfa.emailEnabled && isSmtpConfigured()) {
        const mail = await sendOtpEmail({ to: user.email, name: user.firstName, otp, purpose: "2FA login" });
        emailSent = mail.sent;
      }

      const payload = {
        requires2FA: true,
        methods,
        message: emailSent
          ? `We sent a 6-digit 2FA code to ${user.email}.`
          : `Enter the 6-digit 2FA verification code (${methods.join(" / ")}).`,
      };

      // Provide demoOtp when live email/SMS isn't configured so user can test 2FA end-to-end
      if (!emailSent) payload.demoOtp = otp;
      return res.json(payload);
    }

    await establishSession(req, user);
    await logActivity(user._id, "login", `${req.session.userAgent} · ${req.ip}`, req.ip);

    if (user.notifications?.securityAlerts !== false) {
      await notifyUser(user._id, {
        category: "security",
        title: "New Sign-In Detected",
        message: `Signed in from ${req.session.userAgent} (IP: ${req.ip}).`,
        link: "security.html",
      });
    }

    res.json({ success: true, user: sanitizeUser(user), redirectTo: homePageForRole(user.role) });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Something went wrong. Please try again later." });
  }
});

// POST /api/login/verify-2fa -> completes 2FA login challenge
router.post("/login/verify-2fa", authLimiter, async (req, res) => {
  try {
    const userId = req.session.pending2FAUserId;
    const otp = String(req.body.otp || "").trim();
    if (!userId) return res.status(400).json({ error: "2FA session expired. Please sign in again." });
    if (!/^\d{6}$/.test(otp)) return res.status(400).json({ error: "Enter a valid 6-digit OTP." });

    const user = await User.findById(userId);
    if (!user || user.isActive === false) return res.status(401).json({ error: "Account not found or inactive." });

    const challenge = user.otpChallenge;
    if (
      !challenge ||
      challenge.purpose !== "login_2fa" ||
      !challenge.expiresAt ||
      new Date(challenge.expiresAt) < new Date()
    ) {
      return res.status(400).json({ error: "OTP expired. Please sign in again." });
    }

    if (hashOtp(otp) !== challenge.hash) {
      await recordAuditEvent({ actor: user, action: "2fa_failed", details: "Incorrect 2FA OTP at login", ip: req.ip });
      return res.status(401).json({ error: "Incorrect 2FA OTP. Please try again." });
    }

    user.otpChallenge = { hash: null, purpose: "", expiresAt: null };
    await user.save();

    await establishSession(req, user);
    await logActivity(user._id, "login", `2FA Verified · ${req.session.userAgent}`, req.ip);
    await notifyAdmins({
      category: "security",
      title: "2FA Login Verified",
      message: `${user.email} passed 2FA verification (${req.session.userAgent}).`,
      link: "admin.html",
    });

    res.json({ success: true, user: sanitizeUser(user), redirectTo: homePageForRole(user.role) });
  } catch (err) {
    console.error("Verify 2FA login error:", err);
    res.status(500).json({ error: "Could not verify 2FA code." });
  }
});

// POST /api/logout
router.post("/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.status(500).json({ error: "Could not log out." });
    res.clearCookie("connect.sid");
    res.json({ success: true });
  });
});

// POST /api/forgot-password
router.post("/forgot-password", resetLimiter, async (req, res) => {
  try {
    const cleanEmail = String(req.body.email || "").toLowerCase().trim();
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) return res.status(400).json({ error: "Enter a valid email address." });

    const genericMsg = "If an account exists for this email, a password reset link has been sent.";
    const user = await User.findOne({ email: cleanEmail });
    if (!user || user.isActive === false) return res.json({ success: true, message: genericMsg });

    const rawToken = crypto.randomBytes(32).toString("hex");
    user.resetPasswordTokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    user.resetPasswordExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    const resetUrl = `${getBaseUrl(req)}/reset-password.html?token=${rawToken}`;
    const mailResult = await sendPasswordResetEmail({ to: user.email, name: user.firstName, resetUrl });

    await logActivity(user._id, "password_reset_requested", `Reset requested`, req.ip);
    await notifyAdmins({
      category: "security",
      title: "Password Reset Requested",
      message: `${user.email} requested a password reset link.`,
      link: "admin.html",
    });

    if (mailResult.sent) return res.json({ success: true, message: genericMsg });

    const allowDemoLink = process.env.NODE_ENV !== "production" || process.env.ALLOW_DEMO_RESET_LINK === "true";
    if (allowDemoLink) {
      return res.json({
        success: true,
        message: "SMTP is not configured, so a demo reset link is shown below (valid 15 min).",
        demoResetUrl: `/reset-password.html?token=${rawToken}`,
      });
    }
    return res.status(503).json({ error: "Email service (SMTP) is not configured yet." });
  } catch (err) {
    console.error("Forgot password error:", err);
    res.status(500).json({ error: "Could not process password reset request." });
  }
});

// POST /api/reset-password
router.post("/reset-password", resetLimiter, async (req, res) => {
  try {
    const token = String(req.body.token || "").trim();
    const newPassword = String(req.body.newPassword || "");
    if (!token) return res.status(400).json({ error: "Reset token is missing." });
    if (newPassword.length < 8) return res.status(400).json({ error: "New password must be at least 8 characters." });

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const user = await User.findOne({ resetPasswordTokenHash: tokenHash, resetPasswordExpiresAt: { $gt: new Date() } });
    if (!user) return res.status(400).json({ error: "Invalid or expired reset link." });

    user.password = await bcrypt.hash(newPassword, 10);
    user.resetPasswordTokenHash = null;
    user.resetPasswordExpiresAt = null;
    await user.save();

    await revokeUserSessions(user._id);
    await logActivity(user._id, "password_changed", "Password reset via recovery link", req.ip);
    await notifyAdmins({
      category: "security",
      title: "Password Reset Completed",
      message: `${user.email} reset their password and older sessions were revoked.`,
      link: "admin.html",
    });

    res.json({ success: true, message: "Password reset successfully. You can now sign in." });
  } catch (err) {
    console.error("Reset password error:", err);
    res.status(500).json({ error: "Could not reset password." });
  }
});

// GET /api/me
router.get("/me", requireAuthApi, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select("-password -resetPasswordTokenHash -otpChallenge");
    if (!user || user.isActive === false) return res.status(401).json({ loggedIn: false });
    const unreadNotifications = await Notification.countDocuments({
      audience: "user",
      recipient: req.session.userId,
      isRead: false,
    });
    res.json({ loggedIn: true, user: sanitizeUser(user), unreadNotifications, smtpConfigured: isSmtpConfigured() });
  } catch (err) {
    console.error("Me error:", err);
    res.status(500).json({ error: "Could not load account details." });
  }
});

// PUT /api/me -> update profile / location & notify Admin
router.put("/me", requireAuthApi, async (req, res) => {
  try {
    const current = await User.findById(req.session.userId);
    if (!current) return res.status(404).json({ error: "User not found." });

    const { firstName, lastName, phone, dob, gender, city, state, pincode, country } = req.body;
    const updateFields = {};
    const changed = [];

    if (firstName !== undefined && String(firstName).trim()) { updateFields.firstName = String(firstName).trim().slice(0, 60); changed.push("firstName"); }
    if (lastName !== undefined && String(lastName).trim()) { updateFields.lastName = String(lastName).trim().slice(0, 60); changed.push("lastName"); }
    if (phone !== undefined) {
      const cleanPhone = String(phone).trim().slice(0, 20);
      if (cleanPhone !== (current.phone || "")) {
        updateFields.phone = cleanPhone;
        updateFields.phoneVerified = false; // Require re-verification if phone changes
        changed.push("phone");
      }
    }
    if (dob !== undefined) { updateFields.dob = String(dob).trim().slice(0, 20); changed.push("dob"); }
    if (gender !== undefined) { updateFields.gender = String(gender).trim().slice(0, 20); changed.push("gender"); }
    if (city !== undefined) { updateFields.city = String(city).trim().slice(0, 60); changed.push("city"); }
    if (state !== undefined) { updateFields.state = String(state).trim().slice(0, 60); changed.push("state"); }
    if (pincode !== undefined) { updateFields.pincode = String(pincode).trim().slice(0, 15); changed.push("pincode"); }
    if (country !== undefined) { updateFields.country = String(country).trim().slice(0, 60); changed.push("country"); }

    const user = await User.findByIdAndUpdate(req.session.userId, updateFields, { new: true, runValidators: true })
      .select("-password -resetPasswordTokenHash -otpChallenge");

    if (changed.length) {
      await logActivity(user._id, "profile_updated", `Updated: ${changed.join(", ")}`, req.ip);
      await notifyAdmins({
        category: "account",
        title: "Profile Updated",
        message: `${user.email} updated profile fields: ${changed.join(", ")}.`,
        link: "admin.html",
        meta: { userId: String(user._id) },
      });
    }

    res.json({ success: true, user: sanitizeUser(user) });
  } catch (err) {
    console.error("Update profile error:", err);
    res.status(500).json({ error: "Could not update profile." });
  }
});

// PUT /api/me/avatar -> save compressed data-URL avatar
router.put("/me/avatar", requireAuthApi, async (req, res) => {
  try {
    const avatarUrl = String(req.body.avatarUrl || "").trim();
    if (avatarUrl && !/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatarUrl)) {
      return res.status(400).json({ error: "Invalid image format. Use PNG, JPEG, or WebP." });
    }
    if (avatarUrl.length > 450000) {
      return res.status(400).json({ error: "Image is too large after compression. Choose a smaller photo." });
    }

    const user = await User.findByIdAndUpdate(req.session.userId, { avatarUrl }, { new: true })
      .select("-password -resetPasswordTokenHash -otpChallenge");
    await logActivity(user._id, "profile_updated", avatarUrl ? "Profile photo updated" : "Profile photo removed", req.ip);
    await notifyAdmins({
      category: "account",
      title: "Profile Photo Changed",
      message: `${user.email} ${avatarUrl ? "uploaded a new profile photo" : "removed their profile photo"}.`,
      link: "admin.html",
    });

    res.json({ success: true, user: sanitizeUser(user) });
  } catch (err) {
    console.error("Avatar upload error:", err);
    res.status(500).json({ error: "Could not save profile photo." });
  }
});

// PUT /api/me/preferences -> notification preference toggles
router.put("/me/preferences", requireAuthApi, async (req, res) => {
  try {
    const allowedKeys = ["orderUpdates", "smsAlerts", "promoOffers", "securityAlerts"];
    const update = {};
    for (const k of allowedKeys) {
      if (typeof req.body[k] === "boolean") update[`notifications.${k}`] = req.body[k];
    }

    const user = await User.findByIdAndUpdate(req.session.userId, update, { new: true })
      .select("-password -resetPasswordTokenHash -otpChallenge");

    await logActivity(user._id, "preferences_updated", `Updated notification preferences`, req.ip);
    res.json({ success: true, notifications: user.notifications });
  } catch (err) {
    console.error("Preferences error:", err);
    res.status(500).json({ error: "Could not save preferences." });
  }
});

// POST /api/me/deactivate -> temporarily disable own account
router.post("/me/deactivate", requireAuthApi, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    if (!user) return res.status(404).json({ error: "User not found." });
    if (user.role === "admin") {
      return res.status(400).json({ error: "Admin accounts cannot self-deactivate." });
    }

    user.isActive = false;
    await user.save();
    await revokeUserSessions(user._id);
    await recordAuditEvent({ actor: user, action: "account_deactivated", details: "User deactivated their own account", ip: req.ip });
    await notifyAdmins({
      category: "security",
      title: "Account Deactivated",
      message: `${user.firstName} ${user.lastName} (${user.email}) deactivated their account.`,
      link: "admin.html",
    });

    req.session.destroy(() => {
      res.clearCookie("connect.sid");
      res.json({ success: true });
    });
  } catch (err) {
    console.error("Deactivate error:", err);
    res.status(500).json({ error: "Could not deactivate account." });
  }
});

// DELETE /api/me -> permanently delete own account (requires confirmText === "DELETE")
router.delete("/me", requireAuthApi, async (req, res) => {
  try {
    if (String(req.body.confirmText || "").trim() !== "DELETE") {
      return res.status(400).json({ error: 'Type "DELETE" to permanently delete your account.' });
    }
    const user = await User.findById(req.session.userId);
    if (!user) return res.status(404).json({ error: "User not found." });
    if (user.role === "admin") {
      return res.status(400).json({ error: "Admin accounts cannot self-delete." });
    }

    await recordAuditEvent({
      actor: user,
      action: "account_deleted",
      details: `User permanently deleted account (${user.email})`,
      ip: req.ip,
    });
    await notifyAdmins({
      category: "security",
      title: "Account Permanently Deleted",
      message: `${user.firstName} ${user.lastName} (${user.email}) deleted their account.`,
      link: "admin.html",
    });

    await revokeUserSessions(user._id);
    await Notification.deleteMany({ recipient: user._id });
    await user.deleteOne();

    req.session.destroy(() => {
      res.clearCookie("connect.sid");
      res.json({ success: true });
    });
  } catch (err) {
    console.error("Delete account error:", err);
    res.status(500).json({ error: "Could not delete account." });
  }
});

module.exports = router;
