const mongoose = require("mongoose");

const MONGO_URI =
  "mongodb+srv://madhumesengar_db_user:gR8DQVVEWV82I3z3@loan-app-cluster.foeqiie.mongodb.net/?appName=loan-app-cluster";

const connectDB = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("MongoDB Atlas Connected!");
  } catch (err) {
    console.error("MongoDB Connection Error:", err.message);

    process.exit(1);
  }
};

module.exports = connectDB;
