document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, defaultPageForRole } = window.ArcUtils;
  const CART_KEY = "arcmarket_cart";
  const params = new URLSearchParams(window.location.search);

  let isLoggedIn = false;
  let wishlistSet = new Set();

  let state = {
    category: params.get("category") || "all",
    tag: params.get("tag") || "all",
    q: params.get("q") || "",
    minPrice: params.get("minPrice") || "",
    maxPrice: params.get("maxPrice") || "",
    sort: params.get("sort") || "featured",
    inStock: params.get("inStock") === "true",
  };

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
    updateCartBadge();
    if (isLoggedIn) {
      fetch("/api/cart/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: cart }),
      }).catch(() => {});
    }
  }
  function updateCartBadge() {
    const qty = getCart().reduce((s, i) => s + Number(i.qty || 1), 0);
    const el = document.getElementById("nav-cart-count");
    if (el) { el.textContent = qty; el.style.display = qty > 0 ? "flex" : "none"; }
  }

  // Auth & wishlist state
  try {
    const meRes = await fetch("/api/me");
    if (meRes.ok) {
      isLoggedIn = true;
      const { user } = await meRes.json();
      document.getElementById("nav-user-link").setAttribute("href", defaultPageForRole(user.role));
      const wRes = await fetch("/api/wishlist");
      if (wRes.ok) {
        const wData = await wRes.json();
        wishlistSet = new Set((wData.wishlist || []).map((i) => i.name));
      }
    }
  } catch {}
  updateCartBadge();

  function syncUiFromState() {
    document.querySelectorAll("#category-chips .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.category.toLowerCase() === state.category.toLowerCase());
    });
    document.querySelectorAll("#tag-chips .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.tag.toLowerCase() === state.tag.toLowerCase());
    });
    document.getElementById("filter-q").value = state.q;
    document.getElementById("filter-min").value = state.minPrice;
    document.getElementById("filter-max").value = state.maxPrice;
    document.getElementById("filter-sort").value = state.sort;
    document.getElementById("filter-stock").checked = state.inStock;

    const heading =
      state.category !== "all"
        ? `${state.category} Collection`
        : state.tag !== "all"
        ? state.tag === "under999"
          ? "Under ₹999"
          : `${state.tag.charAt(0).toUpperCase() + state.tag.slice(1)} Collection`
        : state.q
        ? `Search: "${state.q}"`
        : "Curated Collection";
    document.getElementById("shop-heading").textContent = heading;
    document.getElementById("breadcrumb-current").textContent = heading;
  }

  async function loadProducts() {
    syncUiFromState();
    const qs = new URLSearchParams();
    if (state.category !== "all") qs.set("category", state.category);
    if (state.tag !== "all") qs.set("tag", state.tag);
    if (state.q) qs.set("q", state.q);
    if (state.minPrice !== "") qs.set("minPrice", state.minPrice);
    if (state.maxPrice !== "") qs.set("maxPrice", state.maxPrice);
    if (state.sort) qs.set("sort", state.sort);
    if (state.inStock) qs.set("inStock", "true");

    history.replaceState(null, "", qs.toString() ? `shop.html?${qs.toString()}` : "shop.html");

    const grid = document.getElementById("shop-grid");
    try {
      const res = await fetch(`/api/products?${qs.toString()}`);
      const data = await res.json();
      const products = data.products || [];
      document.getElementById("shop-count").textContent = `${products.length} product(s)`;

      if (!products.length) {
        grid.innerHTML = `<div class="arc-empty" style="grid-column:1/-1;">No products matched your filters. Try resetting filters.</div>`;
        return;
      }

      grid.innerHTML = products
        .map((p) => {
          const disc = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
          const badge = p.badge || (disc > 0 ? `-${disc}%` : "");
          const wished = wishlistSet.has(p.name);
          const slugUrl = `product.html?slug=${encodeURIComponent(p.slug || p._id)}`;
          const outOfStock = p.stock <= 0;
          return `
            <article class="arc-card">
              <div class="arc-card-img">
                ${badge ? `<span class="arc-card-badge">${escapeHtml(badge)}</span>` : ""}
                <button class="arc-card-wish" data-name="${escapeHtml(p.name)}" data-price="${Number(p.price)}" title="Wishlist">${wished ? "♥" : "♡"}</button>
                <a href="${slugUrl}" style="display:flex; width:100%; height:100%; align-items:center; justify-content:center;">
                  <img src="${escapeHtml(p.image || "image/dress.jpg")}" alt="${escapeHtml(p.name)}">
                </a>
              </div>
              <div class="arc-card-body">
                <div class="arc-card-brand">${escapeHtml(p.brand || "ArcMarket")}</div>
                <a href="${slugUrl}"><h3 class="arc-card-name">${escapeHtml(p.name)}</h3></a>
                <div class="arc-card-meta">
                  <span style="color:var(--gold);">★ ${Number(p.ratingAvg || 4.5).toFixed(1)}</span>
                  <span>(${Number(p.ratingCount || 0)})</span>
                  <span>·</span>
                  <span style="color:${outOfStock ? "var(--danger)" : p.stock <= 5 ? "var(--warning)" : "var(--success)"};">
                    ${outOfStock ? "Out of stock" : p.stock <= 5 ? `Only ${p.stock} left` : "In stock"}
                  </span>
                </div>
                <div class="arc-card-price">
                  <span class="price-now">${formatPrice(p.price)}</span>
                  ${disc > 0 ? `<span class="price-mrp">${formatPrice(p.mrp)}</span><span class="price-off">${disc}% off</span>` : ""}
                </div>
                <div class="arc-card-actions">
                  <button class="btn-arc-gold shop-add-btn" style="flex:1;"
                    data-id="${escapeHtml(p._id)}"
                    data-name="${escapeHtml(p.name)}"
                    data-price="${Number(p.price)}"
                    data-size="${escapeHtml((p.sizes && p.sizes[0]) || "Standard")}"
                    data-image="${escapeHtml(p.image || "image/dress.jpg")}"
                    ${outOfStock ? "disabled" : ""}>
                    ${outOfStock ? "Out of Stock" : "Add to Bag"}
                  </button>
                  <a href="${slugUrl}" class="btn-arc-outline">View</a>
                </div>
              </div>
            </article>
          `;
        })
        .join("");

      grid.querySelectorAll(".shop-add-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!isLoggedIn) {
            window.location.href = `log.html?redirect=${encodeURIComponent(window.location.pathname.slice(1) + window.location.search)}`;
            return;
          }
          const cart = getCart();
          const name = btn.dataset.name;
          const size = btn.dataset.size || "Standard";
          const existing = cart.find((i) => i.name === name && (i.size || "Standard") === size);
          if (existing) existing.qty = Math.min(existing.qty + 1, 50);
          else cart.push({
            productId: btn.dataset.id,
            name,
            price: Number(btn.dataset.price),
            size,
            qty: 1,
            image: btn.dataset.image,
          });
          saveCart(cart);
          toast(`Added ${name} to bag`);
        });
      });

      grid.querySelectorAll(".arc-card-wish").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!isLoggedIn) {
            window.location.href = "log.html?redirect=shop.html";
            return;
          }
          const name = btn.dataset.name;
          const price = Number(btn.dataset.price);
          if (wishlistSet.has(name)) {
            const wRes = await fetch("/api/wishlist");
            const wData = await wRes.json();
            const match = (wData.wishlist || []).find((i) => i.name === name);
            if (match) await fetch(`/api/wishlist/${match._id}`, { method: "DELETE" });
            wishlistSet.delete(name);
            btn.textContent = "♡";
            toast("Removed from wishlist");
          } else {
            await fetch("/api/wishlist", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name, price }),
            });
            wishlistSet.add(name);
            btn.textContent = "♥";
            toast("Saved to wishlist");
          }
        });
      });
    } catch {
      grid.innerHTML = `<div class="arc-empty" style="grid-column:1/-1;">Failed to load products. Please refresh.</div>`;
    }
  }

  document.querySelectorAll("#category-chips .chip").forEach((chip) => {
    chip.addEventListener("click", () => { state.category = chip.dataset.category; loadProducts(); });
  });
  document.querySelectorAll("#tag-chips .chip").forEach((chip) => {
    chip.addEventListener("click", () => { state.tag = chip.dataset.tag; loadProducts(); });
  });
  document.getElementById("filter-apply").addEventListener("click", () => {
    state.q = document.getElementById("filter-q").value.trim();
    state.minPrice = document.getElementById("filter-min").value;
    state.maxPrice = document.getElementById("filter-max").value;
    state.sort = document.getElementById("filter-sort").value;
    state.inStock = document.getElementById("filter-stock").checked;
    loadProducts();
  });
  document.getElementById("filter-sort").addEventListener("change", () => {
    state.sort = document.getElementById("filter-sort").value;
    loadProducts();
  });
  document.getElementById("filter-stock").addEventListener("change", () => {
    state.inStock = document.getElementById("filter-stock").checked;
    loadProducts();
  });
  document.getElementById("filter-q").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("filter-apply").click();
  });
  document.getElementById("filter-reset").addEventListener("click", () => {
    state = { category: "all", tag: "all", q: "", minPrice: "", maxPrice: "", sort: "featured", inStock: false };
    loadProducts();
  });

  await loadProducts();
});
