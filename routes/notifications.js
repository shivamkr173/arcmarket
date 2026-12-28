const express = require("express");
const Notification = require("../models/Notification");
const { requireAuthApi } = require("../middleware/requireAuth");

const router = express.Router();

router.use(requireAuthApi);

// GET /api/notifications -> current user's notifications + unread count
router.get("/", async (req, res) => {
  try {
    const notifications = await Notification.find({
      audience: "user",
      recipient: req.session.userId,
    })
      .sort({ createdAt: -1 })
      .limit(50);

    const unreadCount = await Notification.countDocuments({
      audience: "user",
      recipient: req.session.userId,
      isRead: false,
    });

    res.json({ notifications, unreadCount });
  } catch (err) {
    console.error("Get notifications error:", err);
    res.status(500).json({ error: "Could not load notifications." });
  }
});

// POST /api/notifications/read-all
router.post("/read-all", async (req, res) => {
  try {
    await Notification.updateMany(
      { audience: "user", recipient: req.session.userId, isRead: false },
      { $set: { isRead: true } }
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Read all notifications error:", err);
    res.status(500).json({ error: "Could not mark notifications as read." });
  }
});

// POST /api/notifications/:id/read
router.post("/:id/read", async (req, res) => {
  try {
    const notif = await Notification.findOneAndUpdate(
      { _id: req.params.id, audience: "user", recipient: req.session.userId },
      { $set: { isRead: true } },
      { new: true }
    );
    if (!notif) return res.status(404).json({ error: "Notification not found." });
    res.json({ success: true, notification: notif });
  } catch (err) {
    console.error("Read notification error:", err);
    res.status(500).json({ error: "Could not update notification." });
  }
});

module.exports = router;
