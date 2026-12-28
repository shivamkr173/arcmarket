// ArcMarket - Live Cart, Server Sync, Wishlist, Search & Product Links
document.addEventListener("DOMContentLoaded", function () {
  const esc = window.ArcUtils ? window.ArcUtils.escapeHtml : (v) => String(v ?? "");
  const CART_KEY = "arcmarket_cart";
  const FREE_SHIPPING = 1499;
  let isLoggedIn = false;
  let currentUserRole = "customer";
  let wishlistNames = [];

  function slugify(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120);
  }

  // Turn every product card link on index.html / new.html into a real Product Detail Page link
  document.querySelectorAll(".searchable-card").forEach((card) => {
    const btn = card.querySelector(".add-to-cart");
    if (!btn || !btn.dataset.name) return;
    const url = `product.html?slug=${encodeURIComponent(slugify(btn.dataset.name))}`;

    const parentAnchor = card.closest("a");
    if (parentAnchor && parentAnchor.getAttribute("href") === "") {
      parentAnchor.setAttribute("href", url);
    }
    card.querySelectorAll('a[href=""]').forEach((a) => a.setAttribute("href", url));

    // On new.html, make clicking product image/name open PDP cleanly
    const imgWrap = card.querySelector(".card-img-wrap");
    const titleEl = card.querySelector(".card-name");
    if (titleEl && !titleEl.closest("a")) {
      titleEl.style.cursor = "pointer";
      titleEl.addEventListener("click", () => {
        window.location.href = url;
      });
    }
    if (imgWrap && !imgWrap.closest("a")) {
      imgWrap.style.cursor = "pointer";
      imgWrap.addEventListener("click", (e) => {
        if (e.target.closest(".wishlist-heart, .add-to-cart, .hover-bag")) return;
        window.location.href = url;
      });
    }
  });

  function getCart() {
    try {
      const data = localStorage.getItem(CART_KEY);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  function saveCart(cart, skipSync = false) {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    if (isLoggedIn && !skipSync) {
      fetch("/api/cart/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: cart }),
      }).catch(() => {});
    }
  }

  function formatPrice(num) {
    return "₹" + Number(num || 0).toLocaleString("en-IN");
  }

  function updateCartCount() {
    const cart = getCart();
    const totalQty = cart.reduce((sum, item) => sum + Number(item.qty || 1), 0);
    const countEl = document.getElementById("cart-count");
    if (countEl) {
      countEl.textContent = totalQty;
      countEl.style.display = totalQty > 0 ? "flex" : "none";
    }
  }

  function renderCartDropdown() {
    const cart = getCart();
    const listEl = document.getElementById("cart-items-list");
    const totalEl = document.getElementById("cart-total");
    if (!listEl || !totalEl) return;

    if (cart.length === 0) {
      listEl.innerHTML = '<div class="cart-empty-msg">Your bag is empty</div>';
      totalEl.textContent = formatPrice(0);
      return;
    }

    let total = 0;
    const rowsHtml = cart
      .map((item, index) => {
        total += Number(item.price) * Number(item.qty);
        return `
          <div class="cart-item-row" data-index="${index}">
            <div class="cart-item-info">
              <div class="cart-item-name">${esc(item.name)}</div>
              <div class="cart-item-meta">
                ${item.size && item.size !== "Standard" ? `${esc(item.size)} · ` : ""}
                <button class="cart-qty-btn cart-qty-dec" data-index="${index}" style="background:#222;color:#EDD9A3;border:1px solid #444;border-radius:3px;width:20px;height:20px;line-height:1;cursor:pointer;">−</button>
                <span style="margin:0 4px;">${Number(item.qty)}</span>
                <button class="cart-qty-btn cart-qty-inc" data-index="${index}" style="background:#222;color:#EDD9A3;border:1px solid #444;border-radius:3px;width:20px;height:20px;line-height:1;cursor:pointer;">+</button>
                × ${formatPrice(item.price)}
              </div>
            </div>
            <button class="cart-item-remove" data-index="${index}">Remove</button>
          </div>
        `;
      })
      .join("");

    const shipNote =
      total >= FREE_SHIPPING
        ? '<div style="font-size:11px; color:#4CAF50; padding:6px 0 2px;">✓ Free Express Delivery unlocked!</div>'
        : `<div style="font-size:11px; color:#EDD9A3; padding:6px 0 2px;">Add ${formatPrice(FREE_SHIPPING - total)} more for Free Delivery</div>`;

    listEl.innerHTML = rowsHtml + shipNote;
    totalEl.textContent = formatPrice(total);

    listEl.querySelectorAll(".cart-item-remove").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        const c = getCart();
        c.splice(Number(this.dataset.index), 1);
        saveCart(c);
        updateCartCount();
        renderCartDropdown();
      });
    });

    listEl.querySelectorAll(".cart-qty-dec").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        const idx = Number(this.dataset.index);
        const c = getCart();
        if (c[idx].qty > 1) c[idx].qty -= 1;
        else c.splice(idx, 1);
        saveCart(c);
        updateCartCount();
        renderCartDropdown();
      });
    });

    listEl.querySelectorAll(".cart-qty-inc").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        const idx = Number(this.dataset.index);
        const c = getCart();
        c[idx].qty = Math.min(Number(c[idx].qty || 1) + 1, 50);
        saveCart(c);
        updateCartCount();
        renderCartDropdown();
      });
    });
  }

  function showToast(msg) {
    const existing = document.querySelector(".cart-toast");
    if (existing) existing.remove();
    const toast = document.createElement("div");
    toast.className = "cart-toast";
    toast.textContent = msg;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("show"));
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 300);
    }, 1800);
  }

  function addToCart(name, price, size = "Standard") {
    const cart = getCart();
    const existing = cart.find((item) => item.name === name && (item.size || "Standard") === size);
    if (existing) existing.qty = Math.min(Number(existing.qty) + 1, 50);
    else cart.push({ name, price, size, qty: 1 });
    saveCart(cart);
    updateCartCount();
    renderCartDropdown();
    showToast(`${name} added to bag`);
  }

  // Check auth, sync cart & wishlist on load
  fetch("/api/me")
    .then(async (res) => {
      isLoggedIn = res.ok;
      if (isLoggedIn) {
        const data = await res.json();
        currentUserRole = data.user?.role || "customer";
        const targetPanel = window.ArcUtils
          ? window.ArcUtils.defaultPageForRole(currentUserRole)
          : "dashboard.html";
        const userIconLink = document.querySelector(".user a");
        if (userIconLink) userIconLink.setAttribute("href", targetPanel);

        // Sync local guest bag ↔ MongoDB bag
        const localCart = getCart();
        if (localCart.length > 0) {
          saveCart(localCart);
        } else {
          const cRes = await fetch("/api/cart");
          if (cRes.ok) {
            const cData = await cRes.json();
            if (Array.isArray(cData.cart) && cData.cart.length > 0) {
              saveCart(cData.cart, true);
              updateCartCount();
            }
          }
        }
        loadWishlistState();
      }
    })
    .catch(() => {
      isLoggedIn = false;
    });

  async function loadWishlistState() {
    try {
      const res = await fetch("/api/wishlist");
      if (!res.ok) return;
      const data = await res.json();
      wishlistNames = (data.wishlist || []).map((item) => item.name);

      document.querySelectorAll(".add-to-wishlist").forEach((btn) => {
        if (wishlistNames.includes(btn.dataset.name)) {
          btn.classList.add("in-wishlist");
          btn.textContent = "♥";
        }
      });
      document.querySelectorAll(".wishlist-toggle").forEach((checkbox) => {
        checkbox.checked = wishlistNames.includes(checkbox.dataset.name);
      });
    } catch (err) {
      console.error("Wishlist load error:", err);
    }
  }

  // Wire all ADD TO BAG buttons
  document.querySelectorAll(".add-to-cart").forEach((btn) => {
    btn.addEventListener("click", async function (e) {
      e.preventDefault();
      e.stopPropagation();

      if (!isLoggedIn) {
        try {
          const res = await fetch("/api/me");
          isLoggedIn = res.ok;
        } catch {
          isLoggedIn = false;
        }
      }

      if (!isLoggedIn) {
        const ret = window.location.pathname.replace(/^\/+/, "") || "index.html";
        window.location.href = `log.html?redirect=${encodeURIComponent(ret)}`;
        return;
      }

      addToCart(this.dataset.name || "Product", Number(this.dataset.price) || 0, this.dataset.size || "Standard");
    });
  });

  // Wire heart wishlist buttons (index.html)
  document.querySelectorAll(".add-to-wishlist").forEach((btn) => {
    btn.addEventListener("click", async function (e) {
      e.preventDefault();
      e.stopPropagation();

      if (!isLoggedIn) {
        window.location.href = "log.html?redirect=index.html";
        return;
      }

      const name = this.dataset.name || "Product";
      const price = Number(this.dataset.price) || 0;
      const isSaved = this.classList.contains("in-wishlist");

      try {
        if (isSaved) {
          const res = await fetch("/api/wishlist");
          const data = await res.json();
          const match = (data.wishlist || []).find((item) => item.name === name);
          if (match) await fetch(`/api/wishlist/${match._id}`, { method: "DELETE" });
          this.classList.remove("in-wishlist");
          this.textContent = "♡";
          showToast("Removed from wishlist");
        } else {
          await fetch("/api/wishlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, price }),
          });
          this.classList.add("in-wishlist");
          this.textContent = "♥";
          showToast("Saved to wishlist");
        }
      } catch (err) {
        console.error("Wishlist toggle error:", err);
      }
    });
  });

  // Wire checkbox wishlist toggles (new.html)
  document.querySelectorAll(".wishlist-toggle").forEach((checkbox) => {
    checkbox.addEventListener("change", async function () {
      if (!isLoggedIn) {
        this.checked = false;
        window.location.href = "log.html?redirect=new.html";
        return;
      }

      const name = this.dataset.name || "Product";
      const price = Number(this.dataset.price) || 0;

      try {
        if (this.checked) {
          await fetch("/api/wishlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, price }),
          });
          showToast("Saved to wishlist");
        } else {
          const res = await fetch("/api/wishlist");
          const data = await res.json();
          const match = (data.wishlist || []).find((item) => item.name === name);
          if (match) await fetch(`/api/wishlist/${match._id}`, { method: "DELETE" });
          showToast("Removed from wishlist");
        }
      } catch (err) {
        console.error("Wishlist checkbox error:", err);
      }
    });
  });

  // Checkout button now navigates to full-page checkout.html (coupons, points, payment, address)
  const checkoutBtn = document.querySelector(".cart-checkout-btn");
  if (checkoutBtn) {
    checkoutBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!isLoggedIn) {
        window.location.href = "log.html?redirect=checkout.html";
        return;
      }
      if (getCart().length === 0) {
        showToast("Your bag is empty");
        return;
      }
      window.location.href = "checkout.html";
    });
  }

  // Bag dropdown toggle
  const cartIconBtn = document.getElementById("cart-icon-btn");
  const cartDropdown = document.getElementById("cart-dropdown");
  if (cartIconBtn && cartDropdown) {
    cartIconBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      renderCartDropdown();
      cartDropdown.classList.toggle("show");
    });
    cartDropdown.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => cartDropdown.classList.remove("show"));
  }

  // Search box (live filter + Enter navigates to full DB search in shop.html)
  const searchIconBtn = document.getElementById("search-icon-btn");
  const searchBox = document.getElementById("search-box");
  const searchInput = document.getElementById("search-input");
  if (searchIconBtn && searchBox && searchInput) {
    searchIconBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      searchBox.classList.toggle("show");
      if (searchBox.classList.contains("show")) searchInput.focus();
    });
    searchBox.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => searchBox.classList.remove("show"));
    searchInput.addEventListener("input", function () {
      const query = this.value.trim().toLowerCase();
      document.querySelectorAll(".searchable-card").forEach((card) => {
        const text = card.textContent.toLowerCase();
        card.classList.toggle("search-hidden", query !== "" && !text.includes(query));
      });
    });
    searchInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && this.value.trim()) {
        window.location.href = `shop.html?q=${encodeURIComponent(this.value.trim())}`;
      }
    });
  }

  // Live category filter & sort on new.html
  const newGrid = document.querySelector(".product-grid");
  if (newGrid) {
    const countEl = document.getElementById("items-count");
    const catLinks = document.querySelectorAll("section.c .box a");
    catLinks.forEach((link) => {
      if (link.getAttribute("href") === "index.html") return;
      link.addEventListener("click", function (e) {
        e.preventDefault();
        const cat = this.textContent.trim().toLowerCase();
        document.querySelectorAll("section.c .box").forEach((b) => b.classList.remove("box1"));
        this.closest(".box")?.classList.add("box1");
        let shown = 0;
        newGrid.querySelectorAll(".product-card").forEach((card) => {
          const cardCat = (card.querySelector(".card-category")?.textContent || "").trim().toLowerCase();
          const visible = cat === "all" || cardCat.includes(cat);
          card.style.display = visible ? "" : "none";
          if (visible) shown++;
        });
        if (countEl) countEl.textContent = `Showing ${shown} items`;
      });
    });

    document.querySelectorAll("section.d .dropdown-item").forEach((item) => {
      item.addEventListener("click", function (e) {
        e.preventDefault();
        const label = this.textContent.trim();
        const toggle = document.querySelector("section.d .dropdown-toggle");
        if (toggle) toggle.textContent = label;
        const cards = Array.from(newGrid.querySelectorAll(".product-card"));
        const getPrice = (c) => Number(c.querySelector(".add-to-cart")?.dataset.price || 0);
        const getStars = (c) => ((c.querySelector(".stars")?.textContent || "").match(/★/g) || []).length;
        if (label.includes("Low to High")) cards.sort((a, b) => getPrice(a) - getPrice(b));
        else if (label.includes("High to Low")) cards.sort((a, b) => getPrice(b) - getPrice(a));
        else if (label.includes("Top Rated")) cards.sort((a, b) => getStars(b) - getStars(a));
        cards.forEach((c) => newGrid.appendChild(c));
      });
    });
  }

  // Footer newsletter subscribe feedback
  const newsBtn = document.getElementById("newsletter-btn");
  const newsInput = document.getElementById("newsletter-email");
  if (newsBtn && newsInput) {
    newsBtn.addEventListener("click", (e) => {
      e.preventDefault();
      const email = newsInput.value.trim();
      if (!email || !email.includes("@")) {
        showToast("Please enter a valid email address");
        return;
      }
      newsInput.value = "";
      showToast("Subscribed to ArcMarket drops!");
    });
  }

  updateCartCount();
});
