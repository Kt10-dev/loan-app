// backend/models/Query.js
const mongoose = require("mongoose");
const { Schema } = mongoose;

const messageSchema = new Schema({
  sender: {
    type: String,
    enum: ["User", "Admin"], // Message kisne bheja
    required: true,
  },
  text: {
    type: String,
    required: true,
  },
  timestamp: {
    type: Date,
    default: Date.now,
  },
});

const querySchema = new Schema(
  {
    // 1. Kis user ne query raise ki
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // 2. Yeh query kis employee ko assigned hai
    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: "AdminUser",
      default: null, // Shuru mein null, SuperAdmin assign kar sakta hai
    },
    // 3. Query ka vishay
    subject: {
      type: String,
      required: true,
    },
    // 4. Query ka status
    status: {
      type: String,
      enum: ["Open", "Closed"],
      default: "Open",
    },

    isReadByUser: {
      type: Boolean,
      default: true,
    },
    // 5. Poori baatcheet
    messages: [messageSchema],
  },
  { timestamps: true } // Yeh 'createdAt' aur 'updatedAt' add karega
);

module.exports = mongoose.model("Query", querySchema);
