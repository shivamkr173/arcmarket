// Lightweight zero-dependency in-memory rate limiter for auth & security endpoints.
// Note: Suitable for single-instance deployments (like Render Free).
function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 20, message = "Too many attempts. Please try again later." } = {}) {
  const hits = new Map();

  // Periodically prune stale entries so memory stays bounded
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (now >= entry.resetAt) hits.delete(key);
    }
  }, Math.min(windowMs, 5 * 60 * 1000));
  if (cleanup.unref) cleanup.unref();

  return (req, res, next) => {
    const key = `${req.ip}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

module.exports = { createRateLimiter };
