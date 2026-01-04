// backend/routes/auth.js
const express = require("express");
const jwt = require("jsonwebtoken");
const User = require("../models/User"); // User model ko import karo
// --- YEH LINE ADD KARNI THI ---
const AdminUser = require("../models/AdminUser"); // Admin model ko bhi import karo
const router = express.Router();

// Isse bhi .env file mein hona chahiye
const JWT_SECRET = "gR8DQVVEWV82I3z3";

// In-memory OTP store (Sirf yeh routes use karte hain)
const otpStore = {};

// --- ROUTE 1: SEND OTP ---
router.post("/send-otp", (req, res) => {
  console.log("Received request on /api/send-otp");
  const { mobileNumber } = req.body;
  if (!mobileNumber) {
    return res.status(400).json({ error: "Mobile number is required" });
  }
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  otpStore[mobileNumber] = otp;
  console.log(`--- OTP FOR ${mobileNumber} IS: ${otp} ---`);
  res.json({ success: true, message: "OTP sent (check backend console)" });
});

// --- ROUTE 2: VERIFY OTP & LOGIN/SIGNUP ---
router.post("/verify-otp", async (req, res) => {
  console.log("Received request on /api/verify-otp");
  const { mobileNumber, otp, referralCode } = req.body;

  if (otpStore[mobileNumber] && otpStore[mobileNumber] === otp) {
    delete otpStore[mobileNumber];
    try {
      let user = await User.findOne({ mobileNumber: mobileNumber });

      if (!user) {
        // --- NAYA USER BAN RAHA HAI ---
        let sourcedById = null;
        let referredById = null;

        if (referralCode) {
          console.log("Referral code provided:", referralCode);

          // 1. Pehle check karo: Kya yeh kisi EMPLOYEE (Admin) ka code hai?
          const sourcingAdmin = await AdminUser.findOne({
            referralCode: referralCode,
          });
          if (sourcingAdmin) {
            sourcedById = sourcingAdmin._id;
            console.log(
              "Referral linked to Admin/Employee:",
              sourcingAdmin.email
            );
          } else {
            // 2. Agar Admin nahi, toh check karo: Kya yeh kisi dusre USER ka code hai?
            const referringUser = await User.findOne({
              userReferralCode: referralCode,
            });
            if (referringUser) {
              referredById = referringUser._id;
              console.log(
                "Referral linked to existing User:",
                referringUser.mobileNumber
              );
            } else {
              console.log("Invalid referral code used:", referralCode);
            }
          }
        }

        user = new User({
          mobileNumber: mobileNumber,
          currentStep: 1,
          status: "NotStarted",
          sourcedBy: sourcedById, // Employee ke liye
          referredBy: referredById, // Dusre User ke liye (YEH MISSING THA)
        });
        await user.save();
        console.log("New user registered with referral linkage.");
      }

      // ... (Token generation baaki same rahega)
      const token = jwt.sign(
        { userId: user._id, mobile: user.mobileNumber },
        JWT_SECRET,
        { expiresIn: "1d" }
      );

      res.json({
        success: true,
        token: token,
        message: "Login successful",
      });
    } catch (err) {
      console.error("Database error during login (verify-otp):", err);
      res.status(500).json({ success: false, error: "Server error" });
    }
  } else {
    res.status(400).json({ success: false, error: "Wrong OTP!" });
  }
});

module.exports = router;
