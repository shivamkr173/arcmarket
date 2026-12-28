const mongoose = require("mongoose");
const User = require("../models/User");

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

const { recordAuditEvent } = require("./notify");

async function logActivity(userId, type, meta, ip = "") {
  await User.findByIdAndUpdate(userId, {
    $push: {
      activityLog: {
        $each: [{ type, meta: String(meta || "").slice(0, 200), at: new Date() }],
        $position: 0,
        $slice: 20,
      },
    },
  });
  await recordAuditEvent({ actorId: userId, action: type, details: meta, ip });
}

// Regenerates session ID on login/register/OAuth to prevent session fixation attacks
function establishSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = user._id;
      req.session.role = user.role;
      req.session.userAgent = friendlyDeviceName(req.headers["user-agent"]);
      req.session.ip = req.ip;
      req.session.loginAt = new Date();
      req.session.save((saveErr) => {
        if (saveErr) return reject(saveErr);
        resolve();
      });
    });
  });
}

// Deletes all MongoDB sessions belonging to a given userId (optionally keeping one sessionID)
async function revokeUserSessions(userId, exceptSessionId = null) {
  const sessionsCollection = mongoose.connection.db.collection("sessions");
  const idPattern = new RegExp(`"userId":"${String(userId).replace(/[^a-f0-9]/gi, "")}"`);
  const docs = await sessionsCollection.find({ session: { $regex: idPattern } }).toArray();
  let revokedCount = 0;
  for (const doc of docs) {
    if (exceptSessionId && doc._id === exceptSessionId) continue;
    let parsed;
    try {
      parsed = typeof doc.session === "string" ? JSON.parse(doc.session) : doc.session;
    } catch {
      continue;
    }
    if (parsed && String(parsed.userId) === String(userId)) {
      await sessionsCollection.deleteOne({ _id: doc._id });
      revokedCount++;
    }
  }
  return revokedCount;
}

function getBaseUrl(req) {
  if (process.env.BASE_URL) {
    return process.env.BASE_URL.replace(/\/+$/, "");
  }
  return `${req.protocol}://${req.get("host")}`;
}

module.exports = {
  friendlyDeviceName,
  logActivity,
  establishSession,
  revokeUserSessions,
  getBaseUrl,
};
