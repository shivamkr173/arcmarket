const mongoose = require("mongoose");

const ORDER_STATUSES = [
  "Processing",
  "Confirmed",
  "Shipped",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];

const PAYMENT_METHODS = ["COD", "UPI", "CARD"];
const PAYMENT_STATUSES = ["Pending", "Paid", "Refunded"];

// Order stores item snapshots so historical prices stay intact even if catalog prices change
const orderSchema = new mongoose.Schema(
  {
    orderNumber: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
        name: { type: String, required: true },
        price: { type: Number, required: true, min: 0 },
        size: { type: String, default: "Standard" },
        image: { type: String, default: "image/dress.jpg" },
        qty: { type: Number, required: true, min: 1 },
      },
    ],
    subtotal: { type: Number, default: 0, min: 0 },
    shippingFee: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    couponCode: { type: String, default: null },
    pointsUsed: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: "COD",
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "Pending",
    },
    paymentProvider: {
      type: String,
      default: "cod", // "cod" | "razorpay" | "demo_gateway"
    },
    paymentId: {
      type: String,
      default: "",
    },
    razorpayOrderId: {
      type: String,
      default: "",
    },
    // Masked non-sensitive payment display metadata ONLY (never store full card numbers or CVV)
    paymentMeta: {
      upiId: { type: String, default: "" },
      cardBrand: { type: String, default: "" },
      cardLast4: { type: String, default: "" },
      bankName: { type: String, default: "" },
    },
    trackingId: {
      type: String,
      default: "",
      trim: true,
    },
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
      enum: ORDER_STATUSES,
      default: "Processing",
      index: true,
    },
    statusHistory: [
      {
        status: { type: String, enum: ORDER_STATUSES, required: true },
        note: { type: String, default: "" },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        at: { type: Date, default: Date.now },
      },
    ],
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: "" },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    pointsEarned: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

orderSchema.pre("validate", function (next) {
  if (!this.orderNumber && this._id) {
    this.orderNumber = "ARC-" + String(this._id).slice(-6).toUpperCase();
  }
  next();
});

orderSchema.statics.STATUSES = ORDER_STATUSES;
orderSchema.statics.PAYMENT_METHODS = PAYMENT_METHODS;
orderSchema.statics.PAYMENT_STATUSES = PAYMENT_STATUSES;

module.exports = mongoose.model("Order", orderSchema);
