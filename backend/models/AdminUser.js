// backend/models/AdminUser.js
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const adminUserSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
    },
    password: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: ["admin", "superAdmin", "recoveryAgent"], // Sirf yeh do values ho sakti hain
      default: "admin", // Naya user hamesha 'admin' (employee) banega
    },
    referralCode: {
      type: String,
      unique: true,
      sparse: true, // Yeh 'null' values ko unique constraint se ignore karega
    },
  },
  { timestamps: true }
);

// Password ko save karne se pehle HASH (encrypt) karne ka code
adminUserSchema.pre("save", async function (next) {
  // Agar password modify nahi hua hai, toh aage badh jao
  if (!this.isModified("password")) {
    return next();
  }

  // Naye password ko hash karo
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// Password check karne ka helper function
adminUserSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model("AdminUser", adminUserSchema);
