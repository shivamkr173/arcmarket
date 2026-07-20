// ArcMarket Dashboard - real data ke saath
// Yeh script dashboard.html me account.js ke baad load hota hai.
// Kaam: orders, wishlist, addresses, arc points - sab backend se laa ke render karta hai.

document.addEventListener("DOMContentLoaded", async function () {
  const CART_KEY = "arcmarket_cart"; // index.html ke cart.js jaisa hi key, taaki dono sync rahein

  function formatPrice(num) {
    return "₹" + Number(num).toLocaleString("en-IN");
  }

  function formatDate(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  }

  // ---------------------------------------------------------
  // Saara data ek saath load karo: user, orders, wishlist, addresses
  // ---------------------------------------------------------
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

  // ---------------------------------------------------------
  // STATS CARDS (Total Orders, Total Spent, Wishlist, Arc Points)
  // ---------------------------------------------------------
  const totalSpent = orders.reduce((sum, o) => sum + o.total, 0);

  document.getElementById("stat-orders").textContent = orders.length;
  document.getElementById("stat-orders-sub").textContent =
    orders.length > 0 ? `Last order ${formatDate(orders[0].createdAt)}` : "No orders yet";

  document.getElementById("stat-spent").textContent = formatPrice(totalSpent);
  document.getElementById("stat-spent-sub").textContent =
    orders.length > 0 ? "Across all orders" : "Start shopping to see stats";

  document.getElementById("stat-wishlist").textContent = wishlist.length;
  document.getElementById("stat-wishlist-sub").textContent =
    wishlist.length > 0 ? `${wishlist.length} item(s) saved` : "No items saved yet";

  document.getElementById("stat-points").textContent = user.arcPoints.toLocaleString("en-IN");

  // ---------------------------------------------------------
  // RECENT ORDERS LIST
  // ---------------------------------------------------------
  const ordersListEl = document.getElementById("recent-orders-list");
  if (orders.length === 0) {
    ordersListEl.innerHTML = `
      <div class="iner" style="border-bottom: none;">
        <span class="des" style="color: aliceblue; margin-left: 35px; position: relative; top: 30px;">
          Koi order nahi hai abhi - shopping shuru karo!
        </span>
      </div>
    `;
  } else {
    ordersListEl.innerHTML = orders
      .slice(0, 4)
      .map((order, idx) => {
        const isLast = idx === Math.min(orders.length, 4) - 1;
        const firstItemName = order.items[0].name;
        const extraCount = order.items.length - 1;
        const label = extraCount > 0 ? `${firstItemName} +${extraCount} more` : firstItemName;
        const statusColor =
          order.status === "Delivered" ? "" : order.status === "Shipped" ? "color: gold;" : "color: orange;";

        return `
          <div class="iner" ${isLast ? 'style="border-bottom: none;"' : ""}>
            <span class="i"><img src="image/shopping-bag (2).png" width="30"></span>
            <span class="des">${label}</span><br>
            <span class="dis">#${order._id.slice(-6).toUpperCase()} · ${formatDate(order.createdAt)}</span><br>
            <span class="pri">${formatPrice(order.total)}</span><br>
            <span class="del" style="${statusColor}">${order.status}</span>
          </div>
        `;
      })
      .join("");
  }

  // ---------------------------------------------------------
  // WISHLIST LIST
  // ---------------------------------------------------------
  const wishlistListEl = document.getElementById("wishlist-list");
  if (wishlist.length === 0) {
    wishlistListEl.innerHTML = `
      <div class="iner" style="border-bottom: none;">
        <span class="des" style="color: aliceblue; margin-left: 35px; position: relative; top: 30px;">
          Wishlist khaali hai - heart icon dabao kisi product pe!
        </span>
      </div>
    `;
  } else {
    wishlistListEl.innerHTML = wishlist
      .slice(0, 3)
      .map(
        (item) => `
          <div class="iner" style="height: 120px;">
            <span class="i" style="top: 50px;"><img src="image/heart (2).png" width="30"></span>
            <span class="des" style="top: 40px;">${item.name}</span><br>
            <span class="pri1">${formatPrice(item.price)}</span><br>
            <button class="add-bag" data-name="${item.name}" data-price="${item.price}">+ Add to bag</button>
          </div>
        `
      )
      .join("");

    // wishlist ke "+ Add to bag" buttons ko cart me daalne ke liye wire karo
    wishlistListEl.querySelectorAll(".add-bag").forEach((btn) => {
      btn.addEventListener("click", function () {
        const name = this.dataset.name;
        const price = Number(this.dataset.price);
        const cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
        const existing = cart.find((c) => c.name === name);
        if (existing) {
          existing.qty += 1;
        } else {
          cart.push({ name, price, qty: 1 });
        }
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        this.textContent = "Added ✓";
        setTimeout(() => {
          this.textContent = "+ Add to bag";
        }, 1500);
      });
    });
  }

  // ---------------------------------------------------------
  // ORDER TRACKING (sabse recent order dikhao)
  // ---------------------------------------------------------
  if (orders.length > 0) {
    const latest = orders[0];
    document.getElementById("track-title").textContent =
      "Order Tracking — #" + latest._id.slice(-6).toUpperCase();
    document.getElementById("track-sub").textContent =
      latest.items[0].name + (latest.items.length > 1 ? ` +${latest.items.length - 1} more` : "");

    document.getElementById("track-date-ordered").textContent = formatDate(latest.createdAt);
    // Simple honest simulation: hum real fulfillment track nahi karte, isliye
    // sirf "Ordered" stage ki real date dikhate hain, baaki stages status ke hisaab se
    if (latest.status === "Processing") {
      document.getElementById("track-date-confirmed").textContent = "Pending";
      document.getElementById("track-date-shipped").textContent = "Pending";
      document.getElementById("track-date-outfordelivery").textContent = "Pending";
      document.getElementById("track-date-delivered").textContent = "Pending";
    } else if (latest.status === "Shipped") {
      document.getElementById("track-date-confirmed").textContent = formatDate(latest.createdAt);
      document.getElementById("track-date-shipped").textContent = formatDate(latest.createdAt);
      document.getElementById("track-date-outfordelivery").textContent = "Pending";
      document.getElementById("track-date-delivered").textContent = "Pending";
    } else {
      document.getElementById("track-date-confirmed").textContent = formatDate(latest.createdAt);
      document.getElementById("track-date-shipped").textContent = formatDate(latest.createdAt);
      document.getElementById("track-date-outfordelivery").textContent = formatDate(latest.createdAt);
      document.getElementById("track-date-delivered").textContent = formatDate(latest.createdAt);
    }
  }

  // ---------------------------------------------------------
  // ARC POINTS - tier aur history
  // ---------------------------------------------------------
  const points = user.arcPoints;
  let tier = "Bronze";
  let nextTierMsg = "Place orders to reach Silver tier";
  if (points >= 2000) {
    tier = "Gold";
    nextTierMsg = "You're at the top tier!";
  } else if (points >= 500) {
    tier = "Silver";
    nextTierMsg = `${2000 - points} pts to Gold`;
  } else if (points > 0) {
    nextTierMsg = `${500 - points} pts to Silver`;
  }
  document.getElementById("points-tier").textContent = tier + " tier";
  document.getElementById("points-to-next").textContent = nextTierMsg;

  const pointsHistoryEl = document.getElementById("points-history-list");
  const ordersWithPoints = orders.filter((o) => o.pointsEarned > 0).slice(0, 3);
  if (ordersWithPoints.length === 0) {
    pointsHistoryEl.innerHTML = `
      <div class="q" style="border-bottom: none;">
        <span class="r">Koi points history nahi hai abhi</span>
      </div>
    `;
  } else {
    pointsHistoryEl.innerHTML = ordersWithPoints
      .map(
        (order, idx) => `
          <div class="q" ${idx === ordersWithPoints.length - 1 ? 'style="border-bottom: none;"' : ""}>
            <span class="r">Order #${order._id.slice(-6).toUpperCase()}</span>
            <span class="s">+${order.pointsEarned} pts</span>
          </div>
        `
      )
      .join("");
  }

  // ---------------------------------------------------------
  // SAVED ADDRESSES
  // ---------------------------------------------------------
  function renderAddresses() {
    const addressesListEl = document.getElementById("addresses-list");
    if (addresses.length === 0) {
      addressesListEl.innerHTML = `
        <div class="c">
          <span class="d">Koi address save nahi hai. "+ Add new" pe click karo.</span>
        </div>
      `;
      return;
    }

    addressesListEl.innerHTML = addresses
      .map(
        (addr) => `
          <div class="c">
            <span class="d">${addr.fullName} ${addr.label ? "(" + addr.label + ")" : ""}</span>
            <span class="e">${addr.isDefault ? "Default" : "Secondary"}</span><br>
            <span class="f">${addr.line1}</span><br>
            <span class="g">${addr.city}, ${addr.state} — ${addr.pincode}</span><br>
            <span class="g">${addr.phone}</span><br>
            <a href="#" class="addr-edit-btn" data-id="${addr._id}"><span class="g" style="top:30px; font-size: 16px; color:gold;">Edit</span></a>
            <a href="#" class="addr-remove-btn" data-id="${addr._id}"><span class="g" style="top:30px; font-size: 16px; left:30px; color:gold;">Remove</span></a>
            ${
              !addr.isDefault
                ? `<a href="#" class="addr-default-btn" data-id="${addr._id}"><span class="g" style="top:30px; font-size: 14px; left:80px; color:#4CAF50;">Set as Default</span></a>`
                : ""
            }
          </div>
        `
      )
      .join("");

    // Edit button
    addressesListEl.querySelectorAll(".addr-edit-btn").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        const addr = addresses.find((a) => a._id === this.dataset.id);
        if (addr) openAddressModal(addr);
      });
    });

    // Remove button
    addressesListEl.querySelectorAll(".addr-remove-btn").forEach((btn) => {
      btn.addEventListener("click", async function (e) {
        e.preventDefault();
        if (!confirm("Yeh address delete karna hai?")) return;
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

    // Set as Default button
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

  // ---------------------------------------------------------
  // ADDRESS MODAL (Add / Edit)
  // ---------------------------------------------------------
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
      modalError.textContent = "Saari fields bharo.";
      modalError.style.display = "block";
      return;
    }

    const editingId = fieldId.value;

    try {
      let res;
      if (editingId) {
        res = await fetch(`/api/addresses/${editingId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } else {
        res = await fetch("/api/addresses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }

      const data = await res.json();
      if (!res.ok) {
        modalError.textContent = data.error || "Save nahi ho paaya.";
        modalError.style.display = "block";
        return;
      }

      addresses = data.addresses;
      renderAddresses();
      closeAddressModal();
    } catch (err) {
      modalError.textContent = "Server se connect nahi ho paaya.";
      modalError.style.display = "block";
    }
  });
});
