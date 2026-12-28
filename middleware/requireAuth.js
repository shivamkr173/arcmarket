const User = require("../models/User");

function homePageForRole(role) {
  if (role === "admin") return "/admin.html";
  if (role === "employee") return "/employee.html";
  return "/dashboard.html";
}

async function loadSessionUser(req) {
  if (!req.session || !req.session.userId) return null;
  const user = await User.findById(req.session.userId).select("role isActive email firstName lastName");
  if (!user || user.isActive === false) return null;
  req.currentUser = user;
  req.session.role = user.role;
  return user;
}

// Protect HTML pages that require any logged-in active user
async function requireAuthPage(req, res, next) {
  try {
    const user = await loadSessionUser(req);
    if (user) return next();
    return res.redirect("/log.html?redirect=" + encodeURIComponent(req.originalUrl));
  } catch (err) {
    console.error("Auth page middleware error:", err);
    return res.redirect("/log.html");
  }
}

// Protect API routes that require any logged-in active user
async function requireAuthApi(req, res, next) {
  try {
    const user = await loadSessionUser(req);
    if (user) return next();
    return res.status(401).json({ loggedIn: false, error: "Please log in first." });
  } catch (err) {
    console.error("Auth API middleware error:", err);
    return res.status(500).json({ error: "Authentication check failed." });
  }
}

// Protect HTML pages for specific roles (redirects unauthorized users to their own panel)
function requireRolePage(...allowedRoles) {
  return async (req, res, next) => {
    try {
      const user = await loadSessionUser(req);
      if (!user) {
        return res.redirect("/log.html?redirect=" + encodeURIComponent(req.originalUrl));
      }
      if (!allowedRoles.includes(user.role)) {
        return res.redirect(homePageForRole(user.role));
      }
      return next();
    } catch (err) {
      console.error("Role page middleware error:", err);
      return res.redirect("/log.html");
    }
  };
}

// Protect API routes for specific roles (returns 403 Forbidden if role doesn't match)
function requireRoleApi(...allowedRoles) {
  return async (req, res, next) => {
    try {
      const user = await loadSessionUser(req);
      if (!user) {
        return res.status(401).json({ loggedIn: false, error: "Please log in first." });
      }
      if (!allowedRoles.includes(user.role)) {
        return res.status(403).json({ error: "Access denied for your account role." });
      }
      return next();
    } catch (err) {
      console.error("Role API middleware error:", err);
      return res.status(500).json({ error: "Authorization check failed." });
    }
  };
}

module.exports = {
  requireAuthPage,
  requireAuthApi,
  requireRolePage,
  requireRoleApi,
  homePageForRole,
};
