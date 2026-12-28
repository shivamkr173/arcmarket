const express = require("express");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const { requireAuthApi } = require("../middleware/requireAuth");
const { createRateLimiter } = require("../middleware/rateLimit");
const { logActivity, revokeUserSessions } = require("../utils/activity");
const { notifyUser, notifyAdmins, hashOtp, generateSixDigitOtp, generateTotpKey } = require("../utils/notify");
const { isSmtpConfigured, sendOtpEmail } = require("../utils/mailer");

const router = express.Router();

const passwordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: "Too many password update attempts. Please try again later.",
});

const otpLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: "Too many OTP requests. Please wait a few minutes.",
});

router.use(requireAuthApi);

// GET /api/security/overview -> real score, verification flags, 2FA status, activity log
router.get("/security/overview", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select(
      "twoFactor activityLog email phone password emailVerified phoneVerified authProvider createdAt"
    );

    let score = 15;
    const tips = [];

    if (user.emailVerified) {
      tips.push({ label: "Email verified", done: true });
      score += 20;
    } else {
      tips.push({ label: "Verify email (OTP)", done: false });
    }

    if (user.phoneVerified) {
      tips.push({ label: "Phone verified", done: true });
      score += 15;
    } else if (user.phone) {
      tips.push({ label: "Verify phone (OTP)", done: false });
      score += 5;
    } else {
      tips.push({ label: "Add & verify phone", done: false });
    }

    if (user.password) {
      tips.push({ label: "Password set", done: true });
      score += 20;
    } else {
      tips.push({ label: `Using ${user.authProvider} SSO`, done: true });
      score += 20;
    }

    if (user.twoFactor.authenticatorEnabled || user.twoFactor.smsEnabled || user.twoFactor.emailEnabled) {
      tips.push({ label: "2FA active", done: true });
      score += 30;
    } else {
      tips.push({ label: "Enable 2FA", done: false });
    }

    score = Math.min(score, 100);
    let scoreLabel = "Needs Attention";
    if (score >= 85) scoreLabel = "Excellent";
    else if (score >= 60) scoreLabel = "Good";
    else if (score >= 40) scoreLabel = "Fair";

    res.json({
      score,
      scoreLabel,
      tips,
      emailVerified: Boolean(user.emailVerified),
      phoneVerified: Boolean(user.phoneVerified),
      phone: user.phone || "",
      hasPassword: Boolean(user.password),
      twoFactor: user.twoFactor,
      activityLog: user.activityLog.slice(0, 12),
    });
  } catch (err) {
    console.error("Security overview error:", err);
    res.status(500).json({ error: "Could not load security details." });
  }
});

// POST /api/security/otp/send -> sends OTP for email/phone/2FA setup
router.post("/security/otp/send", otpLimiter, async (req, res) => {
  try {
    const allowed = ["verify_email", "verify_phone", "enable_2fa_email", "enable_2fa_sms", "enable_2fa_totp"];
    const purpose = String(req.body.purpose || "").trim();
    if (!allowed.includes(purpose)) return res.status(400).json({ error: "Invalid OTP purpose." });

    const user = await User.findById(req.session.userId);
    if (!user) return res.status(404).json({ error: "User not found." });

    if ((purpose === "verify_phone" || purpose === "enable_2fa_sms") && !user.phone) {
      return res.status(400).json({ error: "Please add your phone number on the Profile page first." });
    }

    const otp = generateSixDigitOtp();
    user.otpChallenge = {
      hash: hashOtp(otp),
      purpose,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    };

    let totpSetupKey = "";
    if (purpose === "enable_2fa_totp") {
      totpSetupKey = generateTotpKey();
      user.totpSetupKey = totpSetupKey;
    }
    await user.save();

    let sentViaEmail = false;
    if ((purpose === "verify_email" || purpose === "enable_2fa_email") && isSmtpConfigured()) {
      const mail = await sendOtpEmail({
        to: user.email,
        name: user.firstName,
        otp,
        purpose: purpose.replace(/_/g, " "),
      });
      sentViaEmail = mail.sent;
    }

    await logActivity(user._id, "otp_sent", `OTP generated for ${purpose.replace(/_/g, " ")}`, req.ip);

    const payload = {
      success: true,
      purpose,
      message: sentViaEmail
        ? `6-digit OTP sent to ${user.email}`
        : `6-digit verification code generated for ${purpose.replace(/_/g, " ")}.`,
    };
    if (totpSetupKey) payload.totpSetupKey = totpSetupKey;
    // Sandbox demo fallback when SMTP/SMS gateway isn't configured
    if (!sentViaEmail) payload.demoOtp = otp;

    res.json(payload);
  } catch (err) {
    console.error("Send OTP error:", err);
    res.status(500).json({ error: "Could not send OTP." });
  }
});

