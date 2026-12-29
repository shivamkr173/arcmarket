const nodemailer = require("nodemailer");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseFromAddress(rawFrom, fallbackEmail, fallbackName = "ArcMarket") {
  const raw = String(rawFrom || "").trim();
  const match = raw.match(/^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/);
  if (match) {
    return {
      name: (match[1] || fallbackName).trim(),
      email: match[2].trim(),
    };
  }
  if (raw && raw.includes("@")) {
    return { name: fallbackName, email: raw };
  }
  return { name: fallbackName, email: fallbackEmail || "" };
}

function isAppsScriptConfigured() {
  return Boolean(process.env.APPS_SCRIPT_EMAIL_URL && process.env.APPS_SCRIPT_EMAIL_SECRET);
}

function isResendConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

function isBrevoConfigured() {
  return Boolean(process.env.BREVO_API_KEY && (process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER || process.env.BUSINESS_EMAIL));
}

function isRawSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getEmailProvider() {
  if (isAppsScriptConfigured()) return "apps_script";
  if (isResendConfigured()) return "resend";
  if (isBrevoConfigured()) return "brevo";
  if (isRawSmtpConfigured()) return "smtp";
  return null;
}

// Kept named isSmtpConfigured for backward compatibility across routes
function isEmailConfigured() {
  return getEmailProvider() !== null;
}

async function sendViaAppsScript({ to, subject, text, html }) {
  const url = String(process.env.APPS_SCRIPT_EMAIL_URL || "").trim();
  const secret = String(process.env.APPS_SCRIPT_EMAIL_SECRET || "").trim();
  const senderName = process.env.EMAIL_FROM_NAME || process.env.BUSINESS_NAME || "ArcMarket";

  const res = await fetch(url, {
    method: "POST",
    redirect: "follow",
    headers: {
      "Content-Type": "text/plain;charset=utf-8",
    },
    body: JSON.stringify({ secret, to, name: senderName, subject, text, html }),
  });

  const rawText = await res.text().catch(() => "");
  if (!res.ok) {
    console.error("Apps Script email HTTP error:", res.status, rawText.slice(0, 300));
    return { sent: false, reason: "apps_script_failed" };
  }

  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    console.error(
      "Apps Script email error: non-JSON response (make sure Web App access is set to 'Anyone').",
      rawText.slice(0, 200)
    );
    return { sent: false, reason: "apps_script_bad_response" };
  }

  if (!data || data.ok !== true) {
    console.error("Apps Script email rejected:", data?.error || rawText.slice(0, 200));
    return { sent: false, reason: data?.error || "apps_script_rejected" };
  }

  return { sent: true, provider: "apps_script" };
}

async function sendViaResend({ to, subject, text, html }) {
  const from =
    process.env.EMAIL_FROM ||
    process.env.SMTP_FROM ||
    "ArcMarket <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error("Resend email error:", res.status, errText.slice(0, 300));
    return { sent: false, reason: "resend_failed" };
  }
  return { sent: true, provider: "resend" };
}

async function sendViaBrevo({ to, name, subject, text, html }) {
  const senderEmail =
    process.env.EMAIL_FROM ||
    process.env.SMTP_FROM ||
    process.env.SMTP_USER ||
    process.env.BUSINESS_EMAIL;
  const sender = parseFromAddress(
    senderEmail,
    senderEmail,
    process.env.EMAIL_FROM_NAME || process.env.BUSINESS_NAME || "ArcMarket"
  );

  if (!sender.email) {
    console.error("Brevo email error: sender email missing (set EMAIL_FROM).");
    return { sent: false, reason: "brevo_sender_missing" };
  }

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": process.env.BREVO_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender,
      to: [{ email: to, name: name || undefined }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error("Brevo email error:", res.status, errText.slice(0, 300));
    return { sent: false, reason: "brevo_failed" };
  }
  return { sent: true, provider: "brevo" };
}

async function sendViaSmtp({ to, subject, text, html }) {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const from = process.env.EMAIL_FROM || process.env.SMTP_FROM || `"ArcMarket" <${process.env.SMTP_USER}>`;
  await transporter.sendMail({ from, to, subject, text, html });
  return { sent: true, provider: "smtp" };
}

