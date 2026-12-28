document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatDate } = window.ArcUtils;

  async function loadNotifications() {
    const el = document.getElementById("notif-list");
    const res = await fetch("/api/notifications");
    if (!res.ok) {
      el.innerHTML = `<div class="dash-empty">Could not load notifications.</div>`;
      return;
    }
    const { notifications, unreadCount } = await res.json();
    const badge = document.getElementById("nav-unread-count");
    if (badge) badge.textContent = unreadCount > 0 ? `(${unreadCount})` : "";

    if (!notifications.length) {
      el.innerHTML = `<div class="dash-empty">You're all caught up — no notifications yet!</div>`;
      return;
    }

    el.innerHTML = notifications
      .map(
        (n) => `
          <div class="dash-order-row" style="${n.isRead ? "opacity:0.72;" : "border-left:3px solid #EDD9A3; padding-left:12px;"}">
            <img src="image/notification-bell.png" width="22" height="22" alt="">
            <div class="dash-order-info">
              <div style="font-size:14px; font-weight:600; color:${n.isRead ? "var(--text)" : "var(--gold)"};">
                ${escapeHtml(n.title)}
                <span class="d-badge d-badge-shipped" style="margin-left:6px;">${escapeHtml(n.category || "info")}</span>
              </div>
              <div style="font-size:12px; color:var(--muted); margin-top:3px;">${escapeHtml(n.message)}</div>
              <div style="font-size:11px; color:rgba(255,255,255,0.45); margin-top:3px;">${formatDate(n.createdAt, true)}</div>
            </div>
            <div class="dash-order-actions">
              ${n.link ? `<a href="${escapeHtml(n.link)}" class="dash-btn-outline" style="padding:5px 10px; font-size:11px;">Open</a>` : ""}
              ${!n.isRead ? `<button class="dash-btn-gold notif-read-btn" data-id="${escapeHtml(n._id)}" style="padding:5px 10px; font-size:11px;">Mark Read</button>` : ""}
            </div>
          </div>
        `
      )
      .join("");

    el.querySelectorAll(".notif-read-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/notifications/${btn.dataset.id}/read`, { method: "POST" });
        await loadNotifications();
      });
    });
  }

  document.getElementById("mark-all-read-btn").addEventListener("click", async () => {
    await fetch("/api/notifications/read-all", { method: "POST" });
    await loadNotifications();
  });

  await loadNotifications();
});
