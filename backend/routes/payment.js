// backend/routes/payment.js (FINAL CORRECTED VERSION)

const express = require("express");
const router = express.Router();
const Razorpay = require("razorpay");
const crypto = require("crypto"); // Signature verification
const authMiddleware = require("../middleware/auth"); // User auth
const RepaymentSchedule = require("../models/RepaymentSchedule");
const User = require("../models/User");
const { sendEmiPaidEmail } = require("../config/emailService");

// Razorpay instance
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// backend/routes/payment.js

router.post("/create-order", authMiddleware, async (req, res) => {
  const { emiId } = req.body;
  const userId = req.user.userId;

  try {
    // 1. Active Schedule ko dhoondhe jismein yeh EMI ID maujood ho
    const schedule = await RepaymentSchedule.findOne({
      userId, // FIX: Dot Notation use karein taaki schedule mein woh EMI maujood ho
      "emis._id": emiId,
      status: { $in: ["Active", "GoldenTopUp", "Approved"] }, // Sirf Active/Approved schedules mein dhoondhe
    });

    if (!schedule) {
      return res
        .status(404)
        .json({ error: "Repayment schedule or EMI not found for this user." });
    } // 2. Specific EMI sub-document nikalen

    const emi = schedule.emis.id(emiId);

    if (!emi) {
      return res.status(404).json({ error: "EMI sub-document not found." });
    }

    if (emi.status === "Paid") {
      return res.status(400).json({ error: "This EMI is already paid." });
    } // 3. Razorpay Order Creation

    // ⭐ FIX: emiAmount ko Number mein convert karein aur 0 fallback dein (NaN fix)
    // Agar emiAmount field database mein hai hi nahi, toh yeh '0' ho jayega
    const emiAmount = Number(emi.emiAmount) || 0;

    const totalAmount = emiAmount + (emi.lateFeesApplied || 0);
    const amountInPaise = Math.round(totalAmount * 100);

    // ⭐ VALIDATION: Amount ₹1 (100 paise) se kam nahi hona chahiye
    if (amountInPaise < 100) {
      console.error(
        "ERROR: Calculated amount is invalid or too low:",
        amountInPaise
      );
      return res
        .status(400)
        .json({ error: "Payment amount must be at least ₹1 (100 paise)." });
    }

    console.log(`Final Payment Amount to Razorpay (Paise): ${amountInPaise}`);

    const options = {
      amount: amountInPaise,
      currency: "INR",
      receipt: `emi_${emiId.toString().slice(-10)}`,
      notes: {
        userId: userId.toString(),
        emiId: emiId.toString(),
      },
    }; // Assuming 'razorpay' object is globally available and keys are correct

    const order = await razorpay.orders.create(options); // 4. Response

    res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
    });
  } catch (err) {
    console.error("Create Order Error:", err.message); // If Razorpay API Key is wrong, err.message might be undefined.
    res.status(500).json({ error: "Server error creating order." });
  }
});

// --- Verify Single EMI Payment ---
router.post("/verify-payment", authMiddleware, async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, emiId } =
    req.body;
  const userId = req.user.userId;

  try {
    // 1. Signature Verification
    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({ error: "Invalid payment signature." });
    } // 2. DB Update: Sahi Schedule dhoondhe (Active/GoldenTopUp/Approved status mein)

    const schedule = await RepaymentSchedule.findOne({
      userId,
      // FIX: Dot Notation use karein taaki schedule mein woh EMI maujood ho
      "emis._id": emiId,
      status: { $in: ["Active", "GoldenTopUp", "Approved"] },
    });

    if (!schedule)
      return res
        .status(404)
        .json({ error: "Active Schedule containing EMI not found." }); // 3. Specific EMI sub-document nikalen // Mongoose Subdocument Array method use kiya gaya hai (assuming .lean() use nahi hua hai)

    const emi = schedule.emis.id(emiId);

    if (!emi)
      return res.status(404).json({ error: "EMI sub-document not found." }); // 4. Status Update

    if (emi.status !== "Paid") {
      emi.status = "Paid";
      emi.paymentDate = new Date();
      emi.razorpay_order_id = razorpay_order_id;
      emi.razorpay_payment_id = razorpay_payment_id;
      await schedule.save(); // 5. Send Email

      const user = await User.findById(userId); // req.user.userId use karein
      if (user) {
        const totalPaid = emi.emiAmount + (emi.lateFeesApplied || 0);
        // Assuming sendEmiPaidEmail is defined and imported
        sendEmiPaidEmail(
          user.accountDetails.personalEmail,
          user.accountDetails.pancard,
          totalPaid,
          emi.dueDate
        );
      }
    }

    res.json({ success: true, message: "Payment verified and EMI updated." });
  } catch (err) {
    console.error("Verify Payment Error:", err.message);
    res.status(500).json({ error: "Server error verifying payment." });
  }
});
// ==========================================
// 2. WEBHOOK (The Safety Net)
// ==========================================
router.post("/webhook", async (req, res) => {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("CRITICAL: RAZORPAY_WEBHOOK_SECRET not set.");
    return res
      .status(500)
      .json({ status: "error", message: "Configuration error" });
  }

  // Signature Validation
  const shasum = crypto.createHmac("sha256", webhookSecret);
  shasum.update(JSON.stringify(req.body));
  const digest = shasum.digest("hex");

  if (digest !== req.headers["x-razorpay-signature"]) {
    console.error("🔴 Invalid Webhook Signature.");
    return res.status(400).json({ status: "invalid_signature" });
  }

  const event = req.body.event;
  console.log(`🟢 Webhook received: ${event}`);

  if (event === "payment.captured") {
    const payment = req.body.payload.payment.entity;
    const { userId, emiId, type, emiCount } = payment.notes;

    try {
      // Scenario A: Advance Payment Webhook
      if (type === "ADVANCE_PAYMENT" && userId && emiCount) {
        console.log(
          `💰 Webhook: Processing ADVANCE payment for ${emiCount} EMIs`
        );
        const schedule = await RepaymentSchedule.findOne({ userId });
        if (schedule) {
          let count = 0;
          for (const emi of schedule.emis) {
            if (
              (emi.status === "Pending" || emi.status === "Overdue") &&
              count < parseInt(emiCount)
            ) {
              if (emi.status !== "Paid") {
                emi.status = "Paid";
                emi.paymentDate = new Date();
                emi.razorpay_payment_id = payment.id;
                emi.razorpay_order_id = payment.order_id;
                count++;
              }
            }
          }
          if (count > 0) {
            await schedule.save();
            console.log(`✅ ${count} EMIs marked Paid via Webhook (Advance).`);
          }
        }
      }
      // Scenario B: Standard EMI Payment
      else if (userId && emiId) {
        console.log(`💰 Webhook: Processing standard EMI ${emiId}`);
        const schedule = await RepaymentSchedule.findOne({ userId });
        if (schedule) {
          const emi = schedule.emis.id(emiId);
          if (emi && emi.status !== "Paid") {
            emi.status = "Paid";
            emi.paymentDate = new Date();
            emi.razorpay_payment_id = payment.id;
            emi.razorpay_order_id = payment.order_id;
            await schedule.save();
            console.log("✅ EMI marked Paid via Webhook.");
          }
        }
      }
    } catch (err) {
      console.error("🔥 Webhook Error:", err.message);
    }
  }

  res.json({ status: "ok" });
});

