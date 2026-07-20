require("dotenv").config();

const path = require("path");
const dns = require("dns");
const express = require("express");
const mongoose = require("mongoose");
const session = require("express-session");
const MongoStore = require("connect-mongo");

// Kuch networks/ISPs (Jio, Airtel routers, college/office wifi) MongoDB Atlas ki
// "SRV" DNS query ko block kar dete hain, jisse "querySrv ECONNREFUSED" error aati hai.
// Google ka public DNS use karke isko fix karte hain.
dns.setServers(["8.8.8.8", "8.8.4.4"]);

const authRoutes = require("./routes/auth");
const accountRoutes = require("./routes/account");
const securityRoutes = require("./routes/security");
const { requireAuthPage } = require("./middleware/requireAuth");

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const SESSION_SECRET = process.env.SESSION_SECRET || "arcmarket-dev-secret-change-me";
const IS_PRODUCTION = process.env.NODE_ENV === "production";

// Render (aur ज्यादातर hosting) reverse proxy ke peeche chalte hain, isse req.ip
// sahi real client IP dikhayega, proxy ka IP nahi
app.set("trust proxy", 1);

if (!MONGODB_URI) {
  console.error("ERROR: MONGODB_URI .env file me set nahi hai. .env.example dekho.");
  process.exit(1);
}

// ---------------------------------------------------------
// MongoDB se connect karo
// ---------------------------------------------------------
mongoose
  .connect(MONGODB_URI)
  .then(() => console.log("✅ MongoDB connected"))
  .catch((err) => {
    console.error("❌ MongoDB connection error:", err.message);
    process.exit(1);
  });

// ---------------------------------------------------------
// Body parsers - form data aur JSON dono parse karne ke liye
// ---------------------------------------------------------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ---------------------------------------------------------
// Sessions - MongoDB me hi store honge (connect-mongo), taaki
// server restart hone par bhi login session zinda rahe
// ---------------------------------------------------------
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: MONGODB_URI }),
    cookie: {
      maxAge: 1000 * 60 * 60 * 24 * 7, // 7 din tak login yaad rahega
      httpOnly: true,
      secure: IS_PRODUCTION, // Render pe production me HTTPS hoti hai
      sameSite: "lax",
    },
  })
);

// ---------------------------------------------------------
// Auth API routes (/api/register, /api/login, /api/logout, /api/me)
// ---------------------------------------------------------
app.use("/api", authRoutes);
app.use("/api", accountRoutes);
app.use("/api", securityRoutes);

// ---------------------------------------------------------
// Protected HTML pages - inhe sirf login hone ke baad hi dekh sakte hain.
// Static middleware se PEHLE define karna zaroori hai.
// ---------------------------------------------------------
app.get("/dashboard.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});
app.get("/profile.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "profile.html"));
});
app.get("/security.html", requireAuthPage, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "security.html"));
});

// ---------------------------------------------------------
// Baaki sab static files (index.html, log.html, register.html, css, js, images)
// ---------------------------------------------------------
app.use(express.static(path.join(__dirname, "public")));

app.listen(PORT, () => {
  console.log(`🚀 ArcMarket server chal raha hai: http://localhost:${PORT}`);
});
