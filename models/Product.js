const mongoose = require("mongoose");

// Product catalog stored in MongoDB so checkout prices are verified server-side
// and Admins/Employees can manage stock & pricing from their panels.
const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    category: {
      type: String,
      default: "Luxury",
      trim: true,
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
    description: {
      type: String,
      default: "",
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Product", productSchema);