async function sendEmail({ to, name, subject, text, html }) {
  const provider = getEmailProvider();
  if (!provider) return { sent: false, reason: "email_not_configured" };

  try {
    if (provider === "apps_script") return await sendViaAppsScript({ to, subject, text, html });
    if (provider === "resend") return await sendViaResend({ to, subject, text, html });
    if (provider === "brevo") return await sendViaBrevo({ to, name, subject, text, html });
    return await sendViaSmtp({ to, subject, text, html });
  } catch (err) {
    console.error(`Email send failed (${provider}):`, err.message);
    return { sent: false, reason: "provider_exception" };
  }
}

async function sendPasswordResetEmail({ to, name, resetUrl }) {
  const safeName = escapeHtml(name || "there");
  const safeUrl = escapeHtml(resetUrl);

  return sendEmail({
    to,
    name: name || "Customer",
    subject: "Reset your ArcMarket password",
    text: `Hi ${name || "there"},\n\nUse this link to reset your ArcMarket password (valid for 15 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `
      <div style="font-family: 'Georgia', serif; background:#0d0d0d; color:#f5f5f5; padding:32px; border-radius:10px; max-width:520px; margin:auto; border:1px solid rgba(237,217,163,0.25);">
        <h2 style="color:#EDD9A3; margin-top:0;">ArcMarket</h2>
        <p>Hi ${safeName},</p>
        <p>We received a request to reset your password. This link expires in <strong>15 minutes</strong>.</p>
        <p style="margin:24px 0;">
          <a href="${safeUrl}" style="background:#EDD9A3; color:#0d0d0d; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold; display:inline-block;">Reset Password</a>
        </p>
        <p style="font-size:12px; color:#aaa;">If you didn't request this, you can safely ignore this email.</p>
      </div>
    `,
  });
}

async function sendOtpEmail({ to, name, otp, purpose = "verification" }) {
  const safeName = escapeHtml(name || "there");
  const safePurpose = escapeHtml(purpose);
  const safeOtp = escapeHtml(otp);

  return sendEmail({
    to,
    name: name || "Customer",
    subject: `ArcMarket OTP: ${otp}`,
    text: `Hi ${name || "there"},\n\nYour 6-digit ArcMarket ${purpose} OTP is: ${otp}\nThis code expires in 10 minutes.\n\nIf you did not request this code, secure your account immediately.`,
    html: `
      <div style="font-family: 'Georgia', serif; background:#0d0d0d; color:#f5f5f5; padding:28px; border-radius:10px; max-width:480px; margin:auto; border:1px solid rgba(237,217,163,0.25);">
        <h2 style="color:#EDD9A3; margin-top:0;">ArcMarket Security</h2>
        <p>Hi ${safeName},</p>
        <p>Use this one-time verification code for <strong>${safePurpose}</strong>:</p>
        <div style="margin:20px 0; padding:14px; background:#1c1a16; border:1px dashed #EDD9A3; border-radius:8px; text-align:center; font-size:28px; letter-spacing:8px; color:#EDD9A3; font-weight:bold;">${safeOtp}</div>
        <p style="font-size:12px; color:#aaa;">Valid for 10 minutes. Never share this OTP with anyone.</p>
      </div>
    `,
  });
}

function formatInr(amount) {
  return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
}

function getOrderNumber(order) {
  return order?.orderNumber || `ARC-${String(order?._id || "").slice(-6).toUpperCase()}`;
}

function emailShell({ heading, bodyHtml }) {
  return `
    <div style="font-family: 'Georgia', serif; background:#0d0d0d; color:#f5f5f5; padding:32px 24px; border-radius:10px; max-width:560px; margin:auto; border:1px solid rgba(237,217,163,0.28);">
      <div style="border-bottom:1px solid rgba(237,217,163,0.18); padding-bottom:14px; margin-bottom:20px;">
        <h2 style="color:#EDD9A3; margin:0; letter-spacing:1px;">ArcMarket</h2>
        <div style="font-size:12px; color:#b8aa8a; margin-top:4px;">${escapeHtml(heading)}</div>
      </div>
      ${bodyHtml}
      <div style="margin-top:28px; padding-top:14px; border-top:1px solid rgba(255,255,255,0.08); font-size:11px; color:#888;">
        You received this email because order updates are enabled in your ArcMarket Profile settings.
      </div>
    </div>
  `;
}

function formatAddressLines(addr) {
  if (!addr) return "";
  return [
    addr.fullName,
    addr.line1,
    [addr.city, addr.state, addr.pincode].filter(Boolean).join(", "),
    addr.phone ? `Phone: ${addr.phone}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildItemsRowsHtml(items = []) {
  return items
    .map(
      (item) => `
      <tr>
        <td style="padding:8px 6px; border-bottom:1px solid rgba(255,255,255,0.08); color:#f5f5f5; font-size:13px;">
          ${escapeHtml(item.name)}${item.size ? ` <span style="color:#999;">(${escapeHtml(item.size)})</span>` : ""}
        </td>
        <td style="padding:8px 6px; border-bottom:1px solid rgba(255,255,255,0.08); color:#ccc; font-size:13px; text-align:center;">
          ${escapeHtml(item.qty)}
        </td>
        <td style="padding:8px 6px; border-bottom:1px solid rgba(255,255,255,0.08); color:#EDD9A3; font-size:13px; text-align:right; white-space:nowrap;">
          ${escapeHtml(formatInr(Number(item.price || 0) * Number(item.qty || 1)))}
        </td>
      </tr>`
    )
    .join("");
}

async function sendOrderConfirmationEmail({ to, name, order, orderUrl }) {
  const ordNum = getOrderNumber(order);
  const safeName = escapeHtml(name || order?.shippingAddress?.fullName || "Customer");
  const safeUrl = escapeHtml(orderUrl);
  const items = Array.isArray(order?.items) ? order.items : [];
  const addrText = formatAddressLines(order?.shippingAddress);
  const paymentSummary = `${order?.paymentMethod || "COD"} (${order?.paymentStatus || "Pending"})${order?.paymentId ? ` · ID: ${order.paymentId}` : ""}`;

  const itemLines = items
    .map((i) => `- ${i.name}${i.size ? ` (${i.size})` : ""} x${i.qty} = ${formatInr(Number(i.price || 0) * Number(i.qty || 1))}`)
    .join("\n");

  const text = [
    `Hi ${name || order?.shippingAddress?.fullName || "Customer"},`,
    ``,
    `Thank you for shopping with ArcMarket! Your order ${ordNum} has been placed.`,
    ``,
    `Items:`,
    itemLines,
    ``,
    `Subtotal: ${formatInr(order?.subtotal)}`,
    order?.discount ? `Discount: -${formatInr(order.discount)}` : null,
    order?.pointsUsed ? `Arc Points Used: -${formatInr(order.pointsUsed)}` : null,
    `Shipping: ${order?.shippingFee ? formatInr(order.shippingFee) : "FREE"}`,
    `Total: ${formatInr(order?.total)}`,
    `Payment: ${paymentSummary}`,
    addrText ? `\nDelivery Address:\n${addrText}` : null,
    ``,
    orderUrl ? `Track your order: ${orderUrl}` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const summaryRows = [
    `<tr><td style="padding:4px 0; color:#aaa; font-size:13px;">Subtotal</td><td style="padding:4px 0; color:#f5f5f5; font-size:13px; text-align:right;">${escapeHtml(formatInr(order?.subtotal))}</td></tr>`,
    order?.discount
      ? `<tr><td style="padding:4px 0; color:#aaa; font-size:13px;">Discount${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ""}</td><td style="padding:4px 0; color:#7ad68b; font-size:13px; text-align:right;">-${escapeHtml(formatInr(order.discount))}</td></tr>`
      : "",
    order?.pointsUsed
      ? `<tr><td style="padding:4px 0; color:#aaa; font-size:13px;">Arc Points Used</td><td style="padding:4px 0; color:#7ad68b; font-size:13px; text-align:right;">-${escapeHtml(formatInr(order.pointsUsed))}</td></tr>`
      : "",
    `<tr><td style="padding:4px 0; color:#aaa; font-size:13px;">Shipping</td><td style="padding:4px 0; color:#f5f5f5; font-size:13px; text-align:right;">${order?.shippingFee ? escapeHtml(formatInr(order.shippingFee)) : "FREE"}</td></tr>`,
    `<tr><td style="padding:8px 0 0; color:#EDD9A3; font-size:15px; font-weight:bold; border-top:1px solid rgba(237,217,163,0.2);">Total</td><td style="padding:8px 0 0; color:#EDD9A3; font-size:15px; font-weight:bold; text-align:right; border-top:1px solid rgba(237,217,163,0.2);">${escapeHtml(formatInr(order?.total))}</td></tr>`,
  ].join("");

  const html = emailShell({
    heading: `Order Confirmation · ${ordNum}`,
    bodyHtml: `
      <p style="margin-top:0;">Hi ${safeName},</p>
      <p>Thank you for your order! We have received <strong>${escapeHtml(ordNum)}</strong> and started preparing it for you.</p>
      <table style="width:100%; border-collapse:collapse; margin:18px 0; background:#141414; border-radius:8px; overflow:hidden;">
        <thead>
          <tr style="background:#1c1a16;">
            <th style="padding:9px 6px; text-align:left; font-size:12px; color:#EDD9A3;">Item</th>
            <th style="padding:9px 6px; text-align:center; font-size:12px; color:#EDD9A3;">Qty</th>
            <th style="padding:9px 6px; text-align:right; font-size:12px; color:#EDD9A3;">Amount</th>
          </tr>
        </thead>
        <tbody>${buildItemsRowsHtml(items)}</tbody>
      </table>
      <table style="width:100%; border-collapse:collapse; margin:12px 0;">${summaryRows}</table>
      <div style="margin:16px 0; padding:12px 14px; background:#141414; border:1px solid rgba(237,217,163,0.18); border-radius:8px; font-size:13px;">
        <div><strong style="color:#EDD9A3;">Payment:</strong> ${escapeHtml(paymentSummary)}</div>
        ${addrText ? `<div style="margin-top:10px;"><strong style="color:#EDD9A3;">Delivery Address:</strong><br/>${escapeHtml(addrText).replace(/\n/g, "<br/>")}</div>` : ""}
      </div>
      ${orderUrl ? `<p style="margin:22px 0 0;"><a href="${safeUrl}" style="background:#EDD9A3; color:#0d0d0d; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold; display:inline-block;">View / Track Order</a></p>` : ""}
    `,
  });

  return sendEmail({
    to,
    name: name || order?.shippingAddress?.fullName || "Customer",
    subject: `Order Confirmed — ${ordNum} | ArcMarket`,
    text,
    html,
  });
}

async function sendOrderStatusEmail({ to, name, order, note = "", orderUrl }) {
  const ordNum = getOrderNumber(order);
  const status = order?.status || "Updated";
  const trackingId = String(order?.trackingId || "").trim();
  const safeName = escapeHtml(name || order?.shippingAddress?.fullName || "Customer");
  const safeStatus = escapeHtml(status);
  const safeTracking = escapeHtml(trackingId);
  const safeNote = escapeHtml(note);
  const safeUrl = escapeHtml(orderUrl);

  const text = [
    `Hi ${name || order?.shippingAddress?.fullName || "Customer"},`,
    ``,
    `Your ArcMarket order ${ordNum} status has been updated to: ${status}.`,
    trackingId ? `Tracking ID: ${trackingId}` : null,
    note ? `Note: ${note}` : null,
    ``,
    orderUrl ? `Track your order: ${orderUrl}` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const html = emailShell({
    heading: `Order Update · ${ordNum}`,
    bodyHtml: `
      <p style="margin-top:0;">Hi ${safeName},</p>
      <p>Your order <strong>${escapeHtml(ordNum)}</strong> is now:</p>
      <div style="margin:14px 0; padding:12px 16px; background:#1c1a16; border-left:4px solid #EDD9A3; border-radius:6px; font-size:18px; color:#EDD9A3; font-weight:bold;">
        ${safeStatus}
      </div>
      ${
        trackingId
          ? `<div style="margin:18px 0; padding:14px; background:#141414; border:1px dashed #EDD9A3; border-radius:8px; text-align:center;">
              <div style="font-size:11px; text-transform:uppercase; letter-spacing:1.5px; color:#b8aa8a; margin-bottom:6px;">Tracking ID</div>
              <div style="font-size:20px; letter-spacing:2px; color:#EDD9A3; font-weight:bold;">${safeTracking}</div>
            </div>`
          : ""
      }
      ${note ? `<p style="font-size:13px; color:#d8d8d8; background:#141414; padding:10px 12px; border-radius:6px;"><strong>Update Note:</strong> ${safeNote}</p>` : ""}
      ${orderUrl ? `<p style="margin:22px 0 0;"><a href="${safeUrl}" style="background:#EDD9A3; color:#0d0d0d; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold; display:inline-block;">Track Your Order</a></p>` : ""}
    `,
  });

  return sendEmail({
    to,
    name: name || order?.shippingAddress?.fullName || "Customer",
    subject: `Order ${status}${trackingId ? ` · Tracking ${trackingId}` : ""} — ${ordNum} | ArcMarket`,
    text,
    html,
  });
}

async function sendOrderCancelledEmail({ to, name, order, reason = "", orderUrl }) {
  const ordNum = getOrderNumber(order);
  const safeName = escapeHtml(name || order?.shippingAddress?.fullName || "Customer");
  const safeReason = escapeHtml(reason || order?.cancelReason || "Cancelled");
  const safeUrl = escapeHtml(orderUrl);
  const wasPrepaid = order?.paymentStatus === "Refunded" || (order?.paymentMethod && order.paymentMethod !== "COD" && order?.paymentStatus !== "Pending");
  const refundNote = wasPrepaid
    ? "If you paid online, your refund has been initiated and will reflect in your original payment method within 5–7 business days."
    : "No payment is due for this Cash on Delivery order.";

  const text = [
    `Hi ${name || order?.shippingAddress?.fullName || "Customer"},`,
    ``,
    `Your ArcMarket order ${ordNum} (${formatInr(order?.total)}) has been cancelled.`,
    `Reason: ${reason || order?.cancelReason || "Cancelled"}`,
    refundNote,
    `Any redeemed Arc Points (if used) have been restored to your account.`,
    ``,
    orderUrl ? `View order details: ${orderUrl}` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const html = emailShell({
    heading: `Order Cancelled · ${ordNum}`,
    bodyHtml: `
      <p style="margin-top:0;">Hi ${safeName},</p>
      <p>Your ArcMarket order <strong>${escapeHtml(ordNum)}</strong> for <strong>${escapeHtml(formatInr(order?.total))}</strong> has been <span style="color:#ff8f8f; font-weight:bold;">Cancelled</span>.</p>
      <div style="margin:16px 0; padding:12px 14px; background:#141414; border:1px solid rgba(255,110,110,0.3); border-radius:8px; font-size:13px;">
        <div><strong style="color:#EDD9A3;">Reason:</strong> ${safeReason}</div>
        <div style="margin-top:8px; color:#ccc;">${escapeHtml(refundNote)}</div>
        <div style="margin-top:6px; color:#aaa; font-size:12px;">Any redeemed Arc Points (if applicable) are restored to your account.</div>
      </div>
      ${orderUrl ? `<p style="margin:22px 0 0;"><a href="${safeUrl}" style="background:#EDD9A3; color:#0d0d0d; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold; display:inline-block;">View Order Details</a></p>` : ""}
    `,
  });

  return sendEmail({
    to,
    name: name || order?.shippingAddress?.fullName || "Customer",
    subject: `Order Cancelled — ${ordNum} | ArcMarket`,
    text,
    html,
  });
}

module.exports = {
  isSmtpConfigured: isEmailConfigured,
  isEmailConfigured,
  getEmailProvider,
  sendEmail,
  sendPasswordResetEmail,
  sendOtpEmail,
  sendOrderConfirmationEmail,
  sendOrderStatusEmail,
  sendOrderCancelledEmail,
};
