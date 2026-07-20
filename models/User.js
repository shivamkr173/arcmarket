const mongoose = require("mongoose");

// Yeh schema define karta hai ki ek user document MongoDB me kaisa dikhega
const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true, // ek email se sirf ek hi account bane
      lowercase: true,
      trim: true,
    },
    phone: { type: String, trim: true },
    gender: { type: String, trim: true },
    password: { type: String, required: true }, // yahan hamesha HASHED password store hoga, plain text kabhi nahi

    // profile / address ke extra fields (profile.html me use honge)
    city: { type: String, default: "" },
    state: { type: String, default: "" },
    pincode: { type: String, default: "" },
    country: { type: String, default: "India" },
    dob: { type: String, default: "" },

    arcPoints: { type: Number, default: 0 },

    // Security settings - 2FA toggles (real settings, saved to DB)
    twoFactor: {
      authenticatorEnabled: { type: Boolean, default: false },
      smsEnabled: { type: Boolean, default: true },
      emailEnabled: { type: Boolean, default: true },
    },

    // Recent security activity (login, password change, 2FA toggle, etc.)
    // Sirf latest 20 events rakhte hain, sabse naya pehle
    activityLog: [
      {
        type: { type: String, required: true }, // e.g. "login", "password_changed", "2fa_toggled"
        meta: { type: String, default: "" }, // extra detail jaise IP/device
        at: { type: Date, default: Date.now },
      },
    ],

    // Wishlist - har item product ka naam/price save karta hai
    // (product database me nahi hai, isliye name se hi identify karte hain,
    // jaisa cart.js me bhi karte hain)
    wishlist: [
      {
        name: { type: String, required: true },
        price: { type: Number, required: true },
        addedAt: { type: Date, default: Date.now },
      },
    ],

    // Saved addresses - user multiple address rakh sakta hai, ek default hoga
    addresses: [
      {
        label: { type: String, default: "Home" }, // "Home", "Work", etc.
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
  { timestamps: true } // createdAt / updatedAt apne aap add ho jayenge
);

module.exports = mongoose.model("User", userSchema);
