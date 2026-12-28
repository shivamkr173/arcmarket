document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, formatDate } = window.ArcUtils;
  const ORDER_STATUSES = ["Processing", "Confirmed", "Shipped", "Out for Delivery", "Delivered", "Cancelled"];

  let currentAdminId = "";
  let allUsers = [];
  let allProducts = [];
  let allOrders = [];

  function showToast(msg) {
    const old = document.querySelector(".panel-toast");
    if (old) old.remove();
    const el = document.createElement("div");
    el.className = "panel-toast";
    el.textContent = msg;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => el.remove(), 250);
    }, 2200);
  }

  function statusClass(status) {
    return "badge-" + String(status || "processing").toLowerCase().replace(/\s+/g, "-");
  }

  function switchSection(name) {
    document.querySelectorAll(".panel-nav-item[data-section]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.section === name);
    });
    document.querySelectorAll(".panel-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `section-${name}`);
    });
  }

  document.querySelectorAll(".panel-nav-item[data-section]").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.section));
  });
  document.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.jump));
  });

  // Load current admin
  try {
    const meRes = await fetch("/api/me");
    if (!meRes.ok) {
      window.location.href = "log.html?redirect=admin.html";
      return;
    }
    const { user } = await meRes.json();
    currentAdminId = String(user._id);
    const initials = ((user.firstName?.[0] || "") + (user.lastName?.[0] || "")).toUpperCase() || "AD";
    document.getElementById("nav-initials").textContent = initials;
    document.getElementById("nav-name").textContent = `${user.firstName} ${user.lastName}`.trim();
    document.getElementById("nav-email").textContent = user.email;
    document.getElementById("nav-greeting").textContent = `Admin Control — ${user.firstName}`;
  } catch (err) {
    console.error("Admin user error:", err);
  }

  document.getElementById("signout-btn").addEventListener("click", async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("arcmarket_cart");
    window.location.href = "log.html";
  });

  async function loadAll() {
    try {
      const [ovRes, usersRes, prodRes, ordRes, coupRes, revRes] = await Promise.all([
        fetch("/api/admin/overview"),
        fetch("/api/admin/users"),
        fetch("/api/admin/products"),
        fetch("/api/admin/orders"),
        fetch("/api/admin/coupons"),
        fetch("/api/admin/reviews"),
      ]);

      if (ovRes.ok) {
        const { stats, recentOrders } = await ovRes.json();
        document.getElementById("adm-stat-revenue").textContent = formatPrice(stats.totalRevenue);
        document.getElementById("adm-stat-orders").textContent = stats.totalOrders;
        document.getElementById("adm-stat-orders-sub").textContent = `${stats.pendingOrders} pending · ${stats.deliveredOrders} delivered`;
        document.getElementById("adm-stat-users").textContent = stats.customersCount;
        document.getElementById("adm-stat-users-sub").textContent = `${stats.employeesCount} employees · ${stats.adminsCount} admins`;
        document.getElementById("adm-stat-products").textContent = stats.activeProducts;

        const rBody = document.getElementById("adm-recent-orders-body");
        if (!recentOrders.length) {
          rBody.innerHTML = '<tr><td colspan="5" class="empty-state">No orders yet.</td></tr>';
        } else {
          rBody.innerHTML = recentOrders
            .map(
              (o) => `
                <tr>
                  <td><a href="order.html?id=${escapeHtml(o._id)}" style="color:var(--gold); text-decoration:underline;"><strong>${escapeHtml(o.orderNumber || "#" + o._id.slice(-6).toUpperCase())}</strong></a></td>
                  <td>${escapeHtml(o.user?.firstName || "Customer")} ${escapeHtml(o.user?.lastName || "")}</td>
                  <td>${formatPrice(o.total)}</td>
                  <td><span class="status-badge ${statusClass(o.status)}">${escapeHtml(o.status)}</span></td>
                  <td>${formatDate(o.createdAt)}</td>
                </tr>
              `
            )
            .join("");
        }
      }

      if (usersRes.ok) {
        allUsers = (await usersRes.json()).users || [];
        renderUsers();
      }
      if (prodRes.ok) {
        allProducts = (await prodRes.json()).products || [];
        renderProducts();
      }
      if (ordRes.ok) {
        allOrders = (await ordRes.json()).orders || [];
        renderOrders();
      }
      if (coupRes.ok) {
        renderCoupons((await coupRes.json()).coupons || []);
      }
      if (revRes.ok) {
        renderReviews((await revRes.json()).reviews || []);
      }
    } catch (err) {
      console.error("Admin load error:", err);
      showToast("Failed to load admin data");
    }
  }

  function renderUsers() {
    const q = document.getElementById("adm-user-search").value.trim().toLowerCase();
    const roleFilter = document.getElementById("adm-user-role-filter").value;
    const body = document.getElementById("adm-users-body");

    const filtered = allUsers.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      if (!q) return true;
      return `${u.firstName} ${u.lastName} ${u.email}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No users found.</td></tr>';
      return;
    }

    body.innerHTML = filtered
      .map((u) => {
        const isSelf = String(u._id) === currentAdminId;
        const roleBadge = `badge-role-${u.role || "customer"}`;
        const isActive = u.isActive !== false;
        return `
          <tr>
            <td>${escapeHtml(u.firstName)} ${escapeHtml(u.lastName)} ${isSelf ? '<small style="color:var(--gold)">(You)</small>' : ""}</td>
            <td>${escapeHtml(u.email)}</td>
            <td>${escapeHtml(u.authProvider || "local")}</td>
            <td><span class="status-badge ${roleBadge}">${escapeHtml(u.role || "customer")}</span></td>
            <td><span class="status-badge ${isActive ? "badge-active" : "badge-suspended"}">${isActive ? "Active" : "Suspended"}</span></td>
            <td>
              <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                <select class="panel-select adm-role-select" data-id="${escapeHtml(u._id)}" ${isSelf ? "disabled" : ""}>
                  <option value="customer" ${u.role === "customer" ? "selected" : ""}>customer</option>
                  <option value="employee" ${u.role === "employee" ? "selected" : ""}>employee</option>
                  <option value="admin" ${u.role === "admin" ? "selected" : ""}>admin</option>
                </select>
                ${
                  isSelf
                    ? ""
                    : `<button class="btn-outline-gold adm-save-role" data-id="${escapeHtml(u._id)}">Save Role</button>
                       <button class="${isActive ? "btn-danger-outline" : "btn-outline-gold"} adm-toggle-active" data-id="${escapeHtml(u._id)}" data-active="${isActive ? "false" : "true"}">${isActive ? "Suspend" : "Activate"}</button>`
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    body.querySelectorAll(".adm-save-role").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const role = body.querySelector(`.adm-role-select[data-id="${id}"]`).value;
        const res = await fetch(`/api/admin/users/${id}/role`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        });
        const data = await res.json();
        if (!res.ok) showToast(data.error || "Could not update role");
        else {
          showToast(`Role changed to ${role}`);
          await loadAll();
        }
      });
    });

    body.querySelectorAll(".adm-toggle-active").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const isActive = btn.dataset.active === "true";
        const res = await fetch(`/api/admin/users/${id}/status`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive }),
        });
        const data = await res.json();
        if (!res.ok) showToast(data.error || "Could not update status");
        else {
          showToast(isActive ? "Account activated" : "Account suspended");
          await loadAll();
        }
      });
    });
  }

  function renderProducts() {
    const q = document.getElementById("adm-product-search").value.trim().toLowerCase();
    const body = document.getElementById("adm-products-body");
    const filtered = allProducts.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || (p.category || "").toLowerCase().includes(q)
    );

    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="7" class="empty-state">No products found.</td></tr>';
      return;
    }

    body.innerHTML = filtered
      .map(
        (p) => `
          <tr>
            <td>${escapeHtml(p.name)}</td>
            <td>${escapeHtml(p.category)}</td>
            <td>${formatPrice(p.price)}</td>
            <td>${Number(p.stock)}</td>
            <td>${escapeHtml(p.page || "catalog")}</td>
            <td><span class="status-badge ${p.isActive ? "badge-active" : "badge-suspended"}">${p.isActive ? "Active" : "Hidden"}</span></td>
            <td>
              <div style="display:flex; gap:6px;">
                <button class="btn-outline-gold adm-edit-prod" data-id="${escapeHtml(p._id)}">Edit</button>
                <button class="btn-danger-outline adm-del-prod" data-id="${escapeHtml(p._id)}">Delete</button>
              </div>
            </td>
          </tr>
        `
      )
      .join("");

    body.querySelectorAll(".adm-edit-prod").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prod = allProducts.find((p) => p._id === btn.dataset.id);
        if (prod) openProductModal(prod);
      });
    });

    body.querySelectorAll(".adm-del-prod").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Delete this product from catalog?")) return;
        const res = await fetch(`/api/admin/products/${btn.dataset.id}`, { method: "DELETE" });
        if (res.ok) {
          showToast("Product deleted");
          await loadAll();
        } else {
          showToast("Could not delete product");
        }
      });
    });
  }

  function renderOrders() {
    const statusFilter = document.getElementById("adm-order-status-filter").value;
    const body = document.getElementById("adm-orders-body");
    const filtered = allOrders.filter((o) => !statusFilter || o.status === statusFilter);

    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No orders found.</td></tr>';
      return;
    }

    body.innerHTML = filtered
      .map((o) => {
        const itemsText = (o.items || []).map((i) => `${escapeHtml(i.name)} ×${Number(i.qty)}`).join("<br>");
        const opts = ORDER_STATUSES.map(
          (st) => `<option value="${st}" ${o.status === st ? "selected" : ""}>${st}</option>`
        ).join("");
        return `
          <tr>
            <td><a href="order.html?id=${escapeHtml(o._id)}" style="color:var(--gold); text-decoration:underline;"><strong>${escapeHtml(o.orderNumber || "#" + o._id.slice(-6).toUpperCase())}</strong></a><br><small style="color:var(--text-muted)">${formatDate(o.createdAt)}</small></td>
            <td>${escapeHtml(o.user?.firstName || "Customer")} ${escapeHtml(o.user?.lastName || "")}<br><small style="color:var(--text-muted)">${escapeHtml(o.user?.email || "")}</small></td>
            <td>${itemsText}</td>
            <td>${formatPrice(o.total)}<br><small style="color:var(--text-muted)">${escapeHtml(o.paymentMethod || "COD")} · ${escapeHtml(o.paymentStatus || "Pending")}${o.paymentId ? `<br>${escapeHtml(o.paymentId)}` : ""}</small></td>
            <td><span class="status-badge ${statusClass(o.status)}">${escapeHtml(o.status)}</span></td>
            <td>
              <div style="display:flex; gap:6px;">
                <select class="panel-select adm-ord-select" data-id="${escapeHtml(o._id)}">${opts}</select>
                <button class="btn-gold adm-ord-save" data-id="${escapeHtml(o._id)}">Save</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    body.querySelectorAll(".adm-ord-save").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const status = body.querySelector(`.adm-ord-select[data-id="${id}"]`).value;
        const res = await fetch(`/api/admin/orders/${id}/status`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        if (res.ok) {
          showToast(`Order marked ${status}`);
          await loadAll();
        } else {
          showToast("Failed to update order");
        }
      });
    });
  }

  // User modal
  const userModal = document.getElementById("user-modal-overlay");
  const userErr = document.getElementById("user-modal-error");
  document.getElementById("open-add-user-btn").addEventListener("click", () => {
    userErr.style.display = "none";
    ["um-first", "um-last", "um-email", "um-phone", "um-password"].forEach((id) => (document.getElementById(id).value = ""));
    document.getElementById("um-role").value = "employee";
    userModal.classList.add("show");
  });
  document.getElementById("user-modal-cancel").addEventListener("click", () => userModal.classList.remove("show"));
  userModal.addEventListener("click", (e) => { if (e.target === userModal) userModal.classList.remove("show"); });
  document.getElementById("user-modal-save").addEventListener("click", async () => {
    userErr.style.display = "none";
    const payload = {
      firstName: document.getElementById("um-first").value.trim(),
      lastName: document.getElementById("um-last").value.trim(),
      email: document.getElementById("um-email").value.trim(),
      phone: document.getElementById("um-phone").value.trim(),
      role: document.getElementById("um-role").value,
      password: document.getElementById("um-password").value,
    };
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      userErr.textContent = data.error || "Could not create user.";
      userErr.style.display = "block";
      return;
    }
    userModal.classList.remove("show");
    showToast(`Created ${payload.role} account`);
    await loadAll();
  });

  // Product modal
  const prodModal = document.getElementById("product-modal-overlay");
  const prodErr = document.getElementById("product-modal-error");
  function openProductModal(prod) {
    prodErr.style.display = "none";
    if (prod) {
      document.getElementById("pm-title").textContent = "Edit Product";
      document.getElementById("pm-id").value = prod._id;
      document.getElementById("pm-name").value = prod.name;
      document.getElementById("pm-brand").value = prod.brand || "ArcMarket";
      document.getElementById("pm-price").value = prod.price;
      document.getElementById("pm-mrp").value = prod.mrp || prod.price;
      document.getElementById("pm-stock").value = prod.stock;
      document.getElementById("pm-category").value = prod.category || "";
      document.getElementById("pm-sizes").value = (prod.sizes || []).join(", ");
      document.getElementById("pm-tags").value = (prod.tags || []).join(", ");
      document.getElementById("pm-image").value = prod.image || "image/dress.jpg";
      document.getElementById("pm-desc").value = prod.description || "";
      document.getElementById("pm-page").value = prod.page || "catalog";
      document.getElementById("pm-active").value = String(prod.isActive !== false);
    } else {
      document.getElementById("pm-title").textContent = "Add New Product";
      document.getElementById("pm-id").value = "";
      document.getElementById("pm-name").value = "";
      document.getElementById("pm-brand").value = "ArcMarket";
      document.getElementById("pm-price").value = "";
      document.getElementById("pm-mrp").value = "";
      document.getElementById("pm-stock").value = "25";
      document.getElementById("pm-category").value = "Women";
      document.getElementById("pm-sizes").value = "S, M, L, XL";
      document.getElementById("pm-tags").value = "new";
      document.getElementById("pm-image").value = "image/dress.jpg";
      document.getElementById("pm-desc").value = "";
      document.getElementById("pm-page").value = "catalog";
      document.getElementById("pm-active").value = "true";
    }
    prodModal.classList.add("show");
  }
  document.getElementById("open-add-product-btn").addEventListener("click", () => openProductModal(null));
  document.getElementById("adm-add-product-inline").addEventListener("click", () => openProductModal(null));
  document.getElementById("product-modal-cancel").addEventListener("click", () => prodModal.classList.remove("show"));
  prodModal.addEventListener("click", (e) => { if (e.target === prodModal) prodModal.classList.remove("show"); });
  document.getElementById("product-modal-save").addEventListener("click", async () => {
    prodErr.style.display = "none";
    const id = document.getElementById("pm-id").value;
    const payload = {
      name: document.getElementById("pm-name").value.trim(),
      brand: document.getElementById("pm-brand").value.trim() || "ArcMarket",
      price: Number(document.getElementById("pm-price").value),
      mrp: Number(document.getElementById("pm-mrp").value || document.getElementById("pm-price").value),
      stock: Number(document.getElementById("pm-stock").value),
      category: document.getElementById("pm-category").value.trim() || "Luxury",
      sizes: document.getElementById("pm-sizes").value.trim(),
      tags: document.getElementById("pm-tags").value.trim(),
      image: document.getElementById("pm-image").value.trim() || "image/dress.jpg",
      description: document.getElementById("pm-desc").value.trim(),
      page: document.getElementById("pm-page").value,
      isActive: document.getElementById("pm-active").value === "true",
    };
    const res = await fetch(id ? `/api/admin/products/${id}` : "/api/admin/products", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      prodErr.textContent = data.error || "Could not save product.";
      prodErr.style.display = "block";
      return;
    }
    prodModal.classList.remove("show");
    showToast(id ? "Product updated" : "Product created");
    await loadAll();
  });

  // Coupons render & modal
  function renderCoupons(coupons) {
    const body = document.getElementById("adm-coupons-body");
    if (!body) return;
    if (!coupons.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No coupons created yet.</td></tr>';
      return;
    }
    body.innerHTML = coupons
      .map(
        (c) => `
          <tr>
            <td><strong style="color:var(--gold);">${escapeHtml(c.code)}</strong><br><small style="color:var(--text-muted)">${escapeHtml(c.description || "")}</small></td>
            <td>${c.discountType === "percent" ? `${Number(c.value)}%` : formatPrice(c.value)}</td>
            <td>${formatPrice(c.minOrder || 0)}</td>
            <td>${Number(c.usedCount || 0)}</td>
            <td><span class="status-badge ${c.isActive ? "badge-active" : "badge-suspended"}">${c.isActive ? "Active" : "Paused"}</span></td>
            <td>
              <div style="display:flex; gap:6px;">
                <button class="btn-outline-gold adm-coup-toggle" data-id="${escapeHtml(c._id)}" data-active="${c.isActive ? "false" : "true"}">${c.isActive ? "Pause" : "Activate"}</button>
                <button class="btn-danger-outline adm-coup-del" data-id="${escapeHtml(c._id)}">Delete</button>
              </div>
            </td>
          </tr>
        `
      )
      .join("");

    body.querySelectorAll(".adm-coup-toggle").forEach((b) => {
      b.addEventListener("click", async () => {
        await fetch(`/api/admin/coupons/${b.dataset.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: b.dataset.active === "true" }),
        });
        showToast("Coupon updated");
        await loadAll();
      });
    });
    body.querySelectorAll(".adm-coup-del").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!confirm("Delete this coupon?")) return;
        await fetch(`/api/admin/coupons/${b.dataset.id}`, { method: "DELETE" });
        showToast("Coupon deleted");
        await loadAll();
      });
    });
  }

  const couponModal = document.getElementById("coupon-modal-overlay");
  const couponErr = document.getElementById("coupon-modal-error");
  document.getElementById("open-add-coupon-btn")?.addEventListener("click", () => {
    couponErr.style.display = "none";
    ["cm-code", "cm-value", "cm-min", "cm-desc"].forEach((id) => (document.getElementById(id).value = ""));
    document.getElementById("cm-max").value = "0";
    couponModal.classList.add("show");
  });
  document.getElementById("coupon-modal-cancel")?.addEventListener("click", () => couponModal.classList.remove("show"));
  couponModal?.addEventListener("click", (e) => { if (e.target === couponModal) couponModal.classList.remove("show"); });
  document.getElementById("coupon-modal-save")?.addEventListener("click", async () => {
    couponErr.style.display = "none";
    const res = await fetch("/api/admin/coupons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: document.getElementById("cm-code").value.trim(),
        discountType: document.getElementById("cm-type").value,
        value: Number(document.getElementById("cm-value").value),
        minOrder: Number(document.getElementById("cm-min").value || 0),
        maxDiscount: Number(document.getElementById("cm-max").value || 0),
        description: document.getElementById("cm-desc").value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      couponErr.textContent = data.error || "Could not create coupon.";
      couponErr.style.display = "block";
      return;
    }
    couponModal.classList.remove("show");
    showToast("Coupon created!");
    await loadAll();
  });

  // Reviews moderation
  function renderReviews(reviews) {
    const body = document.getElementById("adm-reviews-body");
    if (!body) return;
    if (!reviews.length) {
      body.innerHTML = '<tr><td colspan="5" class="empty-state">No customer reviews yet.</td></tr>';
      return;
    }
    body.innerHTML = reviews
      .map(
        (r) => `
          <tr>
            <td>${escapeHtml(r.product?.name || "Product")}</td>
            <td>${escapeHtml(r.userName)}</td>
            <td style="color:var(--gold);">${"★".repeat(r.rating)}</td>
            <td>${escapeHtml(r.comment)}</td>
            <td><button class="btn-danger-outline adm-rev-del" data-id="${escapeHtml(r._id)}">Delete</button></td>
          </tr>
        `
      )
      .join("");
    body.querySelectorAll(".adm-rev-del").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!confirm("Delete this review?")) return;
        await fetch(`/api/admin/reviews/${b.dataset.id}`, { method: "DELETE" });
        showToast("Review deleted");
        await loadAll();
      });
    });
  }

  document.getElementById("adm-user-search").addEventListener("input", renderUsers);
  document.getElementById("adm-user-role-filter").addEventListener("change", renderUsers);
  document.getElementById("adm-product-search").addEventListener("input", renderProducts);
  document.getElementById("adm-order-status-filter").addEventListener("change", renderOrders);
  document.getElementById("refresh-btn").addEventListener("click", loadAll);

  await loadAll();
});