// POST /api/security/otp/verify -> verifies OTP and activates flag/2FA
router.post("/security/otp/verify", otpLimiter, async (req, res) => {
  try {
    const purpose = String(req.body.purpose || "").trim();
    const otp = String(req.body.otp || "").trim();
    if (!/^\d{6}$/.test(otp)) return res.status(400).json({ error: "Enter a valid 6-digit OTP." });

    const user = await User.findById(req.session.userId);
    if (!user) return res.status(404).json({ error: "User not found." });

    const ch = user.otpChallenge;
    if (!ch || ch.purpose !== purpose || !ch.expiresAt || new Date(ch.expiresAt) < new Date()) {
      return res.status(400).json({ error: "OTP expired or not found. Please request a new code." });
    }
    if (hashOtp(otp) !== ch.hash) {
      return res.status(400).json({ error: "Incorrect OTP. Please try again." });
    }

    user.otpChallenge = { hash: null, purpose: "", expiresAt: null };
    let msg = "Verification complete!";
    let auditText = "";

    if (purpose === "verify_email") {
      user.emailVerified = true;
      msg = "Email verified successfully!";
      auditText = "Email verified via OTP";
    } else if (purpose === "verify_phone") {
      user.phoneVerified = true;
      msg = "Phone number verified successfully!";
      auditText = "Phone verified via OTP";
    } else if (purpose === "enable_2fa_email") {
      user.emailVerified = true;
      user.twoFactor.emailEnabled = true;
      msg = "Email 2FA enabled! Login will now ask for an OTP.";
      auditText = "Email 2FA enabled (OTP verified)";
    } else if (purpose === "enable_2fa_sms") {
      user.phoneVerified = true;
      user.twoFactor.smsEnabled = true;
      msg = "SMS 2FA enabled! Login will now ask for an OTP.";
      auditText = "SMS 2FA enabled (OTP verified)";
    } else if (purpose === "enable_2fa_totp") {
      user.twoFactor.authenticatorEnabled = true;
      msg = "Authenticator App 2FA enabled!";
      auditText = "Authenticator App 2FA enabled (OTP verified)";
    }

    await user.save();
    await logActivity(user._id, "2fa_toggled", auditText, req.ip);
    await notifyUser(user._id, {
      category: "security",
      title: "Security Verification Complete",
      message: msg,
      link: "security.html",
    });
    await notifyAdmins({
      category: "security",
      title: "User Security Updated",
      message: `${user.email}: ${auditText}`,
      link: "admin.html",
      meta: { userId: String(user._id) },
    });

    res.json({
      success: true,
      message: msg,
      emailVerified: user.emailVerified,
      phoneVerified: user.phoneVerified,
      twoFactor: user.twoFactor,
    });
  } catch (err) {
    console.error("Verify OTP error:", err);
    res.status(500).json({ error: "Could not verify OTP." });
  }
});

// PUT /api/security/password
router.put("/security/password", passwordLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: "New password must be at least 8 characters." });
    }

    const user = await User.findById(req.session.userId);
    const hadPassword = Boolean(user.password);
    if (hadPassword) {
      if (!currentPassword) return res.status(400).json({ error: "Current password and new password are required." });
      const isMatch = await bcrypt.compare(String(currentPassword), user.password);
      if (!isMatch) return res.status(401).json({ error: "Current password is incorrect." });
      const isSame = await bcrypt.compare(String(newPassword), user.password);
      if (isSame) return res.status(400).json({ error: "New password must be different from current password." });
    }

    user.password = await bcrypt.hash(String(newPassword), 10);
    await user.save();

    await logActivity(user._id, "password_changed", hadPassword ? "Password updated" : "Initial password created", req.ip);
    await notifyUser(user._id, {
      category: "security",
      title: "Password Changed",
      message: "Your ArcMarket password was updated successfully.",
      link: "security.html",
    });
    await notifyAdmins({
      category: "security",
      title: "User Password Changed",
      message: `${user.email} updated their account password.`,
      link: "admin.html",
    });

    res.json({ success: true });
  } catch (err) {
    console.error("Change password error:", err);
    res.status(500).json({ error: "Could not update password." });
  }
});

