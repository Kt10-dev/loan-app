// backend/models/RecoveryLog.js

const mongoose = require("mongoose");
const { Schema } = mongoose;

const recoveryLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    agentId: { type: Schema.Types.ObjectId, ref: "AdminUser", required: true },
    status: {
      type: String,
      enum: [
        "Call - No Answer",
        "Call - Promise to Pay",
        "Visited - Door Locked",
        "Visited - User Met",
        "Visited - Refused to Pay",
        "Recovered - Full Payment",
        "Recovered - Partial Payment",
      ],
      required: true,
    },
    remarks: { type: String, default: "" },
    nextActionDate: { type: Date, default: null }, // Agli baar kab milna hai
  },
  { timestamps: true }
);

module.exports = mongoose.model("RecoveryLog", recoveryLogSchema);
