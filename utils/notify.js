const crypto = require("crypto");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const User = require("../models/User");

async function notifyUser(userId, { category = "system", title, message, link = "", meta = {} }) {
  try {
    await Notification.create({
      recipient: userId,
      audience: "user",
      category,
      title: String(title || "Notification").slice(0, 140),
      message: String(message || "").slice(0, 500),
      link,
      meta,
    });
  } catch (err) {
    console.error("notifyUser error:", err.message);
  }
}

async function notifyAdmins({ category = "account", title, message, link = "admin.html", meta = {} }) {
  try {
    await Notification.create({
      recipient: null,
      audience: "admin",
      category,
      title: String(title || "Admin Alert").slice(0, 140),
      message: String(message || "").slice(0, 500),
      link,
      meta,
    });
  } catch (err) {
    console.error("notifyAdmins error:", err.message);
  }
}

async function recordAuditEvent({ actorId = null, actor = null, action, details = "", ip = "" }) {
  try {
    let u = actor;
    if (!u && actorId) {
      u = await User.findById(actorId).select("firstName lastName email role");
    }
    const actorName = u ? `${u.firstName || ""} ${u.lastName || ""}`.trim() : "System";
    await AuditLog.create({
      actorId: actorId || u?._id || null,
      actorName: actorName || "User",
      actorEmail: u?.email || "",
      actorRole: u?.role || "customer",
      action: String(action || "event").slice(0, 80),
      details: String(details || "").slice(0, 400),
      ip: String(ip || "").slice(0, 80),
    });
  } catch (err) {
    console.error("recordAuditEvent error:", err.message);
  }
}

function hashOtp(code) {
  return crypto.createHash("sha256").update(String(code)).digest("hex");
}

function generateSixDigitOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function generateTotpKey() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = crypto.randomBytes(16);
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

module.exports = {
  notifyUser,
  notifyAdmins,
  recordAuditEvent,
  hashOtp,
  generateSixDigitOtp,
  generateTotpKey,
};
