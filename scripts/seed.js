require("dotenv").config();
const dns = require("dns");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Product = require("../models/Product");
const User = require("../models/User");
const seedProducts = require("../data/seedProducts");

dns.setServers(["8.8.8.8", "8.8.4.4"]);

async function seedCatalogIfEmpty() {
  const ops = seedProducts.map((p) => ({
    updateOne: {
      filter: { name: p.name },
      update: { $setOnInsert: p },
      upsert: true,
    },
  }));
  const result = await Product.bulkWrite(ops);
  return result.upsertedCount || 0;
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
    console.log(`✅ Product catalog synced (${added} new product(s) added)`);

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
      console.log("ℹ️  Skipped admin seed (set ADMIN_EMAIL and ADMIN_PASSWORD in .env to create/update)");
    }
    if (!seededEmployee) {
      console.log("ℹ️  Skipped employee seed (set EMPLOYEE_EMAIL and EMPLOYEE_PASSWORD in .env to create/update)");
    }
    await mongoose.disconnect();
    process.exit(0);
  })().catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  });
}

module.exports = { seedCatalogIfEmpty };
