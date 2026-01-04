// // backend/models/RepaymentSchedule.js
// const mongoose = require("mongoose");
// const { Schema } = mongoose;

// const emiSchema = new Schema({
//   loanType: { type: String, default: "Standard" },
//   emiAmount: {
//     type: Number,
//     required: true,
//   },
//   dueDate: {
//     type: Date, // e.g., 2025-12-05
//     required: true,
//   },
//   status: {
//     type: String,
//     enum: ["Pending", "Paid", "Overdue"],
//     default: "Pending",
//   },
//   paymentDate: {
//     type: Date,
//     default: null,
//   },

//   razorpay_payment_id: {
//     type: String,
//     default: null,
//   },
//   razorpay_order_id: {
//     type: String,
//     default: null,
//   },

//   lateFeesApplied: {
//     type: Number,
//     default: 0,
//   },
//   collectionLevel: {
//     type: Number,
//     default: 0, // 0 = Normal, 1 = Mild, 2 = Serious, 3 = Legal, 4 = NPA
//   },
// });

// const repaymentScheduleSchema = new Schema(
//   {
//     // Yeh User model se link hoga
//     userId: {
//       type: Schema.Types.ObjectId,
//       ref: "User",
//       required: true,
//     },
//     // Yeh AdminUser se link hoga (kisne approve kiya)
//     approvedBy: {
//       type: Schema.Types.ObjectId,
//       ref: "AdminUser",
//       required: true,
//     },
//     // Loan ki poori details (copy karke)
//     loanAmount: {
//       type: Number,
//       required: true,
//     },
//     annualInterestRate: {
//       type: Number,
//       required: true,
//     },
//     tenureInMonths: {
//       type: Number,
//       required: true,
//     },
//     monthlyEMI: {
//       type: Number,
//       required: true,
//     },

//     isAgreementAccepted: {
//       type: Boolean,
//       default: false,
//     },
//     loanType: {
//       type: String,
//       enum: ["Standard", "GoldenTopUp", "Refinance"],
//       default: "Standard",
//     },
//     status: {
//       type: String,
//       enum: ["Active", "Closed_TopUp", "Closed_FullPayment", "Defaulted"],
//       default: "Active",
//     },
//     closedDate: {
//       // ⭐ ADD THIS FIELD
//       type: Date,
//       default: null,
//     },
//     emis: [emiSchema],
//   },
//   { timestamps: true }
// );

// module.exports = mongoose.model("RepaymentSchedule", repaymentScheduleSchema);

// models/RepaymentSchedule.js

const mongoose = require("mongoose");

const emiSchema = new mongoose.Schema({
  dueDate: Date,
  amount: Number,
  status: {
    type: String,
    enum: ["Pending", "Paid"],
    default: "Pending",
  },
  emiAmount: {
    type: Number,
    required: true,
  },
  paidDate: Date,
});

const repaymentScheduleSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    approvedBy: {
      type: String,
      default: null,
    },

    loanAmount: Number,
    annualInterestRate: Number,
    tenureInMonths: Number,
    monthlyEMI: Number,

    // ⭐ New required fields
    status: {
      type: String,
      enum: ["Active", "Closed", "Closed_TopUp", "GoldenTopUp"],
      default: "Active",
    },

    closedDate: {
      type: Date,
      default: null,
    },

    isAgreementAccepted: {
      type: Boolean,
      default: false,
    },

    loanType: {
      type: String,
      enum: ["Normal", "TopUp", "GoldenTopUp"],
      default: "Normal",
    },

    emis: [emiSchema],
  },
  { timestamps: true }
);

module.exports = mongoose.model("RepaymentSchedule", repaymentScheduleSchema);
