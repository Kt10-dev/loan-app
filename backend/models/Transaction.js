// backend/models/Transaction.js
const mongoose = require("mongoose");
const { Schema } = mongoose;

const transactionSchema = new Schema(
  {
    // 1. Kis user ko paisa mila
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // 2. Kis naye user ki wajah se mila
    referredUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    type: {
      type: String,
      enum: ["REFERRAL_BONUS"],
      default: "REFERRAL_BONUS",
    },
    // Payout status (kya humne yeh ₹250 user ke bank mein bhej diye?)
    status: {
      type: String,
      enum: ["Pending", "Requested", "Completed"],
      default: "Pending",
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Transaction", transactionSchema);
