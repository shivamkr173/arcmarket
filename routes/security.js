const express = require("express");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const { requireAuthApi } = require("../middleware/requireAuth");
const { createRateLimiter } = require("../middleware/rateLimit");
const { logActivity, revokeUserSessions } = require("../utils/activity");

const router = express.Router();

const passwordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: "Too many password update attempts. Please try again later.",
});

router.use(requireAuthApi);

// GET /api/security/overview -> honest security score, 2FA preferences, activity log
router.get("/security/overview", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select(
      "twoFactor activityLog email phone password emailVerified authProvider createdAt"
    );

    let score = 20;
    const tips = [];

    if (user.emailVerified) {
      tips.push({ label: "Email verified", done: true });
      score += 20;
    } else {
      tips.push({ label: "Email verification pending", done: false });
    }

    if (user.password) {
      tips.push({ label: "Password set", done: true });
      score += 20;
    } else {
      tips.push({ label: `Using ${user.authProvider} SSO`, done: true });
      score += 20;
    }

    if (user.twoFactor.authenticatorEnabled || user.twoFactor.smsEnabled || user.twoFactor.emailEnabled) {
      tips.push({ label: "2FA preference enabled", done: true });
      score += 25;
    } else {
      tips.push({ label: "Enable 2FA preference", done: false });
    }

    if (user.phone) {
      tips.push({ label: "Phone added", done: true });
      score += 15;
    } else {
      tips.push({ label: "Add phone number", done: false });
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
      hasPassword: Boolean(user.password),
      twoFactor: user.twoFactor,
      activityLog: user.activityLog.slice(0, 8),
    });
  } catch (err) {
    console.error("Security overview error:", err);
    res.status(500).json({ error: "Could not load security details." });
  }
});

// PUT /api/security/password -> change password (or set initial password for OAuth users)
router.put("/security/password", passwordLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: "New password must be at least 8 characters." });
    }

    const user = await User.findById(req.session.userId);
    if (user.password) {
      if (!currentPassword) {
        return res.status(400).json({ error: "Current password and new password are both required." });
      }
      const isMatch = await bcrypt.compare(String(currentPassword), user.password);
      if (!isMatch) {
        return res.status(401).json({ error: "Current password is incorrect." });
      }
      const isSamePassword = await bcrypt.compare(String(newPassword), user.password);
      if (isSamePassword) {
        return res.status(400).json({ error: "New password must be different from your current password." });
      }
    }

    user.password = await bcrypt.hash(String(newPassword), 10);
    await user.save();

    await logActivity(user._id, "password_changed", user.password ? "Password updated" : "Password created");

    res.json({ success: true });
  } catch (err) {
    console.error("Change password error:", err);
    res.status(500).json({ error: "Could not update password." });
  }
});

// PUT /api/security/2fa -> saves 2FA preferences
router.put("/security/2fa", async (req, res) => {
  try {
    const { method, enabled } = req.body;
    if (!["authenticator", "sms", "email"].includes(method)) {
      return res.status(400).json({ error: "Invalid 2FA method." });
    }

    const fieldMap = {
      authenticator: "twoFactor.authenticatorEnabled",
      sms: "twoFactor.smsEnabled",
      email: "twoFactor.emailEnabled",
    };

    const user = await User.findByIdAndUpdate(
      req.session.userId,
      { [fieldMap[method]]: Boolean(enabled) },
      { new: true }
    ).select("twoFactor");

    const methodLabel = {
      authenticator: "Authenticator App",
      sms: "SMS Verification",
      email: "Email Verification",
    };
    await logActivity(
      req.session.userId,
      "2fa_toggled",
      `${methodLabel[method]} ${enabled ? "enabled" : "disabled"}`
    );

    res.json({ success: true, twoFactor: user.twoFactor });
  } catch (err) {
    console.error("2FA toggle error:", err);
    res.status(500).json({ error: "Could not update 2FA preference." });
  }
});

// GET /api/security/sessions -> scoped MongoDB lookup for current user's sessions
router.get("/security/sessions", async (req, res) => {
  try {
    const sessionsCollection = mongoose.connection.db.collection("sessions");
    const safeId = String(req.session.userId).replace(/[^a-f0-9]/gi, "");
    const docs = await sessionsCollection
      .find({ session: { $regex: new RegExp(`"userId":"${safeId}"`) } })
      .toArray();

    const mySessions = [];
    for (const doc of docs) {
      let sessionData;
      try {
        sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session;
      } catch {
        continue;
      }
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

    mySessions.sort((a, b) => {
      if (a.isCurrent) return -1;
      if (b.isCurrent) return 1;
      return new Date(b.loginAt) - new Date(a.loginAt);
    });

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

    if (!doc) {
      return res.status(404).json({ error: "Session not found." });
    }

    let sessionData;
    try {
      sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session;
    } catch {
      return res.status(400).json({ error: "Invalid session data." });
    }

    if (String(sessionData.userId) !== String(req.session.userId)) {
      return res.status(403).json({ error: "You cannot revoke another user's session." });
    }

    await sessionsCollection.deleteOne({ _id: req.params.id });
    await logActivity(req.session.userId, "session_revoked", `Session ended: ${sessionData.userAgent || "device"}`);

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
    await logActivity(req.session.userId, "session_revoked", `Signed out of ${revokedCount} other session(s)`);
    res.json({ success: true, revokedCount });
  } catch (err) {
    console.error("Revoke other sessions error:", err);
    res.status(500).json({ error: "Could not revoke other sessions." });
  }
});

module.exports = router;
