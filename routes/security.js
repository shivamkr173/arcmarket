const express = require("express");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const { requireAuthApi } = require("../middleware/requireAuth");

const router = express.Router();

// Saare routes yahan sirf logged-in user hi use kar sakta hai
router.use(requireAuthApi);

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

// ===========================================================
// SECURITY OVERVIEW - score, 2FA status, activity log
// ===========================================================
router.get("/security/overview", async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select(
      "twoFactor activityLog email phone createdAt"
    );

    // Security score - real cheezon ke basis par calculate karte hain
    let score = 40; // base score: account bana hua hai, password set hai
    const tips = [];

    tips.push({ label: "Email verified", done: true }); // register karne pe email hamesha set hota hai
    score += 15;

    tips.push({ label: "Password set", done: true });
    score += 15;

    if (user.twoFactor.authenticatorEnabled || user.twoFactor.smsEnabled || user.twoFactor.emailEnabled) {
      tips.push({ label: "2FA enabled", done: true });
      score += 20;
    } else {
      tips.push({ label: "Enable 2FA", done: false });
    }

    if (user.phone) {
      tips.push({ label: "Phone verified", done: true });
      score += 10;
    } else {
      tips.push({ label: "Add phone number", done: false });
    }

    score = Math.min(score, 100);

    let scoreLabel = "Fair";
    if (score >= 85) scoreLabel = "Excellent";
    else if (score >= 65) scoreLabel = "Good";

    res.json({
      score,
      scoreLabel,
      tips,
      twoFactor: user.twoFactor,
      activityLog: user.activityLog.slice(0, 5),
    });
  } catch (err) {
    console.error("Security overview error:", err);
    res.status(500).json({ error: "Security details load nahi ho payi." });
  }
});

// ===========================================================
// CHANGE PASSWORD - real verification + hashing
// ===========================================================
router.put("/security/password", async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: "Current aur new password dono zaroori hain." });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: "Naya password kam se kam 8 characters ka hona chahiye." });
    }

    const user = await User.findById(req.session.userId);
    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: "Current password galat hai." });
    }

    const isSamePassword = await bcrypt.compare(newPassword, user.password);
    if (isSamePassword) {
      return res.status(400).json({ error: "Naya password purane se alag hona chahiye." });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    await logActivity(user._id, "password_changed", "Password successfully updated");

    res.json({ success: true });
  } catch (err) {
    console.error("Change password error:", err);
    res.status(500).json({ error: "Password change nahi ho paaya." });
  }
});

// ===========================================================
// 2FA TOGGLES - real settings, DB me save hote hain
// ===========================================================
router.put("/security/2fa", async (req, res) => {
  try {
    const { method, enabled } = req.body; // method: "authenticator" | "sms" | "email"

    if (!["authenticator", "sms", "email"].includes(method)) {
      return res.status(400).json({ error: "Invalid 2FA method." });
    }

    const fieldMap = {
      authenticator: "twoFactor.authenticatorEnabled",
      sms: "twoFactor.smsEnabled",
      email: "twoFactor.emailEnabled",
    };

    const update = {};
    update[fieldMap[method]] = !!enabled;

    const user = await User.findByIdAndUpdate(req.session.userId, update, { new: true }).select("twoFactor");

    const methodLabel = { authenticator: "Authenticator App", sms: "SMS Verification", email: "Email Verification" };
    await logActivity(
      req.session.userId,
      "2fa_toggled",
      `${methodLabel[method]} ${enabled ? "enabled" : "disabled"}`
    );

    res.json({ success: true, twoFactor: user.twoFactor });
  } catch (err) {
    console.error("2FA toggle error:", err);
    res.status(500).json({ error: "2FA setting update nahi ho payi." });
  }
});

// ===========================================================
// ACTIVE SESSIONS - real MongoDB-backed express-sessions se
// ===========================================================

// GET /api/security/sessions -> is user ke saare active sessions (jitne bhi devices/browsers pe login hai)
router.get("/security/sessions", async (req, res) => {
  try {
    const sessionsCollection = mongoose.connection.db.collection("sessions");
    const allSessions = await sessionsCollection.find({}).toArray();

    const mySessions = [];
    for (const doc of allSessions) {
      let sessionData;
      try {
        sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session;
      } catch (e) {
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

    // current session sabse upar, phir naye se purane
    mySessions.sort((a, b) => {
      if (a.isCurrent) return -1;
      if (b.isCurrent) return 1;
      return new Date(b.loginAt) - new Date(a.loginAt);
    });

    res.json({ sessions: mySessions });
  } catch (err) {
    console.error("Get sessions error:", err);
    res.status(500).json({ error: "Sessions load nahi ho paaye." });
  }
});

// POST /api/security/sessions/:id/revoke -> ek specific session ko logout kar do
router.post("/security/sessions/:id/revoke", async (req, res) => {
  try {
    const sessionsCollection = mongoose.connection.db.collection("sessions");
    const doc = await sessionsCollection.findOne({ _id: req.params.id });

    if (!doc) {
      return res.status(404).json({ error: "Session nahi mila." });
    }

    let sessionData;
    try {
      sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session;
    } catch (e) {
      return res.status(400).json({ error: "Invalid session data." });
    }

    if (String(sessionData.userId) !== String(req.session.userId)) {
      return res.status(403).json({ error: "Yeh session tumhara nahi hai." });
    }

    await sessionsCollection.deleteOne({ _id: req.params.id });
    await logActivity(req.session.userId, "session_revoked", `Session ended: ${sessionData.userAgent || "device"}`);

    res.json({ success: true });
  } catch (err) {
    console.error("Revoke session error:", err);
    res.status(500).json({ error: "Session revoke nahi ho paaya." });
  }
});

// POST /api/security/sessions/revoke-others -> current ke alawa sab sessions logout kar do
router.post("/security/sessions/revoke-others", async (req, res) => {
  try {
    const sessionsCollection = mongoose.connection.db.collection("sessions");
    const allSessions = await sessionsCollection.find({}).toArray();

    let revokedCount = 0;
    for (const doc of allSessions) {
      if (doc._id === req.sessionID) continue; // apna current session mat hatao

      let sessionData;
      try {
        sessionData = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session;
      } catch (e) {
        continue;
      }

      if (sessionData && String(sessionData.userId) === String(req.session.userId)) {
        await sessionsCollection.deleteOne({ _id: doc._id });
        revokedCount++;
      }
    }

    await logActivity(req.session.userId, "session_revoked", `Signed out of ${revokedCount} other session(s)`);

    res.json({ success: true, revokedCount });
  } catch (err) {
    console.error("Revoke other sessions error:", err);
    res.status(500).json({ error: "Sessions revoke nahi ho paaye." });
  }
});

module.exports = router;
