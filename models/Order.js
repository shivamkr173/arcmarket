const mongoose = require("mongoose");

// Ek order ke andar cart ke saare items snapshot ke roop me store hote hain
// (agar aage product ka price change ho jaye, purani order ka price wahi rahega jo order ke time tha)
const orderSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true, // is user ke saare orders jaldi dhoondne ke liye
    },
    items: [
      {
        name: { type: String, required: true },
        price: { type: Number, required: true },
        qty: { type: Number, required: true },
      },
    ],
    total: { type: Number, required: true },
    shippingAddress: {
      fullName: String,
      phone: String,
      line1: String,
      city: String,
      state: String,
      pincode: String,
    },
    status: {
      type: String,
      enum: ["Processing", "Shipped", "Delivered"],
      default: "Processing",
    },
    pointsEarned: { type: Number, default: 0 }, // is order se kitne Arc Points mile
  },
  { timestamps: true } // createdAt hi order date ke roop me use hoga
);

module.exports = mongoose.model("Order", orderSchema);