// PUT /api/security/2fa -> disables a 2FA method (enabling requires OTP verification above)
router.put("/security/2fa", async (req, res) => {
  try {
    const { method, enabled } = req.body;
    if (!["authenticator", "sms", "email"].includes(method)) return res.status(400).json({ error: "Invalid 2FA method." });

    if (enabled) {
      return res.status(400).json({ error: "Please complete OTP verification to enable 2FA." });
    }

    const fieldMap = {
      authenticator: "twoFactor.authenticatorEnabled",
      sms: "twoFactor.smsEnabled",
      email: "twoFactor.emailEnabled",
    };

    const user = await User.findByIdAndUpdate(
      req.session.userId,
      { [fieldMap[method]]: false },
      { new: true }
    ).select("twoFactor email");

    const methodLabel = { authenticator: "Authenticator App", sms: "SMS Verification", email: "Email Verification" };
    await logActivity(req.session.userId, "2fa_toggled", `${methodLabel[method]} disabled`, req.ip);
    await notifyAdmins({
      category: "security",
      title: "2FA Disabled",
      message: `${user.email} disabled ${methodLabel[method]} 2FA.`,
      link: "admin.html",
    });

    res.json({ success: true, twoFactor: user.twoFactor });
  } catch (err) {
    console.error("2FA toggle error:", err);
    res.status(500).json({ error: "Could not update 2FA setting." });
  }
});

// GET /api/security/sessions
router.get("/security/sessions", async (req, res) => {
  try {
    const sessionsCollection = mongoose.connection.db.collection("sessions");
    const safeId = String(req.session.userId).replace(/[^a-f0-9]/gi, "");
    const docs = await sessionsCollection.find({ session: { $regex: new RegExp(`"userId":"${safeId}"`) } }).toArray();

    const mySessions = [];
    for (const doc of docs) {
      let sessionData;
      try { sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session; } catch { continue; }
      if (sessionData && String(sessionData.userId) === String(req.session.userId)) {
        mySessions.push({
          id: doc._id,
          isCurrent: doc._id === req.sessionID,
          userAgent: sessionData.userAgent || "Unknown device",
          ip: sessionData.ip || "Unknown IP",
          loginAt: sessionData.loginAt || null,
          expiresAt: doc.expires,
        });
      }
    }

    mySessions.sort((a, b) => (a.isCurrent ? -1 : b.isCurrent ? 1 : new Date(b.loginAt) - new Date(a.loginAt)));
    res.json({ sessions: mySessions });
  } catch (err) {
    console.error("Get sessions error:", err);
    res.status(500).json({ error: "Could not load active sessions." });
  }
});

// POST /api/security/sessions/:id/revoke
router.post("/security/sessions/:id/revoke", async (req, res) => {
  try {
    const sessionsCollection = mongoose.connection.db.collection("sessions");
    const doc = await sessionsCollection.findOne({ _id: req.params.id });
    if (!doc) return res.status(404).json({ error: "Session not found." });

    let sessionData;
    try { sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session; } catch {
      return res.status(400).json({ error: "Invalid session data." });
    }
    if (String(sessionData.userId) !== String(req.session.userId)) {
      return res.status(403).json({ error: "You cannot revoke another user's session." });
    }

    await sessionsCollection.deleteOne({ _id: req.params.id });
    await logActivity(req.session.userId, "session_revoked", `Session ended: ${sessionData.userAgent || "device"}`, req.ip);
    res.json({ success: true });
  } catch (err) {
    console.error("Revoke session error:", err);
    res.status(500).json({ error: "Could not revoke session." });
  }
});

// POST /api/security/sessions/revoke-others
router.post("/security/sessions/revoke-others", async (req, res) => {
  try {
    const revokedCount = await revokeUserSessions(req.session.userId, req.sessionID);
    await logActivity(req.session.userId, "session_revoked", `Signed out of ${revokedCount} other session(s)`, req.ip);
    res.json({ success: true, revokedCount });
  } catch (err) {
    console.error("Revoke other sessions error:", err);
    res.status(500).json({ error: "Could not revoke other sessions." });
  }
});

module.exports = router;
