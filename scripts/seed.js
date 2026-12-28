require("dotenv").config();
const dns = require("dns");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const User = require("../models/User");
const seedProducts = require("../data/seedProducts");
const seedCoupons = require("../data/seedCoupons");

dns.setServers(["8.8.8.8", "8.8.4.4"]);

async function seedCatalogIfEmpty() {
  let added = 0;
  for (const p of seedProducts) {
    const slug = Product.makeSlug(p.name);
    const existing = await Product.findOne({ name: p.name });
    if (!existing) {
      await Product.create({ ...p, slug });
      added++;
    } else {
      // Safely backfill rich e-commerce metadata without overwriting admin-edited price/stock
      let dirty = false;
      if (!existing.slug) { existing.slug = slug; dirty = true; }
      if (!existing.brand || existing.brand === "ArcMarket") { existing.brand = p.brand; dirty = true; }
      if (!existing.mrp || existing.mrp <= existing.price) { existing.mrp = Math.max(p.mrp || 0, existing.price); dirty = true; }
      if (!existing.image) { existing.image = p.image; dirty = true; }
      if (!existing.badge && p.badge) { existing.badge = p.badge; dirty = true; }
      if (!existing.tags || existing.tags.length === 0) { existing.tags = p.tags; dirty = true; }
      if (!existing.sizes || existing.sizes.length === 0) { existing.sizes = p.sizes; dirty = true; }
      if (!existing.description) { existing.description = p.description; dirty = true; }
      if (!existing.category || existing.category === "Luxury") { existing.category = p.category; dirty = true; }
      if (dirty) await existing.save();
    }
  }

  for (const c of seedCoupons) {
    await Coupon.updateOne({ code: c.code }, { $setOnInsert: c }, { upsert: true });
  }

  return added;
}

async function upsertStaffUser({ email, password, fullName, role }) {
  if (!email || !password) return false;
  const normalizedEmail = email.toLowerCase().trim();
  const [firstName, ...rest] = (fullName || role).trim().split(/\s+/);
  const lastName = rest.join(" ");
  const hashedPassword = await bcrypt.hash(password, 10);

  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    existing.role = role;
    existing.isActive = true;
    existing.password = hashedPassword;
    await existing.save();
    console.log(`✅ Updated ${role}: ${normalizedEmail}`);
  } else {
    await User.create({
      firstName,
      lastName,
      email: normalizedEmail,
      password: hashedPassword,
      role,
      isActive: true,
      emailVerified: true,
      authProvider: "local",
    });
    console.log(`✅ Created ${role}: ${normalizedEmail}`);
  }
  return true;
}

if (require.main === module) {
  (async () => {
    if (!process.env.MONGODB_URI) {
      console.error("ERROR: MONGODB_URI not set in .env");
      process.exit(1);
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const added = await seedCatalogIfEmpty();
    console.log(`✅ Product catalog & coupons synced (${added} new product(s) added)`);

    const seededAdmin = await upsertStaffUser({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
      fullName: process.env.ADMIN_NAME || "ArcMarket Admin",
      role: "admin",
    });
    const seededEmployee = await upsertStaffUser({
      email: process.env.EMPLOYEE_EMAIL,
      password: process.env.EMPLOYEE_PASSWORD,
      fullName: process.env.EMPLOYEE_NAME || "ArcMarket Employee",
      role: "employee",
    });

    if (!seededAdmin) {
      console.log("ℹ️  Skipped admin seed (set ADMIN_EMAIL and ADMIN_PASSWORD in .env)");
    }
    if (!seededEmployee) {
      console.log("ℹ️  Skipped employee seed (set EMPLOYEE_EMAIL and EMPLOYEE_PASSWORD in .env)");
    }
    await mongoose.disconnect();
    process.exit(0);
  })().catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  });
}

module.exports = { seedCatalogIfEmpty };
