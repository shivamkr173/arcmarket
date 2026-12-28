// ArcMarket - Add to Cart functionality
// Cart data localStorage me store hota hai, taaki page refresh/reload hone par bhi cart items safe rahein.

document.addEventListener("DOMContentLoaded", function () {
  const esc = window.ArcUtils ? window.ArcUtils.escapeHtml : (v) => String(v ?? "");
  const CART_KEY = "arcmarket_cart";
  let isLoggedIn = false; // page load ke time backend se pata karenge
  let currentUserRole = "customer";
  let wishlistNames = []; // current user ki wishlist me kaunse product names hain

  // page load hote hi check karo user login hai ya nahi
  // (taaki "user" icon, add-to-cart aur wishlist teeno ko pata ho)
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
        if (userIconLink) {
          userIconLink.setAttribute("href", targetPanel);
        }
        loadWishlistState();
      }
    })
    .catch(() => {
      isLoggedIn = false;
    });

  // backend se wishlist mangwao aur jo products already wishlist me hai
  // unke heart icon ko "filled" dikhao
  async function loadWishlistState() {
    try {
      const res = await fetch("/api/wishlist");
      if (!res.ok) return;
      const data = await res.json();
      wishlistNames = data.wishlist.map((item) => item.name);

      // index.html wale heart-icon (♡) buttons
      document.querySelectorAll(".add-to-wishlist").forEach((btn) => {
        if (wishlistNames.includes(btn.dataset.name)) {
          btn.classList.add("in-wishlist");
          btn.textContent = "♥";
        }
      });

      // new.html wale checkbox-style wishlist toggles
      document.querySelectorAll(".wishlist-toggle").forEach((checkbox) => {
        checkbox.checked = wishlistNames.includes(checkbox.dataset.name);
      });
    } catch (err) {
      console.error("Wishlist load error:", err);
    }
  }

  // localStorage se cart uthao (agar pehle se kuch hai to)
  function getCart() {
    const data = localStorage.getItem(CART_KEY);
    return data ? JSON.parse(data) : [];
  }

  // cart ko localStorage me wapas save karo
  function saveCart(cart) {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
  }

  // number ko ₹1,234 jaise Indian format me dikhane ke liye
  function formatPrice(num) {
    return "₹" + Number(num).toLocaleString("en-IN");
  }

  // bag icon ke paas jo count number dikhta hai, use update karo
  function updateCartCount() {
    const cart = getCart();
    const totalQty = cart.reduce((sum, item) => sum + item.qty, 0);
    const countEl = document.getElementById("cart-count");
    if (countEl) {
      countEl.textContent = totalQty;
      countEl.style.display = totalQty > 0 ? "flex" : "none";
    }
  }

  // dropdown ke andar cart items ki list aur total render karo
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
    listEl.innerHTML = cart
      .map((item, index) => {
        total += item.price * item.qty;
        return `
          <div class="cart-item-row" data-index="${index}">
            <div class="cart-item-info">
              <div class="cart-item-name">${esc(item.name)}</div>
              <div class="cart-item-meta">Qty: ${Number(item.qty)} × ${formatPrice(item.price)}</div>
            </div>
            <button class="cart-item-remove" data-index="${index}">Remove</button>
          </div>
        `;
      })
      .join("");

    totalEl.textContent = formatPrice(total);

    // har "Remove" button pe click listener lagao
    listEl.querySelectorAll(".cart-item-remove").forEach((btn) => {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        const idx = Number(this.dataset.index);
        removeFromCart(idx);
      });
    });
  }

  // "Added to cart" wala chhota toast message dikhane ke liye
  function showToast(name) {
    const existing = document.querySelector(".cart-toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.className = "cart-toast";
    toast.textContent = `${name} added to bag`;
    document.body.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add("show"));
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 300);
    }, 1800);
  }

  // item ko cart me add karo (agar already hai to quantity +1)
  function addToCart(name, price) {
    const cart = getCart();
    const existing = cart.find((item) => item.name === name);
    if (existing) {
      existing.qty += 1;
    } else {
      cart.push({ name, price, qty: 1 });
    }
    saveCart(cart);
    updateCartCount();
    renderCartDropdown();
    showToast(name);
  }

  // cart se ek item hata do (index ke basis pe)
  function removeFromCart(index) {
    const cart = getCart();
    cart.splice(index, 1);
    saveCart(cart);
    updateCartCount();
    renderCartDropdown();
  }

  // sabhi "ADD TO BAG" buttons pe click listener lagao
  document.querySelectorAll(".add-to-cart").forEach((btn) => {
    btn.addEventListener("click", async function (e) {
      e.preventDefault();   // taaki page reload / navigate na ho
      e.stopPropagation();  // taaki upar wala <a> (jo poore card ko wrap karta hai) navigate na kare

      // add to cart se pehle login check karo (agar page-load wala check abhi tak complete nahi hua,
      // ek dobara /api/me check kar lo taaki galti se bina login item add na ho)
      let loggedIn = isLoggedIn;
      try {
        const res = await fetch("/api/me");
        loggedIn = res.ok;
      } catch (err) {
        loggedIn = false;
      }

      if (!loggedIn) {
        // login nahi hai - login page pe bhej do, login ke baad wapas index.html pe aa jayega
        window.location.href = "log.html?redirect=index.html";
        return;
      }

      const name = this.dataset.name || "Product";
      const price = Number(this.dataset.price) || 0;
      addToCart(name, price);
    });
  });

  // sabhi "♡" wishlist buttons pe click listener lagao
  document.querySelectorAll(".add-to-wishlist").forEach((btn) => {
    btn.addEventListener("click", async function (e) {
      e.preventDefault();
      e.stopPropagation();

      let loggedIn = isLoggedIn;
      try {
        const res = await fetch("/api/me");
        loggedIn = res.ok;
      } catch (err) {
        loggedIn = false;
      }

      if (!loggedIn) {
        window.location.href = "log.html?redirect=index.html";
        return;
      }

      const name = this.dataset.name || "Product";
      const price = Number(this.dataset.price) || 0;
      const isSaved = this.classList.contains("in-wishlist");

      try {
        if (isSaved) {
          // pehle se wishlist me hai - hatana hai. Uske liye item ki _id chahiye,
          // jo humne save nahi ki, isliye fresh list mangwa ke uska _id dhoondte hain
          const res = await fetch("/api/wishlist");
          const data = await res.json();
          const match = data.wishlist.find((item) => item.name === name);
          if (match) {
            await fetch(`/api/wishlist/${match._id}`, { method: "DELETE" });
          }
          this.classList.remove("in-wishlist");
          this.textContent = "♡";
        } else {
          await fetch("/api/wishlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, price }),
          });
          this.classList.add("in-wishlist");
          this.textContent = "♥";
        }
      } catch (err) {
        console.error("Wishlist toggle error:", err);
      }
    });
  });

  // new.html ke checkbox-style wishlist toggles (♡ button ki jagah checkbox hai)
  document.querySelectorAll(".wishlist-toggle").forEach((checkbox) => {
    checkbox.addEventListener("change", async function (e) {
      let loggedIn = isLoggedIn;
      try {
        const res = await fetch("/api/me");
        loggedIn = res.ok;
      } catch (err) {
        loggedIn = false;
      }

      if (!loggedIn) {
        // checkbox ko wapas uncheck kar do jab tak login nahi ho jata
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
        } else {
          const res = await fetch("/api/wishlist");
          const data = await res.json();
          const match = data.wishlist.find((item) => item.name === name);
          if (match) {
            await fetch(`/api/wishlist/${match._id}`, { method: "DELETE" });
          }
        }
      } catch (err) {
        console.error("Wishlist checkbox toggle error:", err);
      }
    });
  });

  // "Checkout" button - address select/add karwa ke real order banata hai
  const checkoutBtn = document.querySelector(".cart-checkout-btn");
  if (checkoutBtn) {
    checkoutBtn.addEventListener("click", async function (e) {
      e.preventDefault();
      e.stopPropagation();

      const cart = getCart();
      if (cart.length === 0) {
        return; // khaali cart, kuch mat karo
      }

      await openCheckoutModal(cart);
    });
  }

  // Checkout modal banata hai: cart summary + saved addresses + naya address form
  async function openCheckoutModal(cart) {
    const total = cart.reduce((sum, item) => sum + item.price * item.qty, 0);

    // pehle se saved addresses mangwao
    let addresses = [];
    try {
      const res = await fetch("/api/addresses");
      if (res.ok) {
        const data = await res.json();
        addresses = data.addresses || [];
      }
    } catch (err) {
      console.error("Addresses fetch error:", err);
    }

    // purana modal agar khula reh gaya ho to hata do
    const existingModal = document.querySelector(".checkout-modal-overlay");
    if (existingModal) existingModal.remove();

    const overlay = document.createElement("div");
    overlay.className = "checkout-modal-overlay";

    const itemsHtml = cart
      .map(
        (item) => `
          <div class="checkout-summary-row">
            <span>${esc(item.name)} × ${Number(item.qty)}</span>
            <span>${formatPrice(item.price * item.qty)}</span>
          </div>
        `
      )
      .join("");

    const addressOptionsHtml = addresses
      .map(
        (addr, idx) => `
          <label class="checkout-address-option ${idx === 0 ? "selected" : ""}">
            <input type="radio" name="checkout-address" value="${esc(addr._id)}" ${idx === 0 ? "checked" : ""}>
            <span>
              <strong>${esc(addr.fullName)}</strong> (${esc(addr.label || "Home")})<br>
              ${esc(addr.line1)}, ${esc(addr.city)}, ${esc(addr.state)} — ${esc(addr.pincode)}<br>
              ${esc(addr.phone)}
            </span>
          </label>
        `
      )
      .join("");

    overlay.innerHTML = `
      <div class="checkout-modal">
        <h3>Checkout</h3>
        <div class="checkout-sub">Confirm your order details</div>

        <div class="checkout-summary">
          ${itemsHtml}
          <div class="checkout-summary-row checkout-summary-total">
            <span>Total</span>
            <span>${formatPrice(total)}</span>
          </div>
        </div>

        <div class="checkout-section-title">Delivery Address</div>
        <div id="checkout-address-list">
          ${addressOptionsHtml || '<div style="font-size:12px; color:#888;">Koi saved address nahi hai.</div>'}
        </div>
        <span class="checkout-new-address-toggle" id="checkout-new-address-toggle">+ Add a new address</span>

        <div class="checkout-new-address-form ${addresses.length === 0 ? "show" : ""}" id="checkout-new-address-form">
          <input type="text" id="checkout-fullname" placeholder="Full Name">
          <input type="text" id="checkout-phone" placeholder="Phone Number">
          <input type="text" id="checkout-line1" placeholder="Address Line">
          <div class="row2">
            <input type="text" id="checkout-city" placeholder="City">
            <input type="text" id="checkout-state" placeholder="State">
          </div>
          <input type="text" id="checkout-pincode" placeholder="Pincode">
        </div>

        <div class="checkout-error" id="checkout-error"></div>

        <div class="checkout-modal-footer">
          <button class="checkout-cancel-btn" id="checkout-cancel-btn">Cancel</button>
          <button class="checkout-place-btn" id="checkout-place-btn">Place Order</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    // address radio select hone par visually highlight karo
    overlay.querySelectorAll(".checkout-address-option").forEach((opt) => {
      opt.addEventListener("click", function () {
        overlay.querySelectorAll(".checkout-address-option").forEach((o) => o.classList.remove("selected"));
        this.classList.add("selected");
        this.querySelector("input").checked = true;
      });
    });

    // "+ Add a new address" toggle
    const newAddressToggle = overlay.querySelector("#checkout-new-address-toggle");
    const newAddressForm = overlay.querySelector("#checkout-new-address-form");
    newAddressToggle.addEventListener("click", function () {
      newAddressForm.classList.toggle("show");
    });

    // Cancel button
    overlay.querySelector("#checkout-cancel-btn").addEventListener("click", function () {
      overlay.remove();
    });
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) overlay.remove();
    });

    // Place Order button
    overlay.querySelector("#checkout-place-btn").addEventListener("click", async function () {
      const errorEl = overlay.querySelector("#checkout-error");
      errorEl.style.display = "none";

      let shippingAddress = null;

      // pehle check karo koi saved address selected hai ya nahi
      const selectedRadio = overlay.querySelector('input[name="checkout-address"]:checked');
      const newFormVisible = newAddressForm.classList.contains("show");

      if (newFormVisible) {
        const fullName = overlay.querySelector("#checkout-fullname").value.trim();
        const phone = overlay.querySelector("#checkout-phone").value.trim();
        const line1 = overlay.querySelector("#checkout-line1").value.trim();
        const city = overlay.querySelector("#checkout-city").value.trim();
        const state = overlay.querySelector("#checkout-state").value.trim();
        const pincode = overlay.querySelector("#checkout-pincode").value.trim();

        if (!fullName || !phone || !line1 || !city || !state || !pincode) {
          errorEl.textContent = "Naya address bharte waqt saari fields zaroori hain.";
          errorEl.style.display = "block";
          return;
        }

        shippingAddress = { fullName, phone, line1, city, state, pincode };

        // isse future ke liye saved address me bhi daal do (dashboard pe bhi dikhega)
        try {
          await fetch("/api/addresses", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(shippingAddress),
          });
        } catch (err) {
          console.error("Save new address error:", err);
        }
      } else if (selectedRadio) {
        const addr = addresses.find((a) => a._id === selectedRadio.value);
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
        errorEl.textContent = "Delivery address select karo ya naya add karo.";
        errorEl.style.display = "block";
        return;
      }

      const placeBtn = overlay.querySelector("#checkout-place-btn");
      placeBtn.textContent = "Placing order...";
      placeBtn.disabled = true;

      try {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: cart, shippingAddress }),
        });

        if (!res.ok) {
          const data = await res.json();
          errorEl.textContent = data.error || "Order place nahi ho paaya.";
          errorEl.style.display = "block";
          placeBtn.textContent = "Place Order";
          placeBtn.disabled = false;
          return;
        }

        // order ban gaya - cart khali karo, modal band karo, dashboard pe bhej do
        localStorage.removeItem(CART_KEY);
        updateCartCount();
        overlay.remove();
        showToast("Order placed! Redirecting");
        setTimeout(() => {
          window.location.href = window.ArcUtils
            ? window.ArcUtils.defaultPageForRole(currentUserRole)
            : "dashboard.html";
        }, 1200);
      } catch (err) {
        errorEl.textContent = "Server se connect nahi ho paaya. Dubara try karo.";
        errorEl.style.display = "block";
        placeBtn.textContent = "Place Order";
        placeBtn.disabled = false;
      }
    });
  }

  // bag icon pe click karne se dropdown open/close ho
  const cartIconBtn = document.getElementById("cart-icon-btn");
  const cartDropdown = document.getElementById("cart-dropdown");

  if (cartIconBtn && cartDropdown) {
    cartIconBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      renderCartDropdown();
      cartDropdown.classList.toggle("show");
    });

    // dropdown ke andar click karne se wo band na ho
    cartDropdown.addEventListener("click", function (e) {
      e.stopPropagation();
    });

    // dropdown ke bahar kahin bhi click karne se wo band ho jaye
    document.addEventListener("click", function () {
      cartDropdown.classList.remove("show");
    });
  }

  // page load hote hi count sahi dikhana chahiye
  updateCartCount();

  // ---------------------------------------------------------
  // SEARCH BOX - search icon pe click karke khulta hai, type karte hi
  // products filter ho jate hain (jo bhi is page pe "searchable-card" hai unme se)
  // ---------------------------------------------------------
  const searchIconBtn = document.getElementById("search-icon-btn");
  const searchBox = document.getElementById("search-box");
  const searchInput = document.getElementById("search-input");

  if (searchIconBtn && searchBox && searchInput) {
    searchIconBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      searchBox.classList.toggle("show");
      if (searchBox.classList.contains("show")) {
        searchInput.focus();
      }
    });

    searchBox.addEventListener("click", function (e) {
      e.stopPropagation();
    });

    document.addEventListener("click", function () {
      searchBox.classList.remove("show");
    });

    searchInput.addEventListener("input", function () {
      const query = this.value.trim().toLowerCase();
      const cards = document.querySelectorAll(".searchable-card");

      cards.forEach((card) => {
        const text = card.textContent.toLowerCase();
        if (query === "" || text.includes(query)) {
          card.classList.remove("search-hidden");
        } else {
          card.classList.add("search-hidden");
        }
      });
    });
  }
});
