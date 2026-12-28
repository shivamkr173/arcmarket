// ArcMarket Customer Dashboard — connected to live backend APIs with XSS escaping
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

  let user, orders, wishlist, addresses;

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

  // STATS CARDS
  const totalSpent = orders
    .filter((o) => o.status !== "Cancelled")
    .reduce((sum, o) => sum + Number(o.total || 0), 0);

  document.getElementById("stat-orders").textContent = orders.length;
  document.getElementById("stat-orders-sub").textContent =
    orders.length > 0 ? `Last order ${formatDate(orders[0].createdAt)}` : "No orders yet";

  document.getElementById("stat-spent").textContent = formatPrice(totalSpent);
  document.getElementById("stat-spent-sub").textContent =
    orders.length > 0 ? "Across active orders" : "Start shopping to see stats";

  document.getElementById("stat-wishlist").textContent = wishlist.length;
  document.getElementById("stat-wishlist-sub").textContent =
    wishlist.length > 0 ? `${wishlist.length} item(s) saved` : "No items saved yet";

  const pts = Number(user.arcPoints || 0);
  document.getElementById("stat-points").textContent = pts.toLocaleString("en-IN");
  const pointsTotalEl = document.getElementById("points-total");
  if (pointsTotalEl) pointsTotalEl.textContent = pts.toLocaleString("en-IN");

  // RECENT ORDERS LIST
  const ordersListEl = document.getElementById("recent-orders-list");
  if (orders.length === 0) {
    ordersListEl.innerHTML = `
      <div class="iner" style="border-bottom: none;">
        <span class="des" style="color: aliceblue; margin-left: 35px; position: relative; top: 30px;">
          No orders yet — start shopping!
        </span>
      </div>
    `;
  } else {
    ordersListEl.innerHTML = orders
      .slice(0, 4)
      .map((order, idx) => {
        const isLast = idx === Math.min(orders.length, 4) - 1;
        const firstItemName = order.items?.[0]?.name || "Order item";
        const extraCount = (order.items?.length || 1) - 1;
        const label = extraCount > 0 ? `${esc(firstItemName)} +${extraCount} more` : esc(firstItemName);
        const statusColor =
          order.status === "Delivered"
            ? "color: #4CAF50;"
            : order.status === "Cancelled"
            ? "color: #E24B4A;"
            : order.status === "Shipped" || order.status === "Out for Delivery"
            ? "color: gold;"
            : "color: orange;";

        const ordNum = order.orderNumber || `#${order._id.slice(-6).toUpperCase()}`;
        const canCancel = ["Processing", "Confirmed"].includes(order.status);

        return `
          <div class="iner" ${isLast ? 'style="border-bottom: none;"' : ""}>
            <span class="i"><img src="image/shopping-bag (2).png" width="30" alt=""></span>
            <a href="order.html?id=${esc(order._id)}" style="text-decoration:none;"><span class="des">${label}</span></a><br>
            <span class="dis">
              <a href="order.html?id=${esc(order._id)}" style="color:#EDD9A3; text-decoration:underline;">${esc(ordNum)}</a>
              · ${formatDate(order.createdAt)}
              ${canCancel ? ` · <a href="#" class="dash-cancel-order" data-id="${esc(order._id)}" style="color:#ff8e8d;">Cancel</a>` : ""}
            </span><br>
            <span class="pri">${formatPrice(order.total)}</span><br>
            <span class="del" style="${statusColor}">${esc(order.status)}</span>
          </div>
        `;
      })
      .join("");

    ordersListEl.querySelectorAll(".dash-cancel-order").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        if (!confirm("Cancel this order? Stock & redeemed points will be restored.")) return;
        const cRes = await fetch(`/api/orders/${btn.dataset.id}/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Cancelled from customer dashboard" }),
        });
        if (cRes.ok) window.location.reload();
        else {
          const data = await cRes.json();
          alert(data.error || "Could not cancel order.");
        }
      });
    });
  }

  // WISHLIST LIST
  const wishlistListEl = document.getElementById("wishlist-list");
  if (wishlist.length === 0) {
    wishlistListEl.innerHTML = `
      <div class="iner" style="border-bottom: none;">
        <span class="des" style="color: aliceblue; margin-left: 35px; position: relative; top: 30px;">
          Wishlist is empty — tap the heart icon on any product!
        </span>
      </div>
    `;
  } else {
    wishlistListEl.innerHTML = wishlist
      .slice(0, 3)
      .map(
        (item) => `
          <div class="iner" style="height: 120px;">
            <span class="i" style="top: 50px;"><img src="image/heart (2).png" width="30" alt=""></span>
            <span class="des" style="top: 40px;">${esc(item.name)}</span><br>
            <span class="pri1">${formatPrice(item.price)}</span><br>
            <button class="add-bag" data-name="${esc(item.name)}" data-price="${Number(item.price)}">+ Add to bag</button>
          </div>
        `
      )
      .join("");

    wishlistListEl.querySelectorAll(".add-bag").forEach((btn) => {
      btn.addEventListener("click", function () {
        const name = this.dataset.name;
        const price = Number(this.dataset.price);
        const cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
        const existing = cart.find((c) => c.name === name);
        if (existing) existing.qty += 1;
        else cart.push({ name, price, qty: 1 });
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        this.textContent = "Added ✓";
        setTimeout(() => {
          this.textContent = "+ Add to bag";
        }, 1500);
      });
    });
  }

  // ORDER TRACKING (supports all 5 fulfillment stages + Cancelled)
  if (orders.length > 0) {
    const latest = orders[0];
    document.getElementById("track-title").textContent =
      "Order Tracking — #" + latest._id.slice(-6).toUpperCase();
    document.getElementById("track-sub").textContent =
      (latest.items?.[0]?.name || "Order") +
      ((latest.items?.length || 1) > 1 ? ` +${latest.items.length - 1} more` : "") +
      ` (${latest.status})`;

    const stageOrder = ["Processing", "Confirmed", "Shipped", "Out for Delivery", "Delivered"];
    const stageIdx = stageOrder.indexOf(latest.status);
    const orderedDate = formatDate(latest.createdAt);
    document.getElementById("track-date-ordered").textContent = orderedDate;
    document.getElementById("track-date-confirmed").textContent =
      latest.status === "Cancelled" ? "Cancelled" : stageIdx >= 1 ? orderedDate : "Pending";
    document.getElementById("track-date-shipped").textContent = stageIdx >= 2 ? orderedDate : "Pending";
    document.getElementById("track-date-outfordelivery").textContent = stageIdx >= 3 ? orderedDate : "Pending";
    document.getElementById("track-date-delivered").textContent = stageIdx >= 4 ? orderedDate : "Pending";
  }

  // ARC POINTS TIER & HISTORY
  let tier = "Bronze";
  let nextTierMsg = "Place orders to reach Silver tier";
  if (pts >= 2000) {
    tier = "Gold";
    nextTierMsg = "You're at the top tier!";
  } else if (pts >= 500) {
    tier = "Silver";
    nextTierMsg = `${2000 - pts} pts to Gold`;
  } else if (pts > 0) {
    nextTierMsg = `${500 - pts} pts to Silver`;
  }
  document.getElementById("points-tier").textContent = tier + " tier";
  document.getElementById("points-to-next").textContent = nextTierMsg;

  const pointsHistoryEl = document.getElementById("points-history-list");
  const ordersWithPoints = orders.filter((o) => o.pointsEarned > 0).slice(0, 3);
  if (ordersWithPoints.length === 0) {
    pointsHistoryEl.innerHTML = `
      <div class="q" style="border-bottom: none;">
        <span class="r">No points history yet</span>
      </div>
    `;
  } else {
    pointsHistoryEl.innerHTML = ordersWithPoints
      .map(
        (order, idx) => `
          <div class="q" ${idx === ordersWithPoints.length - 1 ? 'style="border-bottom: none;"' : ""}>
            <span class="r">Order #${esc(order._id.slice(-6).toUpperCase())}</span>
            <span class="s">+${Number(order.pointsEarned)} pts</span>
          </div>
        `
      )
      .join("");
  }

  // SAVED ADDRESSES
  function renderAddresses() {
    const addressesListEl = document.getElementById("addresses-list");
    if (addresses.length === 0) {
      addressesListEl.innerHTML = `
        <div class="c">
          <span class="d">No addresses saved yet. Click "+ Add new".</span>
        </div>
      `;
      return;
    }

    addressesListEl.innerHTML = addresses
      .map(
        (addr) => `
          <div class="c">
            <span class="d">${esc(addr.fullName)} ${addr.label ? "(" + esc(addr.label) + ")" : ""}</span>
            <span class="e">${addr.isDefault ? "Default" : "Secondary"}</span><br>
            <span class="f">${esc(addr.line1)}</span><br>
            <span class="g">${esc(addr.city)}, ${esc(addr.state)} — ${esc(addr.pincode)}</span><br>
            <span class="g">${esc(addr.phone)}</span><br>
            <a href="#" class="addr-edit-btn" data-id="${esc(addr._id)}"><span class="g" style="top:30px; font-size: 16px; color:gold;">Edit</span></a>
            <a href="#" class="addr-remove-btn" data-id="${esc(addr._id)}"><span class="g" style="top:30px; font-size: 16px; left:30px; color:gold;">Remove</span></a>
            ${
              !addr.isDefault
                ? `<a href="#" class="addr-default-btn" data-id="${esc(addr._id)}"><span class="g" style="top:30px; font-size: 14px; left:80px; color:#4CAF50;">Set as Default</span></a>`
                : ""
            }
          </div>
        `
      )
      .join("");

    addressesListEl.querySelectorAll(".addr-edit-btn").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        const addr = addresses.find((a) => a._id === this.dataset.id);
        if (addr) openAddressModal(addr);
      });
    });

    addressesListEl.querySelectorAll(".addr-remove-btn").forEach((btn) => {
      btn.addEventListener("click", async function (e) {
        e.preventDefault();
        if (!confirm("Delete this address?")) return;
        try {
          const res = await fetch(`/api/addresses/${this.dataset.id}`, { method: "DELETE" });
          const data = await res.json();
          if (res.ok) {
            addresses = data.addresses;
            renderAddresses();
          }
        } catch (err) {
          console.error("Delete address error:", err);
        }
      });
    });

    addressesListEl.querySelectorAll(".addr-default-btn").forEach((btn) => {
      btn.addEventListener("click", async function (e) {
        e.preventDefault();
        try {
          const res = await fetch(`/api/addresses/${this.dataset.id}/default`, { method: "PUT" });
          const data = await res.json();
          if (res.ok) {
            addresses = data.addresses;
            renderAddresses();
          }
        } catch (err) {
          console.error("Set default error:", err);
        }
      });
    });
  }

  renderAddresses();

  // ADDRESS MODAL
  const modalOverlay = document.getElementById("address-modal-overlay");
  const modalTitle = document.getElementById("address-modal-title");
  const modalError = document.getElementById("address-modal-error");
  const fieldId = document.getElementById("address-id-field");
  const fieldLabel = document.getElementById("address-label-field");
  const fieldFullname = document.getElementById("address-fullname-field");
  const fieldPhone = document.getElementById("address-phone-field");
  const fieldLine1 = document.getElementById("address-line1-field");
  const fieldCity = document.getElementById("address-city-field");
  const fieldState = document.getElementById("address-state-field");
  const fieldPincode = document.getElementById("address-pincode-field");

  function openAddressModal(addr) {
    modalError.style.display = "none";
    if (addr) {
      modalTitle.textContent = "Edit Address";
      fieldId.value = addr._id;
      fieldLabel.value = addr.label || "";
      fieldFullname.value = addr.fullName || "";
      fieldPhone.value = addr.phone || "";
      fieldLine1.value = addr.line1 || "";
      fieldCity.value = addr.city || "";
      fieldState.value = addr.state || "";
      fieldPincode.value = addr.pincode || "";
    } else {
      modalTitle.textContent = "Add New Address";
      fieldId.value = "";
      fieldLabel.value = "";
      fieldFullname.value = "";
      fieldPhone.value = "";
      fieldLine1.value = "";
      fieldCity.value = "";
      fieldState.value = "";
      fieldPincode.value = "";
    }
    modalOverlay.style.display = "flex";
  }

  function closeAddressModal() {
    modalOverlay.style.display = "none";
  }

  document.getElementById("add-address-btn").addEventListener("click", function (e) {
    e.preventDefault();
    openAddressModal(null);
  });

  document.getElementById("address-modal-cancel").addEventListener("click", closeAddressModal);
  modalOverlay.addEventListener("click", function (e) {
    if (e.target === modalOverlay) closeAddressModal();
  });

  document.getElementById("address-modal-save").addEventListener("click", async function () {
    const payload = {
      label: fieldLabel.value.trim() || "Home",
      fullName: fieldFullname.value.trim(),
      phone: fieldPhone.value.trim(),
      line1: fieldLine1.value.trim(),
      city: fieldCity.value.trim(),
      state: fieldState.value.trim(),
      pincode: fieldPincode.value.trim(),
    };

    if (!payload.fullName || !payload.phone || !payload.line1 || !payload.city || !payload.state || !payload.pincode) {
      modalError.textContent = "Please fill in all address fields.";
      modalError.style.display = "block";
      return;
    }

    const editingId = fieldId.value;
    try {
      const res = await fetch(editingId ? `/api/addresses/${editingId}` : "/api/addresses", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        modalError.textContent = data.error || "Could not save address.";
        modalError.style.display = "block";
        return;
      }

      addresses = data.addresses;
      renderAddresses();
      closeAddressModal();
    } catch {
      modalError.textContent = "Could not connect to server.";
      modalError.style.display = "block";
    }
  });
});
