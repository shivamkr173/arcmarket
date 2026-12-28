// ArcMarket Customer Dashboard — Clean Flipkart-style Order Tracking, Filters, Wishlist & Rewards
document.addEventListener("DOMContentLoaded", async function () {
  const CART_KEY = "arcmarket_cart";
  const esc = window.ArcUtils.escapeHtml;

  function formatPrice(num) {
    return "₹" + Number(num || 0).toLocaleString("en-IN");
  }
  function formatDate(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  }
  function statusBadgeClass(status) {
    return "d-badge-" + String(status || "processing").toLowerCase().replace(/\s+/g, "-");
  }
  function updateBagBadge() {
    try {
      const cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      const qty = cart.reduce((s, i) => s + Number(i.qty || 1), 0);
      const el = document.getElementById("dash-cart-count");
      if (el) el.textContent = qty;
    } catch {}
  }
  function paymentSummaryText(order) {
    const method = order.paymentMethod || "COD";
    const status = order.paymentStatus || "Pending";
    if (method === "CARD" && order.paymentMeta?.cardLast4) {
      return `${order.paymentMeta.cardBrand || "Card"} •••• ${order.paymentMeta.cardLast4} · ${status}`;
    }
    if (method === "UPI" && order.paymentMeta?.bankName) {
      return `${order.paymentMeta.bankName} · ${status}`;
    }
    if (method === "UPI" && order.paymentMeta?.upiId) {
      return `UPI (${order.paymentMeta.upiId}) · ${status}`;
    }
    return `${method} · ${status}`;
  }

  updateBagBadge();

  let user, orders = [], wishlist = [], addresses = [];
  let activeFilter = "all";

  try {
    const [meRes, ordersRes, wishlistRes, addressesRes] = await Promise.all([
      fetch("/api/me"),
      fetch("/api/orders"),
      fetch("/api/wishlist"),
      fetch("/api/addresses"),
    ]);

    if (!meRes.ok) {
      window.location.href = "log.html";
      return;
    }

    user = (await meRes.json()).user;
    orders = (await ordersRes.json()).orders || [];
    wishlist = (await wishlistRes.json()).wishlist || [];
    addresses = (await addressesRes.json()).addresses || [];
  } catch (err) {
    console.error("Dashboard load error:", err);
    return;
  }

  // KPI STATS
  const activeOrdersCount = orders.filter((o) => !["Delivered", "Cancelled"].includes(o.status)).length;
  const totalSpent = orders
    .filter((o) => o.status !== "Cancelled")
    .reduce((sum, o) => sum + Number(o.total || 0), 0);

  document.getElementById("stat-orders").textContent = orders.length;
  document.getElementById("stat-orders-sub").textContent =
    orders.length > 0 ? `${activeOrdersCount} active · Last ${formatDate(orders[0].createdAt)}` : "No orders yet";

  document.getElementById("stat-spent").textContent = formatPrice(totalSpent);
  document.getElementById("stat-spent-sub").textContent =
    orders.length > 0 ? "Excluding cancelled orders" : "Start shopping";

  document.getElementById("stat-wishlist").textContent = wishlist.length;
  document.getElementById("stat-wishlist-sub").textContent =
    wishlist.length > 0 ? `${wishlist.length} item(s) saved` : "No items saved";

  const pts = Number(user.arcPoints || 0);
  document.getElementById("stat-points").textContent = pts.toLocaleString("en-IN");
  document.getElementById("points-total").textContent = pts.toLocaleString("en-IN");

  // FLIPKART-STYLE 5-STEP ORDER TRACKING
  function renderTracker() {
    if (!orders.length) return;
    const latest = orders.find((o) => o.status !== "Cancelled") || orders[0];
    const ordNum = latest.orderNumber || `ARC-${latest._id.slice(-6).toUpperCase()}`;
    document.getElementById("track-title").textContent = `Order Tracking — ${ordNum}`;
    document.getElementById("track-sub").innerHTML =
      `${esc(latest.items?.[0]?.name || "Order")}${(latest.items?.length || 1) > 1 ? ` +${latest.items.length - 1} more` : ""} · ` +
      `<strong style="color:var(--gold);">${esc(paymentSummaryText(latest))}</strong>` +
      (latest.trackingId ? ` · Tracking ID: <strong>${esc(latest.trackingId)}</strong>` : "");

    document.getElementById("track-actions").innerHTML =
      `<a href="order.html?id=${esc(latest._id)}" class="dash-btn-outline">View Invoice →</a>`;

    const stages = ["Processing", "Confirmed", "Shipped", "Out for Delivery", "Delivered"];
    const idx = stages.indexOf(latest.status);
    const orderedDate = formatDate(latest.createdAt);

    const fillEl = document.getElementById("fk-tracker-fill");
    const steps = document.querySelectorAll("#fk-tracker .fk-tracker-step");
    if (latest.status === "Cancelled") {
      fillEl.style.width = "0%";
      steps.forEach((s) => s.classList.remove("done"));
      document.getElementById("track-date-ordered").textContent = orderedDate;
      document.getElementById("track-date-confirmed").textContent = "Cancelled";
      return;
    }

    fillEl.style.width = idx >= 0 ? `${(idx / 4) * 100}%` : "0%";
    steps.forEach((s, i) => {
      s.classList.toggle("done", i <= idx);
      if (i <= idx) s.querySelector(".fk-tracker-dot").textContent = "✓";
    });
    document.getElementById("track-date-ordered").textContent = orderedDate;
    document.getElementById("track-date-confirmed").textContent = idx >= 1 ? orderedDate : "Pending";
    document.getElementById("track-date-shipped").textContent = idx >= 2 ? orderedDate : "Pending";
    document.getElementById("track-date-outfordelivery").textContent = idx >= 3 ? orderedDate : "Pending";
    document.getElementById("track-date-delivered").textContent = idx >= 4 ? orderedDate : "Est. 48 hrs";
  }
  renderTracker();

  // MY ORDERS LIST WITH FILTERS, BUY AGAIN & CANCEL
  function renderOrders() {
    const el = document.getElementById("recent-orders-list");
    const filtered = orders.filter((o) => {
      if (activeFilter === "all") return true;
      if (activeFilter === "active") return !["Delivered", "Cancelled"].includes(o.status);
      return o.status === activeFilter;
    });

    if (!filtered.length) {
      el.innerHTML = `<div class="dash-empty">No ${activeFilter === "all" ? "" : activeFilter + " "}orders found.</div>`;
      return;
    }

    el.innerHTML = filtered
      .map((order) => {
        const first = order.items?.[0] || { name: "Order item", image: "image/shopping-bag (2).png" };
        const extra = (order.items?.length || 1) - 1;
        const ordNum = order.orderNumber || `ARC-${order._id.slice(-6).toUpperCase()}`;
        const canCancel = ["Processing", "Confirmed"].includes(order.status);

        return `
          <div class="dash-order-row">
            <img src="${esc(first.image || "image/shopping-bag (2).png")}" alt="" class="dash-order-thumb">
            <div class="dash-order-info">
              <div style="font-weight:600; font-size:14px;">
                <a href="order.html?id=${esc(order._id)}" style="color:var(--text);">${esc(first.name)}${extra > 0 ? ` +${extra} more` : ""}</a>
              </div>
              <div style="font-size:11px; color:var(--muted); margin:3px 0;">
                <a href="order.html?id=${esc(order._id)}" style="color:var(--gold); text-decoration:underline;">${esc(ordNum)}</a>
                · ${formatDate(order.createdAt)} · ${esc(paymentSummaryText(order))}
              </div>
              <div style="display:flex; gap:8px; align-items:center; margin-top:4px;">
                <strong style="font-size:14px;">${formatPrice(order.total)}</strong>
                <span class="d-badge ${statusBadgeClass(order.status)}">${esc(order.status)}</span>
              </div>
            </div>
            <div class="dash-order-actions">
              <a href="order.html?id=${esc(order._id)}" class="dash-btn-outline" style="padding:6px 10px; font-size:11px;">Track / Invoice</a>
              <button class="dash-btn-outline dash-buy-again" data-id="${esc(order._id)}" style="padding:6px 10px; font-size:11px;">Buy Again</button>
              ${canCancel ? `<button class="dash-btn-outline dash-cancel-order" data-id="${esc(order._id)}" style="padding:6px 10px; font-size:11px; border-color:rgba(226,91,90,0.5); color:#ff8e8d;">Cancel</button>` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    el.querySelectorAll(".dash-buy-again").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = orders.find((o) => o._id === btn.dataset.id);
        if (!order) return;
        const cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
        for (const item of order.items || []) {
          const ex = cart.find((c) => c.name === item.name && (c.size || "Standard") === (item.size || "Standard"));
          if (ex) ex.qty = Math.min(ex.qty + item.qty, 50);
          else cart.push({ productId: item.productId, name: item.name, price: item.price, size: item.size || "Standard", qty: item.qty, image: item.image });
        }
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        window.location.href = "checkout.html";
      });
    });

    el.querySelectorAll(".dash-cancel-order").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Cancel this order? Stock & redeemed points will be restored.")) return;
        const cRes = await fetch(`/api/orders/${btn.dataset.id}/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Cancelled by customer from dashboard" }),
        });
        if (cRes.ok) window.location.reload();
        else {
          const d = await cRes.json();
          alert(d.error || "Could not cancel order.");
        }
      });
    });
  }
  renderOrders();

  document.querySelectorAll("#order-filter-tabs .order-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#order-filter-tabs .order-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      activeFilter = tab.dataset.filter;
      renderOrders();
    });
  });

  // WISHLIST
  function renderWishlist() {
    const el = document.getElementById("wishlist-list");
    if (!wishlist.length) {
      el.innerHTML = `<div class="dash-empty">Wishlist is empty — tap ♡ on any product!</div>`;
      return;
    }
    el.innerHTML = wishlist
      .map(
        (item) => `
          <div class="dash-order-row">
            <img src="image/heart (2).png" width="30" height="30" alt="" style="opacity:0.85;">
            <div class="dash-order-info">
              <div style="font-size:13px; font-weight:600;">${esc(item.name)}</div>
              <div style="font-size:13px; color:var(--gold); font-weight:700;">${formatPrice(item.price)}</div>
            </div>
            <div class="dash-order-actions">
              <button class="dash-btn-gold wish-add-bag" data-name="${esc(item.name)}" data-price="${Number(item.price)}" style="padding:6px 10px; font-size:11px;">+ Bag</button>
              <button class="dash-btn-outline wish-rm" data-id="${esc(item._id)}" style="padding:6px 10px; font-size:11px; border-color:rgba(226,91,90,0.45); color:#ff8e8d;">✕</button>
            </div>
          </div>
        `
      )
      .join("");

    el.querySelectorAll(".wish-add-bag").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
        const ex = cart.find((c) => c.name === btn.dataset.name);
        if (ex) ex.qty += 1;
        else cart.push({ name: btn.dataset.name, price: Number(btn.dataset.price), size: "Standard", qty: 1 });
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        updateBagBadge();
        btn.textContent = "Added ✓";
        setTimeout(() => (btn.textContent = "+ Bag"), 1400);
      });
    });

    el.querySelectorAll(".wish-rm").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await fetch(`/api/wishlist/${btn.dataset.id}`, { method: "DELETE" });
        if (res.ok) {
          wishlist = (await res.json()).wishlist || [];
          document.getElementById("stat-wishlist").textContent = wishlist.length;
          renderWishlist();
        }
      });
    });
  }
  renderWishlist();

  // ARC POINTS TIER & PROGRESS
  let tier = "Bronze";
  let pct = Math.min(100, Math.round((pts / 500) * 100));
  let nextMsg = `${Math.max(0, 500 - pts)} pts to reach Silver tier`;
  if (pts >= 2000) {
    tier = "Gold";
    pct = 100;
    nextMsg = "You're at the top Gold tier!";
  } else if (pts >= 500) {
    tier = "Silver";
    pct = Math.min(100, Math.round(((pts - 500) / 1500) * 100));
    nextMsg = `${2000 - pts} pts to reach Gold tier`;
  }
  document.getElementById("points-tier").textContent = `${tier} tier`;
  document.getElementById("points-to-next").textContent = nextMsg;
  document.getElementById("points-bar-fill").style.width = `${pct}%`;

  const ptsHistEl = document.getElementById("points-history-list");
  const ptsOrders = orders.filter((o) => o.pointsEarned > 0 || o.pointsUsed > 0).slice(0, 5);
  if (!ptsOrders.length) {
    ptsHistEl.innerHTML = `<div class="dash-empty">No points activity yet</div>`;
  } else {
    ptsHistEl.innerHTML = ptsOrders
      .map(
        (o) => `
          <div class="pts-history-row">
            <span>${esc(o.orderNumber || "#" + o._id.slice(-6).toUpperCase())} · ${formatDate(o.createdAt)}</span>
            <span style="color:var(--success); font-weight:600;">
              ${o.pointsEarned ? `+${o.pointsEarned}` : ""}${o.pointsUsed ? ` / -${o.pointsUsed}` : ""} pts
            </span>
          </div>
        `
      )
      .join("");
  }

  // SAVED ADDRESSES
  function renderAddresses() {
    const el = document.getElementById("addresses-list");
    if (!addresses.length) {
      el.innerHTML = `<div class="dash-empty" style="grid-column:1/-1;">No saved addresses yet. Click "+ Add New".</div>`;
      return;
    }
    el.innerHTML = addresses
      .map(
        (a) => `
          <div class="addr-box">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <strong>${esc(a.fullName)} (${esc(a.label || "Home")})</strong>
              <span class="d-badge ${a.isDefault ? "d-badge-delivered" : "d-badge-processing"}">${a.isDefault ? "Default" : "Saved"}</span>
            </div>
            <div style="color:var(--muted);">
              ${esc(a.line1)}<br>
              ${esc(a.city)}, ${esc(a.state)} — ${esc(a.pincode)}<br>
              Phone: ${esc(a.phone)}
            </div>
            <div class="addr-box-actions">
              <a href="#" class="addr-edit-btn" data-id="${esc(a._id)}" style="color:var(--gold);">Edit</a>
              <a href="#" class="addr-remove-btn" data-id="${esc(a._id)}" style="color:#ff8e8d;">Remove</a>
              ${!a.isDefault ? `<a href="#" class="addr-default-btn" data-id="${esc(a._id)}" style="color:var(--success);">Set Default</a>` : ""}
            </div>
          </div>
        `
      )
      .join("");

    el.querySelectorAll(".addr-edit-btn").forEach((b) => {
      b.addEventListener("click", (e) => {
        e.preventDefault();
        const a = addresses.find((x) => x._id === b.dataset.id);
        if (a) openAddressModal(a);
      });
    });
    el.querySelectorAll(".addr-remove-btn").forEach((b) => {
      b.addEventListener("click", async (e) => {
        e.preventDefault();
        if (!confirm("Delete this address?")) return;
        const r = await fetch(`/api/addresses/${b.dataset.id}`, { method: "DELETE" });
        if (r.ok) { addresses = (await r.json()).addresses; renderAddresses(); }
      });
    });
    el.querySelectorAll(".addr-default-btn").forEach((b) => {
      b.addEventListener("click", async (e) => {
        e.preventDefault();
        const r = await fetch(`/api/addresses/${b.dataset.id}/default`, { method: "PUT" });
        if (r.ok) { addresses = (await r.json()).addresses; renderAddresses(); }
      });
    });
  }
  renderAddresses();

  // ADDRESS MODAL
  const overlay = document.getElementById("address-modal-overlay");
  const errEl = document.getElementById("address-modal-error");
  function openAddressModal(addr) {
    errEl.style.display = "none";
    document.getElementById("address-modal-title").textContent = addr ? "Edit Address" : "Add New Address";
    document.getElementById("address-id-field").value = addr?._id || "";
    document.getElementById("address-label-field").value = addr?.label || "";
    document.getElementById("address-fullname-field").value = addr?.fullName || "";
    document.getElementById("address-phone-field").value = addr?.phone || "";
    document.getElementById("address-line1-field").value = addr?.line1 || "";
    document.getElementById("address-city-field").value = addr?.city || "";
    document.getElementById("address-state-field").value = addr?.state || "";
    document.getElementById("address-pincode-field").value = addr?.pincode || "";
    overlay.style.display = "flex";
  }
  document.getElementById("add-address-btn").addEventListener("click", (e) => { e.preventDefault(); openAddressModal(null); });
  document.getElementById("address-modal-cancel").addEventListener("click", () => (overlay.style.display = "none"));
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.style.display = "none"; });
  document.getElementById("address-modal-save").addEventListener("click", async () => {
    errEl.style.display = "none";
    const id = document.getElementById("address-id-field").value;
    const payload = {
      label: document.getElementById("address-label-field").value.trim() || "Home",
      fullName: document.getElementById("address-fullname-field").value.trim(),
      phone: document.getElementById("address-phone-field").value.trim(),
      line1: document.getElementById("address-line1-field").value.trim(),
      city: document.getElementById("address-city-field").value.trim(),
      state: document.getElementById("address-state-field").value.trim(),
      pincode: document.getElementById("address-pincode-field").value.trim(),
    };
    if (!payload.fullName || !payload.phone || !payload.line1 || !payload.city || !payload.state || !payload.pincode) {
      errEl.textContent = "Please fill in all address fields.";
      errEl.style.display = "block";
      return;
    }
    const r = await fetch(id ? `/api/addresses/${id}` : "/api/addresses", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (!r.ok) {
      errEl.textContent = d.error || "Could not save address.";
      errEl.style.display = "block";
      return;
    }
    addresses = d.addresses;
    renderAddresses();
    overlay.style.display = "none";
  });
});
