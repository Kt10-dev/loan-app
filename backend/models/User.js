// backend/models/User.js
const mongoose = require("mongoose");
const { Schema } = mongoose;

const remarkSchema = new Schema(
  {
    adminId: {
      type: Schema.Types.ObjectId,
      ref: "AdminUser",
      required: true,
    },
    adminEmail: {
      // Hum email save kar rahe hain taaki 'populate' na karna pade
      type: String,
      required: true,
    },
    note: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

const userSchema = new mongoose.Schema(
  {
    mobileNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    currentStep: {
      type: Number,
      default: 1,
    },
    accountDetails: {
      type: Object,
      default: {},
    },
    selfieImage: {
      type: String,
      default: null,
    },
    cibilScore: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: [
        "NotStarted",
        "Pending",
        "Approved",
        "Rejected",
        "ActionRequired",
        "NPA",
      ],
      default: "NotStarted",
    },

    sourcedBy: {
      type: Schema.Types.ObjectId,
      ref: "AdminUser", // Yeh 'AdminUser' model se link hoga
      default: null, // Agar user khud aaya hai toh yeh 'null' rahega
    },

    // 2. Allocation: Application kaun handle kar raha hai (Aapka Doubt 3)
    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: "AdminUser",
      default: null, // Shuru mein 'null', SuperAdmin isse assign karega
    },

    processedBy: {
      type: Schema.Types.ObjectId,
      ref: "AdminUser",
      default: null,
    },

    reUploadRequest: {
      stepToUnlock: {
        type: Number,
        default: null,
      },
      reason: {
        type: String,
        default: null,
      },
      requestedAt: {
        type: Date,
        default: null,
      },
    },

    internalRemarks: [remarkSchema],
    userReferralCode: {
      type: String,
      unique: true,
      sparse: true, // Isse 'null' values par unique error nahi aayega
    },

    // 2. Is user ko kisne refer kiya tha
    referredBy: {
      type: Schema.Types.ObjectId,
      ref: "User", // Note: Yeh 'User' model ko hi refer kar raha hai
      default: null,
    },

    // 3. Is user ne total kitna paisa kamaya hai
    referralEarnings: {
      type: Number,
      default: 0,
    },

    isNPA: {
      type: Boolean,
      default: false, // By default koi NPA nahi hai
    },

    assignedRecoveryAgent: {
      type: Schema.Types.ObjectId,
      ref: "AdminUser",
      default: null,
    },
    recoveryStatus: {
      type: String,
      enum: ["Active", "Solved"],
      default: "Active", // Jab tak full payment nahi hoti, Active rahega
    },
    preApprovedOffer: {
      offerAmount: { type: Number },
      offerTenure: { type: Number },
      offerInterestRate: { type: Number },
      status: {
        type: String,
        enum: ["Generated", "Accepted", "Rejected"],
        default: null,
      },
      generatedAt: { type: Date },
    },
    aiRiskReport: {
      type: Object, // Poori report yahan JSON bankar save hogi
      default: null,
    },
    aiAnalysis: {
      // PAN Verification
      riskScore: { type: Number, default: null },
      suggestion: {
        type: String,
        enum: ["Approve", "Reject", "Manual-Review"],
        default: "Manual-Review",
      },
      reason: { type: String, default: null },
      checkedAt: { type: Date, default: null },

      // (NAYA) Bank Statement Analysis
      bankAnalysis: {
        avgMonthlyBalance: { type: Number, default: null },
        detectedSalary: { type: Number, default: null },
        hiddenEMIs: { type: Number, default: null },
        chequeBounces: { type: Number, default: null },
        riskyTransactions: { type: Boolean, default: false },
      },
    },
  },

  {
    timestamps: true,
  }
);

const User = mongoose.model("User", userSchema);

module.exports = User;
