document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, defaultPageForRole } = window.ArcUtils;
  const CART_KEY = "arcmarket_cart";
  const FREE_SHIPPING = 1499;
  const SHIPPING_FEE = 99;

  let user = null;
  let cart = [];
  let addresses = [];
  let selectedAddress = null;
  let appliedCoupon = null;
  let couponDiscount = 0;
  let gatewayConfig = { razorpayEnabled: false, razorpayKeyId: null, mode: "sandbox_demo" };
  let activeBank = "State Bank of India";
  let currentIntentId = null;
  let currentPayMethod = "UPI";
  let codCaptcha = "482";

  function generateCaptcha() {
    codCaptcha = String(Math.floor(100 + Math.random() * 900));
    document.getElementById("cod-captcha-code").textContent = codCaptcha;
    document.getElementById("cod-captcha-input").value = "";
  }
  generateCaptcha();

  function setStep(activeId) {
    ["step-address", "step-summary", "step-payment"].forEach((id) => {
      document.getElementById(id).classList.toggle("active", id === activeId);
    });
  }

  function showError(msg) {
    const el = document.getElementById("checkout-error");
    el.textContent = msg;
    el.style.display = msg ? "block" : "none";
  }

  function detectCardBrand(num) {
    const clean = num.replace(/\D/g, "");
    if (/^4/.test(clean)) return "VISA";
    if (/^5[1-5]/.test(clean) || /^2[2-7]/.test(clean)) return "Mastercard";
    if (/^(60|65|81|82|508)/.test(clean)) return "RuPay";
    if (/^3[47]/.test(clean)) return "Amex";
    return clean.length >= 2 ? "Card" : "";
  }

  function getEstimatedDelivery() {
    const d = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  }
  document.getElementById("est-delivery").textContent = `By ${getEstimatedDelivery()} (48hr Express)`;

  try {
    const [meRes, cartRes, addrRes, coupRes, pgRes] = await Promise.all([
      fetch("/api/me"),
      fetch("/api/cart"),
      fetch("/api/addresses"),
      fetch("/api/coupons/active"),
      fetch("/api/payments/config"),
    ]);
    if (!meRes.ok) {
      window.location.href = "log.html?redirect=checkout.html";
      return;
    }
    user = (await meRes.json()).user;
    document.getElementById("nav-user-link").setAttribute("href", defaultPageForRole(user.role));
    document.getElementById("step-login-summary").textContent = `${user.firstName} ${user.lastName || ""} · ${user.email}`;
    document.getElementById("avail-pts").textContent = Number(user.arcPoints || 0).toLocaleString("en-IN");

    if (pgRes.ok) {
      gatewayConfig = await pgRes.json();
      const pill = document.getElementById("gateway-mode-pill");
      const notice = document.getElementById("razorpay-notice");
      if (gatewayConfig.razorpayEnabled) {
        pill.textContent = "Razorpay Live";
        notice.textContent = "✓ Live Razorpay gateway connected for UPI, Cards & Net Banking.";
        notice.style.display = "block";
      } else {
        pill.textContent = "Sandbox Gateway";
        notice.textContent = "Interactive Sandbox Payment Mode active (UPI / Card / Net Banking verified via demo OTP). Add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in Render for live Razorpay.";
        notice.style.display = "block";
      }
    }

    const localCart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    const serverCart = cartRes.ok ? (await cartRes.json()).cart || [] : [];
    if (localCart.length > 0) {
      cart = localCart;
      syncServerCart();
    } else {
      cart = serverCart;
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    }

    addresses = addrRes.ok ? (await addrRes.json()).addresses || [] : [];
    if (addresses.length > 0) {
      selectedAddress = addresses.find((a) => a.isDefault) || addresses[0];
    }

    if (coupRes.ok) {
      const coupons = (await coupRes.json()).coupons || [];
      document.getElementById("available-coupons").innerHTML = coupons
        .map((c) => `<span class="coupon-chip" data-code="${escapeHtml(c.code)}" title="${escapeHtml(c.description)}">${escapeHtml(c.code)}</span>`)
        .join("");
      document.querySelectorAll(".coupon-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          document.getElementById("coupon-input").value = chip.dataset.code;
          applyCoupon();
        });
      });
    }
  } catch (err) {
    console.error("Checkout init error:", err);
  }

  function syncServerCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    fetch("/api/cart/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: cart }),
    }).catch(() => {});
  }

  function getTotals() {
    const subtotal = cart.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0);
    const shipping = subtotal >= FREE_SHIPPING ? 0 : SHIPPING_FEE;
    const discount = appliedCoupon ? Math.min(couponDiscount, subtotal) : 0;
    const redeem = document.getElementById("redeem-points-toggle").checked;
    const maxPts = Math.floor(Math.max(0, subtotal - discount) * 0.2);
    const pointsUsed = redeem ? Math.min(user?.arcPoints || 0, maxPts) : 0;
    const total = Math.max(0, subtotal - discount - pointsUsed + shipping);
    return { subtotal, shipping, discount, pointsUsed, total, earn: Math.round(total * 0.05) };
  }

  function updateSummary() {
    const t = getTotals();
    const qtyCount = cart.reduce((s, i) => s + Number(i.qty || 1), 0);
    document.getElementById("sum-count").textContent = qtyCount;
    document.getElementById("sum-subtotal").textContent = formatPrice(t.subtotal);
    document.getElementById("sum-shipping").textContent = t.shipping === 0 ? "FREE" : formatPrice(t.shipping);

    document.getElementById("sum-discount-row").style.display = t.discount > 0 ? "flex" : "none";
    document.getElementById("sum-coupon-code").textContent = appliedCoupon || "";
    document.getElementById("sum-discount").textContent = `-${formatPrice(t.discount)}`;

    document.getElementById("sum-points-row").style.display = t.pointsUsed > 0 ? "flex" : "none";
    document.getElementById("sum-points").textContent = `-${formatPrice(t.pointsUsed)}`;

    document.getElementById("sum-total").textContent = formatPrice(t.total);
    document.getElementById("sum-earn").textContent = t.earn;
    const saved = t.discount + t.pointsUsed + (t.shipping === 0 ? SHIPPING_FEE : 0);
    document.getElementById("sum-savings").textContent = saved > 0 ? `You will save ${formatPrice(saved)} on this order` : "";

    document.querySelectorAll(".pay-trigger-btn").forEach((b) => {
      if (b.dataset.method === "COD") b.textContent = `Confirm COD Order (${formatPrice(t.total)})`;
      else b.textContent = `Pay ${formatPrice(t.total)}`;
    });

    document.getElementById("shipping-banner").textContent =
      t.shipping === 0
        ? "✓ You unlocked FREE Express Delivery!"
        : `Add ${formatPrice(FREE_SHIPPING - t.subtotal)} more for FREE Express Delivery.`;
  }

  function renderCart() {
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
        renderCart();
      });
    });
    document.querySelectorAll(".qty-inc").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.idx);
        cart[i].qty = Math.min(cart[i].qty + 1, 50);
        syncServerCart();
        renderCart();
      });
    });
    document.querySelectorAll(".chk-rm").forEach((b) => {
      b.addEventListener("click", () => {
        cart.splice(Number(b.dataset.idx), 1);
        syncServerCart();
        appliedCoupon = null;
        couponDiscount = 0;
        renderCart();
      });
    });

    updateSummary();
  }

  function renderAddresses() {
    const el = document.getElementById("chk-addr-list");
    if (!addresses.length) {
      el.innerHTML = `<div style="font-size:12px; color:var(--muted); margin-bottom:8px;">No saved addresses yet. Add your delivery address below.</div>`;
      document.getElementById("chk-new-addr-form").style.display = "block";
      return;
    }
    el.innerHTML = addresses
      .map((a, idx) => {
        const sel = selectedAddress ? String(selectedAddress._id) === String(a._id) : idx === 0;
        return `
          <label class="addr-card ${sel ? "selected" : ""}">
            <input type="radio" name="chk-addr" value="${escapeHtml(a._id)}" ${sel ? "checked" : ""}>
            <div style="font-size:13px;">
              <strong>${escapeHtml(a.fullName)}</strong> <span style="color:var(--gold); font-size:11px;">(${escapeHtml(a.label || "Home")})</span><br>
              <span style="color:var(--muted);">${escapeHtml(a.line1)}, ${escapeHtml(a.city)}, ${escapeHtml(a.state)} — ${escapeHtml(a.pincode)}<br>Phone: ${escapeHtml(a.phone)}</span>
            </div>
          </label>
        `;
      })
      .join("");

    el.querySelectorAll(".addr-card").forEach((card) => {
      card.addEventListener("click", () => {
        el.querySelectorAll(".addr-card").forEach((c) => c.classList.remove("selected"));
        card.classList.add("selected");
        const val = card.querySelector("input").value;
        card.querySelector("input").checked = true;
        selectedAddress = addresses.find((a) => String(a._id) === val) || null;
        document.getElementById("chk-new-addr-form").style.display = "none";
      });
    });
  }

  document.getElementById("toggle-new-addr").addEventListener("click", () => {
    const f = document.getElementById("chk-new-addr-form");
    f.style.display = f.style.display === "none" ? "block" : "none";
  });

  // Step 2 -> Step 3
  document.getElementById("deliver-here-btn").addEventListener("click", async () => {
    const errEl = document.getElementById("addr-step-err");
    errEl.style.display = "none";

    const newFormOpen = document.getElementById("chk-new-addr-form").style.display === "block";
    if (newFormOpen || !addresses.length) {
      const fullName = document.getElementById("na-name").value.trim();
      const phone = document.getElementById("na-phone").value.trim();
      const line1 = document.getElementById("na-line1").value.trim();
      const city = document.getElementById("na-city").value.trim();
      const state = document.getElementById("na-state").value.trim();
      const pincode = document.getElementById("na-pincode").value.trim();
      if (!fullName || !phone || !line1 || !city || !state || !pincode) {
        errEl.textContent = "Please fill in all address fields.";
        errEl.style.display = "block";
        return;
      }
      selectedAddress = { fullName, phone, line1, city, state, pincode };
      const res = await fetch("/api/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(selectedAddress),
      }).catch(() => null);
      if (res && res.ok) {
        const d = await res.json();
        addresses = d.addresses || addresses;
      }
    }

    if (!selectedAddress) {
      errEl.textContent = "Please select a delivery address.";
      errEl.style.display = "block";
      return;
    }

    document.getElementById("step-address").classList.add("done");
    document.getElementById("step-addr-num").textContent = "✓";
    document.getElementById("step-addr-summary").textContent = `${selectedAddress.fullName} — ${selectedAddress.line1}, ${selectedAddress.city} (${selectedAddress.pincode})`;
    document.getElementById("addr-change-btn").style.display = "inline-block";
    setStep("step-summary");
  });

  document.getElementById("addr-change-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    setStep("step-address");
  });

  // Step 3 -> Step 4
  document.getElementById("continue-payment-btn").addEventListener("click", () => {
    const qtyCount = cart.reduce((s, i) => s + Number(i.qty || 1), 0);
    document.getElementById("step-summary").classList.add("done");
    document.getElementById("step-sum-num").textContent = "✓";
    document.getElementById("step-sum-summary").textContent = `${qtyCount} item(s) · Payable ${formatPrice(getTotals().total)}`;
    document.getElementById("sum-change-btn").style.display = "inline-block";
    setStep("step-payment");
  });

  document.getElementById("sum-change-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    setStep("step-summary");
  });

  // Payment option selection
  document.querySelectorAll(".pay-option").forEach((opt) => {
    opt.querySelector(".pay-option-head").addEventListener("click", () => {
      document.querySelectorAll(".pay-option").forEach((o) => o.classList.remove("selected"));
      opt.classList.add("selected");
      opt.querySelector("input[type=radio]").checked = true;
      showError("");
    });
  });

  // UPI app pills
  document.querySelectorAll(".upi-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".upi-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      const inp = document.getElementById("upi-id-input");
      const prefix = (inp.value.split("@")[0] || (user?.firstName || "user").toLowerCase().replace(/[^a-z0-9]/g, ""));
      inp.value = prefix + pill.dataset.upiSuffix;
    });
  });

  // Bank pills
  document.querySelectorAll(".bank-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".bank-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      activeBank = pill.dataset.bank;
    });
  });

  // Card number & expiry formatting
  document.getElementById("card-number").addEventListener("input", function () {
    const digits = this.value.replace(/\D/g, "").slice(0, 16);
    this.value = digits.replace(/(.{4})/g, "$1 ").trim();
    document.getElementById("card-brand-tag").textContent = detectCardBrand(digits);
  });
  document.getElementById("card-expiry").addEventListener("input", function () {
    const digits = this.value.replace(/\D/g, "").slice(0, 4);
    this.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
  });

  document.getElementById("cod-refresh-btn").addEventListener("click", generateCaptcha);

  // Coupon logic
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
      msg.textContent = `✓ ${appliedCoupon} applied — saved ${formatPrice(couponDiscount)}`;
    }
    updateSummary();
  }
  document.getElementById("apply-coupon-btn").addEventListener("click", applyCoupon);
  document.getElementById("redeem-points-toggle").addEventListener("change", updateSummary);

  // Load Razorpay script dynamically when live keys exist
  function loadRazorpayScript() {
    return new Promise((resolve) => {
      if (window.Razorpay) return resolve(true);
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.body.appendChild(s);
    });
  }

  async function startRazorpay(method) {
    const loaded = await loadRazorpayScript();
    if (!loaded) {
      showError("Could not load Razorpay SDK. Check your internet connection.");
      return;
    }
    const createRes = await fetch("/api/payments/razorpay/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: cart,
        shippingAddress: selectedAddress,
        couponCode: appliedCoupon,
        redeemPoints: document.getElementById("redeem-points-toggle").checked,
      }),
    });
    const createData = await createRes.json();
    if (!createRes.ok) {
      showError(createData.error || "Could not start Razorpay payment.");
      return;
    }

    const rzp = new window.Razorpay({
      key: createData.keyId,
      amount: createData.amount,
      currency: "INR",
      name: "ArcMarket",
      description: "Luxury Order Payment",
      order_id: createData.razorpayOrderId,
      prefill: {
        name: `${user.firstName} ${user.lastName || ""}`.trim(),
        email: user.email,
        contact: selectedAddress.phone || user.phone || "",
      },
      theme: { color: "#EDD9A3" },
      handler: async function (response) {
        const verifyRes = await fetch("/api/payments/razorpay/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...response, paymentMethod: method === "CARD" ? "CARD" : "UPI" }),
        });
        const verifyData = await verifyRes.json();
        if (!verifyRes.ok) {
          showError(verifyData.error || "Payment verification failed.");
          return;
        }
        localStorage.removeItem(CART_KEY);
        window.location.href = `order.html?id=${encodeURIComponent(verifyData.order._id)}&new=1`;
      },
    });
    rzp.open();
  }

  // Trigger payment based on selected option
  document.querySelectorAll(".pay-trigger-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      showError("");
      if (!selectedAddress) {
        setStep("step-address");
        return;
      }
      const method = btn.dataset.method;

      if (method === "COD") {
        if (document.getElementById("cod-captcha-input").value.trim() !== codCaptcha) {
          showError("Please enter the correct 3-digit Cash on Delivery confirmation code.");
          return;
        }
        btn.disabled = true;
        btn.textContent = "Placing Order...";
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: cart,
            shippingAddress: selectedAddress,
            couponCode: appliedCoupon,
            redeemPoints: document.getElementById("redeem-points-toggle").checked,
            paymentMethod: "COD",
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showError(data.error || "Could not place order.");
          btn.disabled = false;
          updateSummary();
          return;
        }
        localStorage.removeItem(CART_KEY);
        window.location.href = `order.html?id=${encodeURIComponent(data.order._id)}&new=1`;
        return;
      }

      // Live Razorpay if configured
      if (gatewayConfig.razorpayEnabled) {
        await startRazorpay(method);
        return;
      }

      // Sandbox OTP gateway validation & modal
      let paymentMeta = {};
      let serverMethod = "UPI";
      let desc = "";

      if (method === "UPI") {
        const upiId = document.getElementById("upi-id-input").value.trim();
        if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(upiId)) {
          showError("Please enter a valid UPI ID (e.g. shivam@okaxis or 9876543210@ybl).");
          return;
        }
        serverMethod = "UPI";
        paymentMeta = { upiId };
        desc = `Authorizing UPI collect request to ${upiId} for ${formatPrice(getTotals().total)}`;
      } else if (method === "CARD") {
        const cardDigits = document.getElementById("card-number").value.replace(/\D/g, "");
        const expiry = document.getElementById("card-expiry").value.trim();
        const cvv = document.getElementById("card-cvv").value.trim();
        const holder = document.getElementById("card-holder").value.trim();
        if (cardDigits.length < 13 || cardDigits.length > 16) {
          showError("Please enter a valid card number (13–16 digits).");
          return;
        }
        if (!/^\d{2}\/\d{2}$/.test(expiry)) {
          showError("Enter card expiry as MM/YY.");
          return;
        }
        if (cvv.length < 3 || cvv.length > 4) {
          showError("Enter valid 3 or 4-digit CVV.");
          return;
        }
        if (!holder) {
          showError("Enter cardholder name.");
          return;
        }
        serverMethod = "CARD";
        paymentMeta = { cardBrand: detectCardBrand(cardDigits), cardLast4: cardDigits.slice(-4) };
        desc = `3D Secure verification for ${paymentMeta.cardBrand} •••• ${paymentMeta.cardLast4} (${formatPrice(getTotals().total)})`;
      } else if (method === "NETBANKING") {
        serverMethod = "CARD";
        paymentMeta = { bankName: activeBank, upiId: `netbanking@${activeBank.toLowerCase().replace(/\s+/g, "")}` };
        // Use CARD enum for DB compatibility? Better: server validates non-empty upiId for UPI
        paymentMeta = { upiId: `netbanking@arcbank`, bankName: activeBank };
        serverMethod = "UPI";
        desc = `Net Banking authorization with ${activeBank} for ${formatPrice(getTotals().total)}`;
      }

      btn.disabled = true;
      const initRes = await fetch("/api/payments/demo/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: cart,
          shippingAddress: selectedAddress,
          couponCode: appliedCoupon,
          redeemPoints: document.getElementById("redeem-points-toggle").checked,
          paymentMethod: serverMethod,
          paymentMeta,
        }),
      });
      const initData = await initRes.json();
      btn.disabled = false;

      if (!initRes.ok) {
        showError(initData.error || "Could not initiate payment.");
        return;
      }

      currentIntentId = initData.intentId;
      currentPayMethod = serverMethod;
      document.getElementById("pg-modal-desc").textContent = desc;
      document.getElementById("pg-demo-otp").textContent = initData.demoOtp;
      document.getElementById("pg-otp-input").value = "";
      document.getElementById("pg-modal-err").style.display = "none";
      document.getElementById("pg-modal-overlay").classList.add("show");
    });
  });

  document.getElementById("pg-cancel-btn").addEventListener("click", () => {
    document.getElementById("pg-modal-overlay").classList.remove("show");
  });

  document.getElementById("pg-confirm-btn").addEventListener("click", async function () {
    const otp = document.getElementById("pg-otp-input").value.trim();
    const errEl = document.getElementById("pg-modal-err");
    errEl.style.display = "none";
    this.disabled = true;
    this.textContent = "Verifying...";

    try {
      const res = await fetch("/api/payments/demo/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intentId: currentIntentId, otp }),
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || "Verification failed.";
        errEl.style.display = "block";
        this.disabled = false;
        this.textContent = "Verify & Pay";
        return;
      }
      localStorage.removeItem(CART_KEY);
      window.location.href = `order.html?id=${encodeURIComponent(data.order._id)}&new=1`;
    } catch {
      errEl.textContent = "Network error. Please try again.";
      errEl.style.display = "block";
      this.disabled = false;
      this.textContent = "Verify & Pay";
    }
  });

  renderAddresses();
  renderCart();
});
