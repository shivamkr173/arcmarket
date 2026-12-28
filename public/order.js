document.addEventListener("DOMContentLoaded", async function () {
  const { escapeHtml, formatPrice, formatDate, defaultPageForRole } = window.ArcUtils;
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get("id");
  const isNew = params.get("new") === "1";

  if (isNew) {
    document.getElementById("order-success-banner").style.display = "block";
  }

  let currentUser = null;
  try {
    const meRes = await fetch("/api/me");
    if (!meRes.ok) {
      window.location.href = `log.html?redirect=${encodeURIComponent("order.html" + window.location.search)}`;
      return;
    }
    currentUser = (await meRes.json()).user;
    document.getElementById("nav-account-link").setAttribute("href", defaultPageForRole(currentUser.role));
  } catch {}

  if (!orderId) {
    document.getElementById("order-root").innerHTML = `<div class="arc-empty">Order ID missing.</div>`;
    return;
  }

  async function loadOrder() {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}`);
    if (!res.ok) {
      document.getElementById("order-root").innerHTML = `<div class="arc-empty">Order not found or access denied.</div>`;
      return;
    }
    const { order } = await res.json();
    const orderNum = order.orderNumber || `ARC-${order._id.slice(-6).toUpperCase()}`;
    const canCancel =
      currentUser &&
      String(order.user?._id || order.user) === String(currentUser._id) &&
      ["Processing", "Confirmed"].includes(order.status);

    const statusColor =
      order.status === "Delivered"
        ? "var(--success)"
        : order.status === "Cancelled"
        ? "var(--danger)"
        : "var(--gold)";

    document.getElementById("order-root").innerHTML = `
      <div class="arc-panel" style="margin-top:16px;">
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:16px; border-bottom:1px solid var(--border); padding-bottom:16px;">
          <div>
            <div class="pdp-brand">ArcMarket Invoice</div>
            <h2 style="margin:4px 0; font-family:'Playfair Display',Georgia,serif;">Order ${escapeHtml(orderNum)}</h2>
            <div style="font-size:12px; color:var(--muted);">Placed on ${formatDate(order.createdAt, true)}</div>
            ${order.trackingId ? `<div style="font-size:12px; color:var(--gold); margin-top:4px;">Tracking ID: <strong>${escapeHtml(order.trackingId)}</strong></div>` : ""}
          </div>
          <div style="text-align:right;">
            <div style="font-size:12px; color:var(--muted);">ORDER STATUS</div>
            <div style="font-size:18px; font-weight:700; color:${statusColor};">${escapeHtml(order.status)}</div>
            <div style="font-size:12px; color:var(--muted); margin-top:4px;">
              Payment: <strong>${escapeHtml(order.paymentMethod || "COD")}</strong> · ${escapeHtml(order.paymentStatus || "Pending")}
              ${order.paymentMeta?.cardLast4 ? `<br>${escapeHtml(order.paymentMeta.cardBrand || "Card")} •••• ${escapeHtml(order.paymentMeta.cardLast4)}` : ""}
              ${order.paymentMeta?.bankName ? `<br>Bank: ${escapeHtml(order.paymentMeta.bankName)}` : ""}
              ${order.paymentMeta?.upiId && !order.paymentMeta?.bankName ? `<br>UPI: ${escapeHtml(order.paymentMeta.upiId)}` : ""}
              ${order.paymentId ? `<br>Txn ID: <strong style="color:var(--gold);">${escapeHtml(order.paymentId)}</strong>` : ""}
            </div>
          </div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:18px; margin:18px 0;">
          <div>
            <div style="font-size:11px; color:var(--gold); letter-spacing:1px; margin-bottom:6px;">DELIVERY ADDRESS</div>
            <div style="font-size:13px; line-height:1.5;">
              <strong>${escapeHtml(order.shippingAddress?.fullName || "")}</strong><br>
              ${escapeHtml(order.shippingAddress?.line1 || "")}<br>
              ${escapeHtml(order.shippingAddress?.city || "")}, ${escapeHtml(order.shippingAddress?.state || "")} — ${escapeHtml(order.shippingAddress?.pincode || "")}<br>
              Phone: ${escapeHtml(order.shippingAddress?.phone || "")}
            </div>
          </div>
          <div>
            <div style="font-size:11px; color:var(--gold); letter-spacing:1px; margin-bottom:6px;">CUSTOMER</div>
            <div style="font-size:13px; line-height:1.5;">
              ${escapeHtml(order.user?.firstName || "")} ${escapeHtml(order.user?.lastName || "")}<br>
              ${escapeHtml(order.user?.email || "")}
            </div>
          </div>
        </div>

        <h3 style="margin-top:20px;">Items Ordered</h3>
        ${(order.items || [])
          .map(
            (i) => `
              <div class="chk-item">
                <img src="${escapeHtml(i.image || "image/dress.jpg")}" alt="${escapeHtml(i.name)}">
                <div class="chk-item-info">
                  <div style="font-weight:600; font-size:14px;">${escapeHtml(i.name)}</div>
                  <div style="font-size:12px; color:var(--muted);">Size: ${escapeHtml(i.size || "Standard")} · Qty: ${Number(i.qty)} × ${formatPrice(i.price)}</div>
                </div>
                <div style="font-weight:700;">${formatPrice(i.price * i.qty)}</div>
              </div>
            `
          )
          .join("")}

        <div style="max-width:340px; margin-left:auto; margin-top:18px;">
          <div class="chk-summary-row"><span>Subtotal</span><span>${formatPrice(order.subtotal || order.total)}</span></div>
          <div class="chk-summary-row"><span>Shipping</span><span>${order.shippingFee ? formatPrice(order.shippingFee) : "FREE"}</span></div>
          ${order.discount ? `<div class="chk-summary-row" style="color:var(--success);"><span>Coupon (${escapeHtml(order.couponCode || "")})</span><span>-${formatPrice(order.discount)}</span></div>` : ""}
          ${order.pointsUsed ? `<div class="chk-summary-row" style="color:var(--success);"><span>Arc Points Used</span><span>-${formatPrice(order.pointsUsed)}</span></div>` : ""}
          <div class="chk-summary-row chk-summary-total"><span>Total Paid</span><span>${formatPrice(order.total)}</span></div>
          <div style="font-size:11px; color:var(--muted); text-align:right;">Arc Points Earned: +${Number(order.pointsEarned || 0)} pts</div>
        </div>

        <div class="no-print" style="display:flex; gap:10px; justify-content:flex-end; margin-top:22px; flex-wrap:wrap;">
          <a href="shop.html" class="btn-arc-outline">Continue Shopping</a>
          <button class="btn-arc-outline" onclick="window.print()">Print / Save PDF</button>
          ${canCancel ? `<button class="btn-arc-danger" id="cancel-order-btn">Cancel Order</button>` : ""}
        </div>
      </div>

      <div class="arc-panel no-print">
        <h3>Order Timeline</h3>
        <div class="order-timeline">
          ${(order.statusHistory || [])
            .slice()
            .reverse()
            .map(
              (h) => `
                <div class="timeline-step">
                  <div style="font-weight:600; font-size:13px; color:var(--gold);">${escapeHtml(h.status)}</div>
                  <div style="font-size:12px; color:rgba(246,244,238,0.85);">${escapeHtml(h.note || "")}</div>
                  <div style="font-size:11px; color:var(--muted);">${formatDate(h.at, true)}</div>
                </div>
              `
            )
            .join("")}
        </div>
      </div>
    `;

    const cancelBtn = document.getElementById("cancel-order-btn");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", async () => {
        const reason = prompt("Reason for cancellation (optional):", "Changed my mind");
        if (reason === null) return;
        cancelBtn.disabled = true;
        const cRes = await fetch(`/api/orders/${order._id}/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        });
        const cData = await cRes.json();
        if (!cRes.ok) {
          alert(cData.error || "Could not cancel order.");
          cancelBtn.disabled = false;
        } else {
          await loadOrder();
        }
      });
    }
  }

  await loadOrder();
});
