document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, defaultPageForRole } = window.ArcUtils;
  const CART_KEY = "arcmarket_cart";
  const FREE_SHIPPING = 1499;
  const SHIPPING_FEE = 99;

  let user = null;
  let cart = [];
  let addresses = [];
  let appliedCoupon = null;
  let couponDiscount = 0;

  try {
    const [meRes, cartRes, addrRes, coupRes] = await Promise.all([
      fetch("/api/me"),
      fetch("/api/cart"),
      fetch("/api/addresses"),
      fetch("/api/coupons/active"),
    ]);
    if (!meRes.ok) {
      window.location.href = "log.html?redirect=checkout.html";
      return;
    }
    user = (await meRes.json()).user;
    document.getElementById("nav-user-link").setAttribute("href", defaultPageForRole(user.role));
    document.getElementById("avail-pts").textContent = Number(user.arcPoints || 0).toLocaleString("en-IN");

    const localCart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    const serverCart = cartRes.ok ? (await cartRes.json()).cart || [] : [];
    // Prefer localCart if populated (sync to server), else load serverCart
    if (localCart.length > 0) {
      cart = localCart;
      syncServerCart();
    } else {
      cart = serverCart;
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    }

    addresses = addrRes.ok ? (await addrRes.json()).addresses || [] : [];

    if (coupRes.ok) {
      const coupons = (await coupRes.json()).coupons || [];
      document.getElementById("available-coupons").innerHTML = coupons
        .map(
          (c) => `<span class="coupon-chip" data-code="${escapeHtml(c.code)}" title="${escapeHtml(c.description)}">${escapeHtml(c.code)}</span>`
        )
        .join("");
      document.querySelectorAll(".coupon-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          document.getElementById("coupon-input").value = chip.dataset.code;
          applyCoupon();
        });
      });
    }
  } catch (err) {
    console.error("Checkout load error:", err);
  }

  function syncServerCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    fetch("/api/cart/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: cart }),
    }).catch(() => {});
  }

  function render() {
    if (!cart.length) {
      document.getElementById("checkout-empty").style.display = "block";
      document.getElementById("checkout-content").style.display = "none";
      return;
    }
    document.getElementById("checkout-empty").style.display = "none";
    document.getElementById("checkout-content").style.display = "grid";

    document.getElementById("chk-items-list").innerHTML = cart
      .map(
        (item, idx) => `
          <div class="chk-item">
            <img src="${escapeHtml(item.image || "image/dress.jpg")}" alt="${escapeHtml(item.name)}">
            <div class="chk-item-info">
              <div style="font-family:'Playfair Display',Georgia,serif; font-size:15px;">${escapeHtml(item.name)}</div>
              <div style="font-size:11px; color:var(--muted);">Size: ${escapeHtml(item.size || "Standard")} · ${formatPrice(item.price)} each</div>
              <div style="margin-top:8px; display:flex; align-items:center; gap:10px;">
                <div class="qty-control">
                  <button type="button" class="qty-dec" data-idx="${idx}">−</button>
                  <span>${Number(item.qty)}</span>
                  <button type="button" class="qty-inc" data-idx="${idx}">+</button>
                </div>
                <button type="button" class="btn-arc-danger chk-rm" data-idx="${idx}" style="padding:5px 10px; font-size:11px;">Remove</button>
              </div>
            </div>
            <div style="font-weight:700; font-size:14px;">${formatPrice(item.price * item.qty)}</div>
          </div>
        `
      )
      .join("");

    document.querySelectorAll(".qty-dec").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.idx);
        if (cart[i].qty > 1) cart[i].qty -= 1;
        else cart.splice(i, 1);
        syncServerCart();
        appliedCoupon = null;
        couponDiscount = 0;
        render();
      });
    });
    document.querySelectorAll(".qty-inc").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.idx);
        cart[i].qty = Math.min(cart[i].qty + 1, 50);
        syncServerCart();
        render();
      });
    });
    document.querySelectorAll(".chk-rm").forEach((b) => {
      b.addEventListener("click", () => {
        cart.splice(Number(b.dataset.idx), 1);
        syncServerCart();
        appliedCoupon = null;
        couponDiscount = 0;
        render();
      });
    });

    updateSummary();
  }

  function updateSummary() {
    const subtotal = cart.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0);
    const shipping = subtotal >= FREE_SHIPPING ? 0 : SHIPPING_FEE;

    const shipBanner = document.getElementById("shipping-banner");
    shipBanner.textContent =
      shipping === 0
        ? "✓ You unlocked FREE Express Delivery!"
        : `Add ${formatPrice(FREE_SHIPPING - subtotal)} more to unlock FREE Express Delivery.`;

    const discount = appliedCoupon ? Math.min(couponDiscount, subtotal) : 0;
    const redeem = document.getElementById("redeem-points-toggle").checked;
    const maxPts = Math.floor(Math.max(0, subtotal - discount) * 0.2);
    const pointsUsed = redeem ? Math.min(user?.arcPoints || 0, maxPts) : 0;

    const grand = Math.max(0, subtotal - discount - pointsUsed + shipping);
    const earn = Math.round(grand * 0.05);

    document.getElementById("sum-subtotal").textContent = formatPrice(subtotal);
    document.getElementById("sum-shipping").textContent = shipping === 0 ? "FREE" : formatPrice(shipping);

    document.getElementById("sum-discount-row").style.display = discount > 0 ? "flex" : "none";
    document.getElementById("sum-coupon-code").textContent = appliedCoupon || "";
    document.getElementById("sum-discount").textContent = `-${formatPrice(discount)}`;

    document.getElementById("sum-points-row").style.display = pointsUsed > 0 ? "flex" : "none";
    document.getElementById("sum-points").textContent = `-${formatPrice(pointsUsed)}`;

    document.getElementById("sum-total").textContent = formatPrice(grand);
    document.getElementById("sum-earn").textContent = earn;
  }

  function renderAddresses() {
    const el = document.getElementById("chk-addr-list");
    if (!addresses.length) {
      el.innerHTML = `<div style="font-size:12px; color:var(--muted);">No saved address yet. Please fill in the form below.</div>`;
      document.getElementById("chk-new-addr-form").style.display = "block";
      return;
    }
    el.innerHTML = addresses
      .map(
        (a, idx) => `
          <label class="addr-card ${idx === 0 ? "selected" : ""}">
            <input type="radio" name="chk-addr" value="${escapeHtml(a._id)}" ${idx === 0 ? "checked" : ""}>
            <div style="font-size:13px;">
              <strong>${escapeHtml(a.fullName)}</strong> (${escapeHtml(a.label || "Home")})<br>
              <span style="color:var(--muted);">${escapeHtml(a.line1)}, ${escapeHtml(a.city)}, ${escapeHtml(a.state)} — ${escapeHtml(a.pincode)}<br>${escapeHtml(a.phone)}</span>
            </div>
          </label>
        `
      )
      .join("");

    el.querySelectorAll(".addr-card").forEach((card) => {
      card.addEventListener("click", () => {
        el.querySelectorAll(".addr-card").forEach((c) => c.classList.remove("selected"));
        card.classList.add("selected");
        card.querySelector("input").checked = true;
        document.getElementById("chk-new-addr-form").style.display = "none";
      });
    });
  }

  document.getElementById("toggle-new-addr").addEventListener("click", () => {
    const f = document.getElementById("chk-new-addr-form");
    f.style.display = f.style.display === "none" ? "block" : "none";
  });

  document.querySelectorAll("[data-pay]").forEach((card) => {
    card.addEventListener("click", () => {
      document.querySelectorAll("[data-pay]").forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
      card.querySelector("input").checked = true;
    });
  });

  async function applyCoupon() {
    const code = document.getElementById("coupon-input").value.trim().toUpperCase();
    const msg = document.getElementById("coupon-msg");
    const subtotal = cart.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0);
    if (!code) {
      appliedCoupon = null;
      couponDiscount = 0;
      msg.textContent = "";
      updateSummary();
      return;
    }
    const res = await fetch("/api/coupons/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, subtotal }),
    });
    const data = await res.json();
    if (!res.ok) {
      appliedCoupon = null;
      couponDiscount = 0;
      msg.style.color = "var(--danger)";
      msg.textContent = data.error || "Invalid coupon";
    } else {
      appliedCoupon = data.coupon.code;
      couponDiscount = data.discount;
      msg.style.color = "var(--success)";
      msg.textContent = `✓ ${appliedCoupon} applied — saved ${formatPrice(couponDiscount)}!`;
    }
    updateSummary();
  }

  document.getElementById("apply-coupon-btn").addEventListener("click", applyCoupon);
  document.getElementById("redeem-points-toggle").addEventListener("change", updateSummary);

  document.getElementById("place-order-btn").addEventListener("click", async function () {
    const errEl = document.getElementById("checkout-error");
    errEl.style.display = "none";

    let shippingAddress = null;
    const newFormVisible = document.getElementById("chk-new-addr-form").style.display === "block";
    if (newFormVisible || !addresses.length) {
      const fullName = document.getElementById("na-name").value.trim();
      const phone = document.getElementById("na-phone").value.trim();
      const line1 = document.getElementById("na-line1").value.trim();
      const city = document.getElementById("na-city").value.trim();
      const state = document.getElementById("na-state").value.trim();
      const pincode = document.getElementById("na-pincode").value.trim();
      if (!fullName || !phone || !line1 || !city || !state || !pincode) {
        errEl.textContent = "Please complete all delivery address fields.";
        errEl.style.display = "block";
        return;
      }
      shippingAddress = { fullName, phone, line1, city, state, pincode };
      fetch("/api/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(shippingAddress),
      }).catch(() => {});
    } else {
      const selected = document.querySelector('input[name="chk-addr"]:checked');
      const addr = selected ? addresses.find((a) => a._id === selected.value) : null;
      if (addr) {
        shippingAddress = {
          fullName: addr.fullName,
          phone: addr.phone,
          line1: addr.line1,
          city: addr.city,
          state: addr.state,
          pincode: addr.pincode,
        };
      }
    }

    if (!shippingAddress) {
      errEl.textContent = "Please select a delivery address.";
      errEl.style.display = "block";
      return;
    }

    const paymentMethod = document.querySelector('input[name="pay-method"]:checked')?.value || "COD";
    this.disabled = true;
    this.textContent = "Placing Order...";

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: cart,
          shippingAddress,
          couponCode: appliedCoupon,
          redeemPoints: document.getElementById("redeem-points-toggle").checked,
          paymentMethod,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || "Could not place order.";
        errEl.style.display = "block";
        this.disabled = false;
        this.textContent = "Place Order";
        return;
      }

      localStorage.removeItem(CART_KEY);
      window.location.href = `order.html?id=${encodeURIComponent(data.order._id)}&new=1`;
    } catch {
      errEl.textContent = "Network error. Please try again.";
      errEl.style.display = "block";
      this.disabled = false;
      this.textContent = "Place Order";
    }
  });

  renderAddresses();
  render();
});
