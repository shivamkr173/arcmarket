// Shared frontend helpers for ArcMarket (XSS escaping & safe redirects)
window.ArcUtils = {
  escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  safeRedirect(raw, fallback = "index.html") {
    if (!raw || typeof raw !== "string") return fallback;
    const trimmed = raw.trim();
    // Allow only simple relative HTML paths within this app (no protocol, no //, no backslash, no javascript:)
    if (
      trimmed.includes("://") ||
      trimmed.startsWith("//") ||
      trimmed.includes("\\") ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ) {
      return fallback;
    }
    const clean = trimmed.replace(/^\/+/, "");
    const allowed = [
      "index.html",
      "new.html",
      "dashboard.html",
      "profile.html",
      "security.html",
      "employee.html",
      "admin.html",
    ];
    const base = clean.split("?")[0].split("#")[0];
    return allowed.includes(base) ? clean : fallback;
  },

  defaultPageForRole(role) {
    if (role === "admin") return "admin.html";
    if (role === "employee") return "employee.html";
    return "dashboard.html";
  },

  formatPrice(num) {
    return "₹" + Number(num || 0).toLocaleString("en-IN");
  },

  formatDate(dateStr, withTime = false) {
    if (!dateStr) return "—";
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return "—";
    if (withTime) {
      return d.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    }
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  },
};
