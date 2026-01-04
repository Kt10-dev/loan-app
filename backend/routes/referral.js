// backend/routes/user.js (assume kar rahe hain ye file exist karti hai, ya naya banayein)
const express = require("express");
const router = express.Router();
const User = require("../models/User");
const Transaction = require("../models/Transaction");
const authMiddleware = require("../middleware/auth"); // User authentication middleware

// --- Route: Get User Referral Data ---
router.get("/referral-data", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId; // Auth middleware se user ID milegi

    // 1. User ka referral code aur total earnings fetch karein
    const user = await User.findById(userId).select(
      "userReferralCode referralEarnings"
    );
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // 2. User ki referral transaction history fetch karein
    // 'referredUserId' ko populate karke unka naam ya mobile number le sakte hain
    const earningsHistory = await Transaction.find({
      userId: userId,
      type: "REFERRAL_BONUS",
    })
      .populate("referredUserId", "accountDetails.pancard mobileNumber") // Naam ya number dikhane ke liye
      .sort({ createdAt: -1 }); // Latest pehle

    // 3. Data ko frontend ke liye format karein
    const formattedHistory = earningsHistory.map((txn) => ({
      id: txn._id,
      name:
        txn.referredUserId?.accountDetails?.pancard ||
        txn.referredUserId?.mobileNumber ||
        "Unknown User",
      amount: txn.amount,
      date: txn.createdAt.toISOString().split("T")[0], // YYYY-MM-DD format
      status: txn.status,
    }));

    res.json({
      success: true,
      referralCode: user.userReferralCode || "NOT_ASSIGNED",
      totalEarnings: user.referralEarnings || 0,
      earningsHistory: formattedHistory,
    });
  } catch (err) {
    console.error("Error fetching referral data:", err);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
