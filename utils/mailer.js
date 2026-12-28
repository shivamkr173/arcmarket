const nodemailer = require("nodemailer");

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

async function sendPasswordResetEmail({ to, name, resetUrl }) {
  if (!isSmtpConfigured()) {
    return { sent: false, reason: "smtp_not_configured" };
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const from = process.env.SMTP_FROM || `"ArcMarket" <${process.env.SMTP_USER}>`;
  const safeName = (name || "there").replace(/[<>]/g, "");

  await transporter.sendMail({
    from,
    to,
    subject: "Reset your ArcMarket password",
    text: `Hi ${safeName},\n\nUse this link to reset your ArcMarket password (valid for 15 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `
      <div style="font-family: 'Georgia', serif; background:#0d0d0d; color:#f5f5f5; padding:32px; border-radius:10px; max-width:520px; margin:auto; border:1px solid rgba(237,217,163,0.25);">
        <h2 style="color:#EDD9A3; margin-top:0;">ArcMarket</h2>
        <p>Hi ${safeName},</p>
        <p>We received a request to reset your password. This link expires in <strong>15 minutes</strong>.</p>
        <p style="margin:24px 0;">
          <a href="${resetUrl}" style="background:#EDD9A3; color:#0d0d0d; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold; display:inline-block;">Reset Password</a>
        </p>
        <p style="font-size:12px; color:#aaa;">If you didn't request this, you can safely ignore this email.</p>
      </div>
    `,
  });

  return { sent: true };
}

async function sendOtpEmail({ to, name, otp, purpose = "verification" }) {
  if (!isSmtpConfigured()) {
    return { sent: false, reason: "smtp_not_configured" };
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const from = process.env.SMTP_FROM || `"ArcMarket" <${process.env.SMTP_USER}>`;
  const safeName = (name || "there").replace(/[<>]/g, "");

  await transporter.sendMail({
    from,
    to,
    subject: `ArcMarket OTP: ${otp}`,
    text: `Hi ${safeName},\n\nYour 6-digit ArcMarket ${purpose} OTP is: ${otp}\nThis code expires in 10 minutes.\n\nIf you did not request this code, secure your account immediately.`,
    html: `
      <div style="font-family: 'Georgia', serif; background:#0d0d0d; color:#f5f5f5; padding:28px; border-radius:10px; max-width:480px; margin:auto; border:1px solid rgba(237,217,163,0.25);">
        <h2 style="color:#EDD9A3; margin-top:0;">ArcMarket Security</h2>
        <p>Hi ${safeName},</p>
        <p>Use this one-time verification code for <strong>${purpose}</strong>:</p>
        <div style="margin:20px 0; padding:14px; background:#1c1a16; border:1px dashed #EDD9A3; border-radius:8px; text-align:center; font-size:28px; letter-spacing:8px; color:#EDD9A3; font-weight:bold;">${otp}</div>
        <p style="font-size:12px; color:#aaa;">Valid for 10 minutes. Never share this OTP with anyone.</p>
      </div>
    `,
  });

  return { sent: true };
}

module.exports = { isSmtpConfigured, sendPasswordResetEmail, sendOtpEmail };
