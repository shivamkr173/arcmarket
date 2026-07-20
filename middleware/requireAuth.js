// Yeh middleware un HTML PAGES ko protect karta hai jo sirf logged-in user ko dikhni chahiye
// (jaise dashboard.html, profile.html, security.html).
// Agar session me userId nahi hai, seedha login page pe redirect kar dega.
function requireAuthPage(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  // ?redirect= param bhej rahe hain taaki login ke baad wapas usi page pe bhej sakein
  return res.redirect("/log.html?redirect=" + encodeURIComponent(req.originalUrl));
}

// Yeh middleware API ROUTES ko protect karta hai (jaise /api/me, /api/cart-check).
// Agar login nahi hai, JSON error bhejta hai (redirect nahi karta, kyunki yeh fetch() calls hain).
function requireAuthApi(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  return res.status(401).json({ loggedIn: false, error: "Please log in first." });
}

module.exports = { requireAuthPage, requireAuthApi };
