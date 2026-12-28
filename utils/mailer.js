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
  if (isResendConfigured()) return "resend";
  if (isBrevoConfigured()) return "brevo";
  if (isRawSmtpConfigured()) return "smtp";
  return null;
}

// Kept named isSmtpConfigured for backward compatibility across routes
function isEmailConfigured() {
  return getEmailProvider() !== null;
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

module.exports = {
  isSmtpConfigured: isEmailConfigured,
  isEmailConfigured,
  getEmailProvider,
  sendEmail,
  sendPasswordResetEmail,
  sendOtpEmail,
};
