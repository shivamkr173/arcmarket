document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, formatDate } = window.ArcUtils;
  const ORDER_STATUSES = ["Processing", "Confirmed", "Shipped", "Out for Delivery", "Delivered", "Cancelled"];

  let allOrders = [];
  let allProducts = [];
  let allCustomers = [];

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

  // Load current user
  try {
    const meRes = await fetch("/api/me");
    if (!meRes.ok) {
      window.location.href = "log.html?redirect=employee.html";
      return;
    }
    const { user } = await meRes.json();
    const initials = ((user.firstName?.[0] || "") + (user.lastName?.[0] || "")).toUpperCase() || "EM";
    document.getElementById("nav-initials").textContent = initials;
    document.getElementById("nav-name").textContent = `${user.firstName} ${user.lastName}`.trim();
    document.getElementById("nav-email").textContent = user.email;
    document.getElementById("nav-greeting").textContent = `Welcome, ${user.firstName}`;
    if (user.role === "admin") {
      document.getElementById("admin-switch-link").style.display = "flex";
    }
  } catch (err) {
    console.error("Employee user fetch error:", err);
  }

  document.getElementById("signout-btn").addEventListener("click", async () => {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("arcmarket_cart");
    window.location.href = "log.html";
  });

  async function loadAll() {
    try {
      const [ovRes, ordRes, prodRes, custRes] = await Promise.all([
        fetch("/api/employee/overview"),
        fetch("/api/employee/orders"),
        fetch("/api/employee/products"),
        fetch("/api/employee/customers"),
      ]);

      if (ovRes.ok) {
        const ov = await ovRes.json();
        document.getElementById("emp-stat-pending").textContent = ov.stats.pendingOrders;
        document.getElementById("emp-stat-transit").textContent = ov.stats.inTransitOrders;
        document.getElementById("emp-stat-delivered").textContent = ov.stats.deliveredOrders;
        document.getElementById("emp-stat-lowstock").textContent = ov.stats.lowStockCount;

        const lsBody = document.getElementById("emp-lowstock-body");
        if (!ov.lowStockProducts.length) {
          lsBody.innerHTML = '<tr><td colspan="4" class="empty-state">All products are well stocked!</td></tr>';
        } else {
          lsBody.innerHTML = ov.lowStockProducts
            .map(
              (p) => `
                <tr>
                  <td>${escapeHtml(p.name)}</td>
                  <td>${escapeHtml(p.category)}</td>
                  <td>${formatPrice(p.price)}</td>
                  <td><span class="status-badge badge-cancelled">${Number(p.stock)} left</span></td>
                </tr>
              `
            )
            .join("");
        }
      }

      if (ordRes.ok) {
        allOrders = (await ordRes.json()).orders || [];
        renderOrders();
      }
      if (prodRes.ok) {
        allProducts = (await prodRes.json()).products || [];
        renderProducts();
      }
      if (custRes.ok) {
        allCustomers = (await custRes.json()).customers || [];
        renderCustomers();
      }
    } catch (err) {
      console.error("Employee load error:", err);
      showToast("Failed to refresh data");
    }
  }

  function renderOrders() {
    const q = document.getElementById("emp-order-search").value.trim().toLowerCase();
    const statusFilter = document.getElementById("emp-order-status-filter").value;
    const body = document.getElementById("emp-orders-body");

    const filtered = allOrders.filter((o) => {
      if (statusFilter && o.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        o._id,
        o.user?.firstName,
        o.user?.lastName,
        o.user?.email,
        ...(o.items || []).map((i) => i.name),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No matching orders found.</td></tr>';
      return;
    }

    body.innerHTML = filtered
      .map((o) => {
        const itemsText = (o.items || []).map((i) => `${escapeHtml(i.name)} ×${Number(i.qty)}`).join("<br>");
        const customer = `${escapeHtml(o.user?.firstName || "Customer")} ${escapeHtml(o.user?.lastName || "")}`;
        const options = ORDER_STATUSES.map(
          (st) => `<option value="${st}" ${o.status === st ? "selected" : ""}>${st}</option>`
        ).join("");
        return `
          <tr>
            <td><a href="order.html?id=${escapeHtml(o._id)}" style="color:var(--gold); text-decoration:underline;"><strong>${escapeHtml(o.orderNumber || "#" + o._id.slice(-6).toUpperCase())}</strong></a><br><small style="color:var(--text-muted)">${formatDate(o.createdAt)}</small></td>
            <td>${customer}<br><small style="color:var(--text-muted)">${escapeHtml(o.user?.email || "")}</small></td>
            <td>${itemsText}</td>
            <td>${formatPrice(o.total)}<br><small style="color:var(--text-muted)">${escapeHtml(o.paymentMethod || "COD")} · ${escapeHtml(o.paymentStatus || "Pending")}</small></td>
            <td><span class="status-badge ${statusClass(o.status)}">${escapeHtml(o.status)}</span></td>
            <td>
              <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                <select class="panel-select emp-status-select" data-id="${escapeHtml(o._id)}">${options}</select>
                <input type="text" class="panel-input emp-track-input" data-id="${escapeHtml(o._id)}" value="${escapeHtml(o.trackingId || "")}" placeholder="Tracking ID" style="width:120px;">
                <button class="btn-gold emp-save-status" data-id="${escapeHtml(o._id)}">Save</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    body.querySelectorAll(".emp-save-status").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const select = body.querySelector(`.emp-status-select[data-id="${id}"]`);
        const trackInput = body.querySelector(`.emp-track-input[data-id="${id}"]`);
        const status = select.value;
        const trackingId = trackInput ? trackInput.value.trim() : "";
        btn.disabled = true;
        try {
          const res = await fetch(`/api/employee/orders/${id}/status`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status, trackingId }),
          });
          if (!res.ok) {
            const err = await res.json();
            showToast(err.error || "Could not update order");
          } else {
            showToast(`Order updated to ${status}`);
            await loadAll();
          }
        } catch {
          showToast("Network error while updating order");
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function renderProducts() {
    const q = document.getElementById("emp-product-search").value.trim().toLowerCase();
    const body = document.getElementById("emp-products-body");
    const filtered = allProducts.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || (p.category || "").toLowerCase().includes(q)
    );

    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No products found.</td></tr>';
      return;
    }

    body.innerHTML = filtered
      .map(
        (p) => `
          <tr>
            <td>${escapeHtml(p.name)}</td>
            <td>${escapeHtml(p.category)}</td>
            <td>${formatPrice(p.price)}</td>
            <td><input type="number" min="0" class="panel-input emp-stock-input" data-id="${escapeHtml(p._id)}" value="${Number(p.stock)}" style="width:90px;"></td>
            <td><span class="status-badge ${p.isActive ? "badge-active" : "badge-suspended"}">${p.isActive ? "Active" : "Hidden"}</span></td>
            <td><button class="btn-outline-gold emp-save-stock" data-id="${escapeHtml(p._id)}">Update Stock</button></td>
          </tr>
        `
      )
      .join("");

    body.querySelectorAll(".emp-save-stock").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const input = body.querySelector(`.emp-stock-input[data-id="${id}"]`);
        const stock = Number(input.value);
        try {
          const res = await fetch(`/api/employee/products/${id}/stock`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stock }),
          });
          const data = await res.json();
          if (!res.ok) {
            showToast(data.error || "Invalid stock value");
          } else {
            showToast("Stock updated");
            await loadAll();
          }
        } catch {
          showToast("Network error");
        }
      });
    });
  }

  function renderCustomers() {
    const q = document.getElementById("emp-customer-search").value.trim().toLowerCase();
    const body = document.getElementById("emp-customers-body");
    const filtered = allCustomers.filter((c) => {
      if (!q) return true;
      return `${c.firstName} ${c.lastName} ${c.email}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No customers found.</td></tr>';
      return;
    }

    body.innerHTML = filtered
      .map(
        (c) => `
          <tr>
            <td>${escapeHtml(c.firstName)} ${escapeHtml(c.lastName)}</td>
            <td>${escapeHtml(c.email)}</td>
            <td>${escapeHtml(c.phone || "—")}</td>
            <td>${escapeHtml([c.city, c.state].filter(Boolean).join(", ") || "—")}</td>
            <td>${Number(c.orderCount)}</td>
            <td>${formatPrice(c.totalSpent)}</td>
          </tr>
        `
      )
      .join("");
  }

  document.getElementById("emp-order-search").addEventListener("input", renderOrders);
  document.getElementById("emp-order-status-filter").addEventListener("change", renderOrders);
  document.getElementById("emp-product-search").addEventListener("input", renderProducts);
  document.getElementById("emp-customer-search").addEventListener("input", renderCustomers);
  document.getElementById("refresh-btn").addEventListener("click", loadAll);

  await loadAll();
});
