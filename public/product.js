document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, formatDate, defaultPageForRole } = window.ArcUtils;
  const CART_KEY = "arcmarket_cart";
  const params = new URLSearchParams(window.location.search);
  const slugOrId = params.get("slug") || params.get("id") || "";

  let isLoggedIn = false;
  let currentUser = null;
  let product = null;
  let selectedSize = "Standard";
  let qty = 1;
  let isWished = false;

  function toast(msg) {
    const old = document.querySelector(".arc-toast");
    if (old) old.remove();
    const el = document.createElement("div");
    el.className = "arc-toast";
    el.textContent = msg;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 250); }, 2000);
  }

  function getCart() {
    try { return JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch { return []; }
  }
  function saveCart(cart) {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    const totalQty = cart.reduce((s, i) => s + Number(i.qty || 1), 0);
    const badge = document.getElementById("nav-cart-count");
    if (badge) { badge.textContent = totalQty; badge.style.display = totalQty > 0 ? "flex" : "none"; }
    if (isLoggedIn) {
      fetch("/api/cart/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: cart }),
      }).catch(() => {});
    }
  }

  try {
    const meRes = await fetch("/api/me");
    if (meRes.ok) {
      isLoggedIn = true;
      currentUser = (await meRes.json()).user;
      document.getElementById("nav-user-link").setAttribute("href", defaultPageForRole(currentUser.role));
    }
  } catch {}
  saveCart(getCart());

  if (!slugOrId) {
    document.getElementById("pdp-root").innerHTML = `<div class="arc-empty">No product selected. <a href="shop.html" style="color:var(--gold); text-decoration:underline;">Browse catalog</a></div>`;
    return;
  }

  async function loadProduct() {
    const res = await fetch(`/api/products/${encodeURIComponent(slugOrId)}`);
    if (!res.ok) {
      document.getElementById("pdp-root").innerHTML = `<div class="arc-empty">Product not found. <a href="shop.html" style="color:var(--gold); text-decoration:underline;">Back to shop</a></div>`;
      return;
    }
    const data = await res.json();
    product = data.product;
    selectedSize = (product.sizes && product.sizes[0]) || "Standard";

    if (isLoggedIn) {
      const wRes = await fetch("/api/wishlist");
      if (wRes.ok) {
        const wData = await wRes.json();
        isWished = (wData.wishlist || []).some((i) => i.name === product.name);
      }
    }

    document.title = `${product.name} — ArcMarket`;
    document.getElementById("pdp-breadcrumb").textContent = product.name;

    const disc = product.mrp > product.price ? Math.round(((product.mrp - product.price) / product.mrp) * 100) : 0;
    const outOfStock = product.stock <= 0;

    document.getElementById("pdp-root").innerHTML = `
      <div class="pdp-grid">
        <div class="pdp-media">
          ${product.badge ? `<span class="arc-card-badge">${escapeHtml(product.badge)}</span>` : ""}
          <img src="${escapeHtml(product.image || "image/dress.jpg")}" alt="${escapeHtml(product.name)}">
        </div>
        <div>
          <div class="pdp-brand">${escapeHtml(product.brand || "ArcMarket")} · ${escapeHtml(product.category)}</div>
          <h1 class="pdp-title">${escapeHtml(product.name)}</h1>
          <div style="font-size:13px; color:var(--muted); display:flex; align-items:center; gap:10px;">
            <span style="color:var(--gold);">★ ${Number(product.ratingAvg || 4.5).toFixed(1)}</span>
            <span>${Number(product.ratingCount || 0)} review(s)</span>
            <span>·</span>
            <span style="color:${outOfStock ? "var(--danger)" : product.stock <= 5 ? "var(--warning)" : "var(--success)"}; font-weight:600;">
              ${outOfStock ? "Out of Stock" : product.stock <= 5 ? `Only ${product.stock} left!` : `In Stock (${product.stock})`}
            </span>
          </div>

          <div class="pdp-price-box">
            <span class="pdp-price-now">${formatPrice(product.price)}</span>
            ${disc > 0 ? `<span class="price-mrp" style="font-size:16px;">${formatPrice(product.mrp)}</span><span class="price-off" style="font-size:14px;">${disc}% OFF</span>` : ""}
          </div>

          <p style="font-size:14px; line-height:1.65; color:rgba(246,244,238,0.82);">
            ${escapeHtml(product.description || "Crafted with premium materials and backed by ArcMarket authenticity guarantee.")}
          </p>

          <div style="margin-top:18px;">
            <div style="font-size:11px; letter-spacing:1px; color:var(--gold); text-transform:uppercase;">Select Size / Variant</div>
            <div class="size-grid" id="size-options">
              ${(product.sizes && product.sizes.length ? product.sizes : ["Standard"])
                .map((s, idx) => `<button class="size-btn ${idx === 0 ? "active" : ""}" data-size="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
                .join("")}
            </div>
          </div>

          <div style="margin-top:18px; display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
            <div class="qty-control">
              <button type="button" id="qty-minus">−</button>
              <span id="qty-val">1</span>
              <button type="button" id="qty-plus">+</button>
            </div>
            <button class="btn-arc-gold" id="pdp-add-btn" ${outOfStock ? "disabled" : ""} style="min-width:160px;">
              ${outOfStock ? "Out of Stock" : "Add to Bag"}
            </button>
            <button class="btn-arc-outline" id="pdp-buy-btn" ${outOfStock ? "disabled" : ""}>Buy Now</button>
            <button class="btn-arc-outline" id="pdp-wish-btn">${isWished ? "♥ Wishlisted" : "♡ Wishlist"}</button>
          </div>

          <div class="trust-grid">
            <div class="trust-item"><strong>48hr Express Delivery</strong>Free shipping on orders above ₹1,499</div>
            <div class="trust-item"><strong>100% Authentic</strong>Verified directly from partner studios</div>
            <div class="trust-item"><strong>7-Day Easy Returns</strong>Hassle-free doorstep pickup</div>
            <div class="trust-item"><strong>Earn 5% Arc Points</strong>Redeemable on your next order</div>
          </div>
        </div>
      </div>
    `;

    document.querySelectorAll("#size-options .size-btn").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#size-options .size-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        selectedSize = b.dataset.size;
      });
    });

    document.getElementById("qty-minus").addEventListener("click", () => {
      qty = Math.max(1, qty - 1);
      document.getElementById("qty-val").textContent = qty;
    });
    document.getElementById("qty-plus").addEventListener("click", () => {
      qty = Math.min(product.stock || 1, qty + 1, 20);
      document.getElementById("qty-val").textContent = qty;
    });

    function addCurrentToCart() {
      const cart = getCart();
      const existing = cart.find((i) => i.name === product.name && (i.size || "Standard") === selectedSize);
      if (existing) existing.qty = Math.min(existing.qty + qty, product.stock || 50);
      else cart.push({
        productId: product._id,
        name: product.name,
        price: product.price,
        size: selectedSize,
        qty,
        image: product.image || "image/dress.jpg",
      });
      saveCart(cart);
    }

    document.getElementById("pdp-add-btn").addEventListener("click", () => {
      if (!isLoggedIn) {
        window.location.href = `log.html?redirect=shop.html`;
        return;
      }
      addCurrentToCart();
      toast(`Added ${qty} × ${product.name} (${selectedSize}) to bag`);
    });

    document.getElementById("pdp-buy-btn").addEventListener("click", () => {
      if (!isLoggedIn) {
        window.location.href = `log.html?redirect=checkout.html`;
        return;
      }
      addCurrentToCart();
      window.location.href = "checkout.html";
    });

    document.getElementById("pdp-wish-btn").addEventListener("click", async function () {
      if (!isLoggedIn) {
        window.location.href = "log.html?redirect=shop.html";
        return;
      }
      if (isWished) {
        const wRes = await fetch("/api/wishlist");
        const wData = await wRes.json();
        const match = (wData.wishlist || []).find((i) => i.name === product.name);
        if (match) await fetch(`/api/wishlist/${match._id}`, { method: "DELETE" });
        isWished = false;
        this.textContent = "♡ Wishlist";
        toast("Removed from wishlist");
      } else {
        await fetch("/api/wishlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: product.name, price: product.price }),
        });
        isWished = true;
        this.textContent = "♥ Wishlisted";
        toast("Saved to wishlist");
      }
    });

    // Reviews
    renderReviews(data.reviews || []);
    document.getElementById("reviews-section").style.display = "block";

    // Related
    const related = data.related || [];
    if (related.length) {
      document.getElementById("related-section").style.display = "block";
      document.getElementById("related-grid").innerHTML = related
        .map(
          (r) => `
            <article class="arc-card">
              <div class="arc-card-img">
                <a href="product.html?slug=${encodeURIComponent(r.slug || r._id)}" style="display:flex; width:100%; height:100%; align-items:center; justify-content:center;">
                  <img src="${escapeHtml(r.image || "image/dress.jpg")}" alt="${escapeHtml(r.name)}">
                </a>
              </div>
              <div class="arc-card-body">
                <div class="arc-card-brand">${escapeHtml(r.brand || "ArcMarket")}</div>
                <a href="product.html?slug=${encodeURIComponent(r.slug || r._id)}"><h3 class="arc-card-name">${escapeHtml(r.name)}</h3></a>
                <div class="arc-card-price"><span class="price-now">${formatPrice(r.price)}</span></div>
              </div>
            </article>
          `
        )
        .join("");
    }
  }

  function renderReviews(reviews) {
    document.getElementById("rev-count").textContent = reviews.length;
    document.getElementById("rev-summary").textContent = product
      ? `Average ★ ${Number(product.ratingAvg || 0).toFixed(1)} / 5`
      : "";

    const listEl = document.getElementById("reviews-list");
    if (!reviews.length) {
      listEl.innerHTML = `<div style="color:var(--muted); font-size:13px;">No reviews yet. Be the first to review this product!</div>`;
      return;
    }

    listEl.innerHTML = reviews
      .map((r) => {
        const stars = "★".repeat(r.rating) + "☆".repeat(5 - r.rating);
        const canDel = currentUser && (String(r.user) === String(currentUser._id) || currentUser.role === "admin");
        return `
          <div class="review-item">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <div>
                <span style="color:var(--gold); font-size:13px;">${stars}</span>
                <strong style="margin-left:8px; font-size:13px;">${escapeHtml(r.title || r.userName)}</strong>
                ${r.verifiedPurchase ? '<span class="verified-tag">✓ Verified Buyer</span>' : ""}
              </div>
              ${canDel ? `<button class="btn-arc-danger rev-del-btn" data-id="${escapeHtml(r._id)}" style="padding:3px 9px; font-size:10px;">Delete</button>` : ""}
            </div>
            <div style="font-size:11px; color:var(--muted); margin:4px 0 6px;">By ${escapeHtml(r.userName)} · ${formatDate(r.createdAt)}</div>
            <div style="font-size:13px; color:rgba(246,244,238,0.88);">${escapeHtml(r.comment)}</div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".rev-del-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/products/${product._id}/reviews/${btn.dataset.id}`, { method: "DELETE" });
        toast("Review deleted");
        await loadProduct();
      });
    });
  }

  document.getElementById("review-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("rev-error");
    errEl.style.display = "none";

    if (!isLoggedIn) {
      window.location.href = "log.html?redirect=shop.html";
      return;
    }

    const res = await fetch(`/api/products/${product._id}/reviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rating: Number(document.getElementById("rev-rating").value),
        title: document.getElementById("rev-title").value.trim(),
        comment: document.getElementById("rev-comment").value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || "Could not submit review.";
      errEl.style.display = "block";
      return;
    }
    document.getElementById("rev-title").value = "";
    document.getElementById("rev-comment").value = "";
    toast("Review published!");
    await loadProduct();
  });

  await loadProduct();
});
