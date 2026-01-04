// backend/routes/query.js (Poora Sahi Code)
const express = require("express");
const router = express.Router();
const User = require("../models/User");
const Query = require("../models/Query"); // <-- YEH IMPORT MISSING THA
const authMiddleware = require("../middleware/auth"); // <-- YAH PHIR YEH

// --- Route 1: Unread Count ---
// Path: /api/query/unread-count
router.get("/unread-count", authMiddleware, async (req, res) => {
  try {
    const count = await Query.countDocuments({
      user: req.user.userId,
      isReadByUser: false, // Sirf unread waale
    });
    res.json({ count });
  } catch (err) {
    console.error("Unread Count Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 2: Get Notification List ---
// Path: /api/query/my-notifications
router.get("/my-notifications", authMiddleware, async (req, res) => {
  try {
    const notifications = await Query.find({
      user: req.user.userId,
      isReadByUser: false,
    })
      .select("subject updatedAt status")
      .sort({ updatedAt: -1 })
      .limit(10);

    res.json(notifications);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 3: User ek nayi query banata hai ---
// Path: /api/query/create
router.post("/create", authMiddleware, async (req, res) => {
  const { subject, firstMessage } = req.body;
  const userId = req.user.userId;
  if (!subject || !firstMessage) {
    return res.status(400).json({ error: "Subject and message are required." });
  }
  try {
    const userApplication = await User.findById(userId);
    const assignedAdminId =
      userApplication.assignedTo || userApplication.sourcedBy || null;
    const newQuery = new Query({
      user: userId,
      assignedTo: assignedAdminId,
      subject: subject,
      status: "Open",
      messages: [{ sender: "User", text: firstMessage }],
      // isReadByUser (default: true)
    });
    await newQuery.save();
    res
      .status(201)
      .json({ success: true, message: "Query created successfully." });
  } catch (err) {
    console.error("Query Create Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 4: User apni saari queries dekhta hai ---
// Path: /api/query/my-queries
router.get("/my-queries", authMiddleware, async (req, res) => {
  try {
    const queries = await Query.find({ user: req.user.userId })
      .select("subject status createdAt updatedAt isReadByUser")
      .sort({ updatedAt: -1 });
    res.json(queries);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 5: User ek query ka poora thread dekhta hai ---
// Path: /api/query/:queryId
router.get("/:queryId", authMiddleware, async (req, res) => {
  try {
    const query = await Query.findById(req.params.queryId).populate(
      "assignedTo",
      "email"
    );
    if (!query || query.user.toString() !== req.user.userId) {
      return res.status(404).json({ error: "Query not found" });
    }
    if (query.isReadByUser === false) {
      query.isReadByUser = true;
      await query.save();
    }
    res.json(query);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 6: User query mein naya reply daalta hai ---
// Path: /api/query/reply/:queryId
router.post("/reply/:queryId", authMiddleware, async (req, res) => {
  const { text } = req.body;
  if (!text) {
    return res.status(400).json({ error: "Message text is required." });
  }
  try {
    const query = await Query.findById(req.params.queryId);
    if (!query || query.user.toString() !== req.user.userId) {
      return res.status(404).json({ error: "Query not found" });
    }
    query.messages.push({ sender: "User", text: text });
    query.status = "Open";
    query.isReadByUser = true;
    await query.save();
    res.json({ success: true, message: "Reply added." });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
