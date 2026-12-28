const mongoose = require("mongoose");

// User document schema (Customer, Employee, Admin)
const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, default: "", trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: { type: String, default: "", trim: true },
    gender: { type: String, default: "", trim: true },

    // Hashed password (optional for accounts created purely via Google/GitHub OAuth)
    password: { type: String, default: null },

    // Role-based access control (RBAC)
    role: {
      type: String,
      enum: ["customer", "employee", "admin"],
      default: "customer",
      index: true,
    },
    isActive: { type: Boolean, default: true },

    // OAuth provider links
    authProvider: {
      type: String,
      enum: ["local", "google", "github"],
      default: "local",
    },
    oauth: {
      googleId: { type: String, default: null, index: true },
      githubId: { type: String, default: null, index: true },
    },
    emailVerified: { type: Boolean, default: false },
    phoneVerified: { type: Boolean, default: false },
    avatarUrl: { type: String, default: "" },

    // Notification preferences (Profile -> Preferences toggles)
    notifications: {
      orderUpdates: { type: Boolean, default: true },
      smsAlerts: { type: Boolean, default: true },
      promoOffers: { type: Boolean, default: true },
      securityAlerts: { type: Boolean, default: true },
    },

    // Temporary OTP challenge (SHA-256 hashed, short-lived)
    otpChallenge: {
      hash: { type: String, default: null },
      purpose: { type: String, default: "" }, // verify_email | verify_phone | enable_2fa_email | enable_2fa_sms | enable_2fa_totp | login_2fa
      expiresAt: { type: Date, default: null },
    },
    totpSetupKey: { type: String, default: "" },

    // Forgot-password reset token (stored as SHA-256 hash only)
    resetPasswordTokenHash: { type: String, default: null },
    resetPasswordExpiresAt: { type: Date, default: null },

    // Profile / location fields
    city: { type: String, default: "" },
    state: { type: String, default: "" },
    pincode: { type: String, default: "" },
    country: { type: String, default: "India" },
    dob: { type: String, default: "" },

    arcPoints: { type: Number, default: 0 },

    // Security settings - 2FA preferences (enforced on login when true)
    twoFactor: {
      authenticatorEnabled: { type: Boolean, default: false },
      smsEnabled: { type: Boolean, default: false },
      emailEnabled: { type: Boolean, default: false },
    },

    // Recent security activity (latest 20 events, newest first)
    activityLog: [
      {
        type: { type: String, required: true },
        meta: { type: String, default: "" },
        at: { type: Date, default: Date.now },
      },
    ],

    // Server-synced shopping bag (merged with guest localStorage on login)
    cart: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
        name: { type: String, required: true },
        price: { type: Number, required: true, min: 0 },
        size: { type: String, default: "Standard" },
        qty: { type: Number, required: true, min: 1, max: 50 },
        image: { type: String, default: "image/dress.jpg" },
      },
    ],

    // Wishlist items
    wishlist: [
      {
        name: { type: String, required: true },
        price: { type: Number, required: true },
        addedAt: { type: Date, default: Date.now },
      },
    ],

    // Saved delivery addresses
    addresses: [
      {
        label: { type: String, default: "Home" },
        fullName: { type: String, required: true },
        phone: { type: String, required: true },
        line1: { type: String, required: true },
        city: { type: String, required: true },
        state: { type: String, required: true },
        pincode: { type: String, required: true },
        isDefault: { type: Boolean, default: false },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);
