const crypto = require("crypto");
const express = require("express");
const User = require("../models/User");
const { homePageForRole } = require("../middleware/requireAuth");
const { establishSession, logActivity, getBaseUrl } = require("../utils/activity");

const router = express.Router();

function isGoogleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function isGithubConfigured() {
  return Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
}

function splitName(fullName, fallback = "User") {
  const parts = String(fullName || fallback).trim().split(/\s+/);
  return {
    firstName: parts[0] || fallback,
    lastName: parts.slice(1).join(" ") || "",
  };
}

// Public status endpoint so frontend can show accurate OAuth readiness
router.get("/api/oauth/status", (req, res) => {
  res.json({
    google: isGoogleConfigured(),
    github: isGithubConfigured(),
  });
});

// ===========================================================
// GOOGLE OAUTH 2.0
// Callback URL: <BASE_URL>/auth/google/callback
// ===========================================================
router.get("/auth/google", (req, res) => {
  if (!isGoogleConfigured()) {
    return res.redirect("/log.html?oauthError=google_not_configured");
  }

  const state = crypto.randomBytes(24).toString("hex");
  req.session.oauthState = state;
  req.session.oauthProvider = "google";

  const redirectUri = `${getBaseUrl(req)}/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });

  req.session.save(() => {
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });
});

router.get("/auth/google/callback", async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error || !code || !state) {
      return res.redirect("/log.html?oauthError=google_cancelled");
    }
    if (req.session.oauthProvider !== "google" || state !== req.session.oauthState) {
      return res.redirect("/log.html?oauthError=invalid_state");
    }
    delete req.session.oauthState;
    delete req.session.oauthProvider;

    const redirectUri = `${getBaseUrl(req)}/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(code),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error("Google token error:", tokenData);
      return res.redirect("/log.html?oauthError=google_failed");
    }

    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = await profileRes.json();
    if (!profileRes.ok || !profile.email) {
      return res.redirect("/log.html?oauthError=google_email_missing");
    }

    const email = String(profile.email).toLowerCase().trim();
    const googleId = String(profile.sub || "");
    let user = await User.findOne({ $or: [{ "oauth.googleId": googleId }, { email }] });

    if (user) {
      if (user.isActive === false) {
        return res.redirect("/log.html?oauthError=account_suspended");
      }
      if (!user.oauth) user.oauth = {};
      if (!user.oauth.googleId && googleId) {
        user.oauth.googleId = googleId;
      }
      if (profile.email_verified) user.emailVerified = true;
      await user.save();
    } else {
      const { firstName, lastName } = splitName(profile.name || profile.given_name, "User");
      user = await User.create({
        firstName: profile.given_name || firstName,
        lastName: profile.family_name || lastName,
        email,
        role: "customer",
        isActive: true,
        authProvider: "google",
        oauth: { googleId, githubId: null },
        emailVerified: Boolean(profile.email_verified),
      });
    }

    await establishSession(req, user);
    await logActivity(user._id, "login", `Google OAuth · ${req.session.userAgent} · ${req.ip}`);
    return res.redirect(homePageForRole(user.role));
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return res.redirect("/log.html?oauthError=google_failed");
  }
});

// ===========================================================
// GITHUB OAUTH
// Callback URL: <BASE_URL>/auth/github/callback
// ===========================================================
router.get("/auth/github", (req, res) => {
  if (!isGithubConfigured()) {
    return res.redirect("/log.html?oauthError=github_not_configured");
  }

  const state = crypto.randomBytes(24).toString("hex");
  req.session.oauthState = state;
  req.session.oauthProvider = "github";

  const redirectUri = `${getBaseUrl(req)}/auth/github/callback`;
  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: "read:user user:email",
    state,
  });

  req.session.save(() => {
    res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
  });
});

router.get("/auth/github/callback", async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error || !code || !state) {
      return res.redirect("/log.html?oauthError=github_cancelled");
    }
    if (req.session.oauthProvider !== "github" || state !== req.session.oauthState) {
      return res.redirect("/log.html?oauthError=invalid_state");
    }
    delete req.session.oauthState;
    delete req.session.oauthProvider;

    const redirectUri = `${getBaseUrl(req)}/auth/github/callback`;
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code: String(code),
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error("GitHub token error:", tokenData);
      return res.redirect("/log.html?oauthError=github_failed");
    }

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "ArcMarket-App",
    };

    const [profileRes, emailsRes] = await Promise.all([
      fetch("https://api.github.com/user", { headers }),
      fetch("https://api.github.com/user/emails", { headers }),
    ]);

    const profile = await profileRes.json();
    const emails = emailsRes.ok ? await emailsRes.json() : [];

    let email = profile.email;
    let emailVerified = false;
    if (Array.isArray(emails) && emails.length > 0) {
      const primaryVerified = emails.find((e) => e.primary && e.verified);
      const anyVerified = emails.find((e) => e.verified);
      const chosen = primaryVerified || anyVerified || emails[0];
      if (chosen && chosen.email) {
        email = chosen.email;
        emailVerified = Boolean(chosen.verified);
      }
    }

    if (!email) {
      return res.redirect("/log.html?oauthError=github_email_missing");
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const githubId = String(profile.id || "");
    let user = await User.findOne({ $or: [{ "oauth.githubId": githubId }, { email: cleanEmail }] });

    if (user) {
      if (user.isActive === false) {
        return res.redirect("/log.html?oauthError=account_suspended");
      }
      if (!user.oauth) user.oauth = {};
      if (!user.oauth.githubId && githubId) {
        user.oauth.githubId = githubId;
      }
      if (emailVerified) user.emailVerified = true;
      await user.save();
    } else {
      const { firstName, lastName } = splitName(profile.name || profile.login, "User");
      user = await User.create({
        firstName,
        lastName,
        email: cleanEmail,
        role: "customer",
        isActive: true,
        authProvider: "github",
        oauth: { googleId: null, githubId },
        emailVerified,
      });
    }

    await establishSession(req, user);
    await logActivity(user._id, "login", `GitHub OAuth · ${req.session.userAgent} · ${req.ip}`);
    return res.redirect(homePageForRole(user.role));
  } catch (err) {
    console.error("GitHub OAuth callback error:", err);
    return res.redirect("/log.html?oauthError=github_failed");
  }
});

module.exports = router;