// ==========================================
// 3. ADVANCE PAYMENT (Bulk EMI)
// ==========================================

// --- Create Order for Advance Payment ---
router.post("/create-advance-order", authMiddleware, async (req, res) => {
  const { amount } = req.body;
  const userId = req.user.userId;

  try {
    const schedule = await RepaymentSchedule.findOne({ userId });
    if (!schedule) return res.status(404).json({ error: "Schedule not found" });

    // Basic Validation (Modify logic if you want to allow partials, currently strictly multiples)
    if (amount % schedule.monthlyEMI !== 0) {
      return res.status(400).json({
        error: `Amount must be a multiple of your EMI (₹${schedule.monthlyEMI})`,
      });
    }

    const emiCountToPay = amount / schedule.monthlyEMI;
    const pendingEMIs = schedule.emis.filter((e) => e.status === "Pending");

    if (pendingEMIs.length < emiCountToPay) {
      return res.status(400).json({
        error: `You only have ${pendingEMIs.length} pending EMIs remaining.`,
      });
    }

    const options = {
      amount: amount * 100,
      currency: "INR",
      receipt: `adv_${Date.now()}`, // Short receipt ID
      notes: {
        userId: userId.toString(),
        type: "ADVANCE_PAYMENT",
        emiCount: emiCountToPay.toString(),
      },
    };

    const order = await razorpay.orders.create(options);
    res.json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      emiCount: emiCountToPay,
    });
  } catch (err) {
    console.error("Advance Order Error:", err);
    res.status(500).json({ error: "Server error creating advance order." });
  }
});

// --- Verify Advance Payment ---
router.post("/verify-advance-payment", authMiddleware, async (req, res) => {
  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    emiCount,
  } = req.body;

  try {
    const body = razorpay_order_id + "|" + razorpay_payment_id;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({ error: "Invalid payment signature." });
    }

    const schedule = await RepaymentSchedule.findOne({
      userId: req.user.userId,
    });
    if (!schedule)
      return res.status(404).json({ error: "Schedule not found." });

    // Mark next N pending/overdue EMIs as paid
    let count = 0;
    let totalPaidAmount = 0;

    // Iterate and update
    // Note: This logic prioritizes Overdue then Pending naturally if sorted by date
    // Assuming array is sorted by dueDate
    for (const emi of schedule.emis) {
      if (
        (emi.status === "Pending" || emi.status === "Overdue") &&
        count < emiCount
      ) {
        emi.status = "Paid";
        emi.paymentDate = new Date();
        emi.razorpay_order_id = razorpay_order_id;
        emi.razorpay_payment_id = razorpay_payment_id;

        totalPaidAmount += emi.emiAmount + (emi.lateFeesApplied || 0);
        count++;
      }
    }

    await schedule.save();

    // Send Confirmation Email for Bulk Payment
    const user = await User.findById(req.user.userId);
    if (user) {
      sendEmiPaidEmail(
        user.accountDetails.personalEmail,
        user.accountDetails.pancard,
        totalPaidAmount,
        new Date()
      );
    }

    res.json({
      success: true,
      message: `Successfully paid ${count} EMIs in advance!`,
    });
  } catch (err) {
    console.error("Verify Advance Error:", err);
    res.status(500).json({ error: "Server error verifying advance payment." });
  }
});

module.exports = router;
