const mongoose = require("mongoose");

function makeSlug(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    slug: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    brand: {
      type: String,
      default: "ArcMarket",
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    mrp: {
      type: Number,
      default: 0,
      min: 0,
    },
    category: {
      type: String,
      default: "Luxury",
      trim: true,
      index: true,
    },
    stock: {
      type: Number,
      default: 25,
      min: 0,
    },
    page: {
      type: String,
      enum: ["index", "new", "catalog"],
      default: "catalog",
    },
    image: {
      type: String,
      default: "image/dress.jpg",
      trim: true,
    },
    badge: {
      type: String,
      default: "",
      trim: true,
    },
    tags: {
      type: [String],
      default: [],
      index: true,
    },
    sizes: {
      type: [String],
      default: [],
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    ratingAvg: {
      type: Number,
      default: 4.5,
      min: 0,
      max: 5,
    },
    ratingCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    featured: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

productSchema.pre("validate", function (next) {
  if (!this.slug && this.name) {
    this.slug = makeSlug(this.name);
  }
  if (!this.mrp || this.mrp < this.price) {
    this.mrp = this.price;
  }
  next();
});

productSchema.statics.makeSlug = makeSlug;

module.exports = mongoose.model("Product", productSchema);
