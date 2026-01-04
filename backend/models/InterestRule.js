const mongoose = require("mongoose");

const interestRuleSchema = new mongoose.Schema(
  {
    minCibil: {
      type: Number,
      required: true,
    },
    maxCibil: {
      type: Number,
      required: true,
    },
    rate: {
      type: Number,
      required: true,
    },
  },
  { timestamps: true }
);

// Ensure ranges don't overlap (Basic unique index on minCibil for simplicity)
interestRuleSchema.index({ minCibil: 1 }, { unique: true });

module.exports = mongoose.model("InterestRule", interestRuleSchema);
