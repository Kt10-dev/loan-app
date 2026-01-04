const mongoose = require("mongoose");

const goldenCustomerSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    loanId: { type: mongoose.Schema.Types.ObjectId, ref: "Loan" },
    paidEmis: Number,
    totalEmis: Number,
    status: { type: String, default: "ACTIVE" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("GoldenCustomer", goldenCustomerSchema);
