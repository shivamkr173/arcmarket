const express = require("express");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const Review = require("../models/Review");
const Order = require("../models/Order");
const { requireAuthApi } = require("../middleware/requireAuth");

const router = express.Router();

// Recompute aggregate product rating from live reviews
async function recomputeProductRating(productId) {
  const agg = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(productId) } },
    {
      $group: {
        _id: "$product",
        avg: { $avg: "$rating" },
        count: { $sum: 1 },
      },
    },
  ]);
  if (agg.length > 0) {
    await Product.findByIdAndUpdate(productId, {
      ratingAvg: Math.round(agg[0].avg * 10) / 10,
      ratingCount: agg[0].count,
    });
  } else {
    await Product.findByIdAndUpdate(productId, {
      ratingAvg: 0,
      ratingCount: 0,
    });
  }
}

// GET /api/products?q=&category=&tag=&minPrice=&maxPrice=&inStock=&page=&sort=
router.get("/", async (req, res) => {
  try {
    const filter = { isActive: true };

    if (req.query.page && ["index", "new", "catalog"].includes(req.query.page)) {
      filter.page = req.query.page;
    }

    if (req.query.category && req.query.category.toLowerCase() !== "all") {
      const cat = String(req.query.category).trim();
      filter.$or = [
        { category: new RegExp(`^${cat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
        { tags: cat.toLowerCase() },
      ];
    }

    if (req.query.tag && req.query.tag.toLowerCase() !== "all") {
      const tag = String(req.query.tag).trim().toLowerCase();
      if (tag === "under999") {
        filter.price = { ...(filter.price || {}), $lte: 999 };
      } else if (tag === "sale") {
        filter.$expr = { $gt: ["$mrp", "$price"] };
      } else {
        filter.tags = tag;
      }
    }

    if (req.query.minPrice !== undefined && req.query.minPrice !== "") {
      const min = Number(req.query.minPrice);
      if (Number.isFinite(min) && min >= 0) {
        filter.price = { ...(filter.price || {}), $gte: min };
      }
    }
    if (req.query.maxPrice !== undefined && req.query.maxPrice !== "") {
      const max = Number(req.query.maxPrice);
      if (Number.isFinite(max) && max >= 0) {
        filter.price = { ...(filter.price || {}), $lte: max };
      }
    }

    if (req.query.inStock === "true") {
      filter.stock = { $gt: 0 };
    }

    if (req.query.q && String(req.query.q).trim()) {
      const escaped = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(escaped, "i");
      filter.$and = [
        ...(filter.$and || []),
        { $or: [{ name: re }, { brand: re }, { category: re }, { description: re }, { tags: re }] },
      ];
    }

    let sortObj = { featured: -1, createdAt: -1 };
    switch (req.query.sort) {
      case "price_asc":
        sortObj = { price: 1 };
        break;
      case "price_desc":
        sortObj = { price: -1 };
        break;
      case "rating":
        sortObj = { ratingAvg: -1, ratingCount: -1 };
        break;
      case "newest":
        sortObj = { createdAt: -1 };
        break;
      default:
        break;
    }

    const products = await Product.find(filter).sort(sortObj).limit(120);
    const categories = await Product.distinct("category", { isActive: true });

    res.json({ products, categories: categories.sort() });
  } catch (err) {
    console.error("List products error:", err);
    res.status(500).json({ error: "Could not load products." });
  }
});

// GET /api/products/:idOrSlug -> full product detail + reviews + related products
router.get("/:idOrSlug", async (req, res) => {
  try {
    const key = String(req.params.idOrSlug).trim();
    let product = null;

    if (mongoose.Types.ObjectId.isValid(key)) {
      product = await Product.findById(key);
    }
    if (!product) {
      product = await Product.findOne({ slug: key });
    }
    if (!product) {
      product = await Product.findOne({ name: decodeURIComponent(key) });
    }

    if (!product || !product.isActive) {
      return res.status(404).json({ error: "Product not found." });
    }

    const [reviews, related] = await Promise.all([
      Review.find({ product: product._id }).sort({ createdAt: -1 }).limit(50),
      Product.find({
        _id: { $ne: product._id },
        isActive: true,
        category: product.category,
      })
        .sort({ ratingAvg: -1 })
        .limit(4),
    ]);

    res.json({ product, reviews, related });
  } catch (err) {
    console.error("Get product error:", err);
    res.status(500).json({ error: "Could not load product details." });
  }
});

// POST /api/products/:id/reviews -> add or update review (with verified purchase detection)
router.post("/:id/reviews", requireAuthApi, async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found." });

    const rating = Number(req.body.rating);
    const title = String(req.body.title || "").trim().slice(0, 100);
    const comment = String(req.body.comment || "").trim().slice(0, 1000);

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: "Rating must be between 1 and 5." });
    }
    if (comment.length < 5) {
      return res.status(400).json({ error: "Please write a brief review (at least 5 characters)." });
    }

    const purchasedOrder = await Order.findOne({
      user: req.session.userId,
      status: { $ne: "Cancelled" },
      "items.name": product.name,
    });

    const userName = `${req.currentUser.firstName} ${req.currentUser.lastName || ""}`.trim();

    const review = await Review.findOneAndUpdate(
      { product: product._id, user: req.session.userId },
      {
        userName,
        rating,
        title,
        comment,
        verifiedPurchase: Boolean(purchasedOrder),
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    await recomputeProductRating(product._id);
    const updatedProduct = await Product.findById(product._id).select("ratingAvg ratingCount");

    res.status(201).json({ success: true, review, productRating: updatedProduct });
  } catch (err) {
    console.error("Create review error:", err);
    res.status(500).json({ error: "Could not save review." });
  }
});

// DELETE /api/products/:id/reviews/:reviewId
router.delete("/:id/reviews/:reviewId", requireAuthApi, async (req, res) => {
  try {
    const review = await Review.findById(req.params.reviewId);
    if (!review) return res.status(404).json({ error: "Review not found." });

    const isOwner = String(review.user) === String(req.session.userId);
    const isAdmin = req.currentUser.role === "admin";
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: "You cannot delete this review." });
    }

    await review.deleteOne();
    await recomputeProductRating(review.product);
    res.json({ success: true });
  } catch (err) {
    console.error("Delete review error:", err);
    res.status(500).json({ error: "Could not delete review." });
  }
});

module.exports = router;
