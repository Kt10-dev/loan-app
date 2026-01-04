// backend/services/npaAgent.js
const cron = require("node-cron");
const RepaymentSchedule = require("../models/RepaymentSchedule");
const User = require("../models/User");

// Yeh agent har raat 1 baje chalega
const startNPAAgent = () => {
  cron.schedule("0 1 * * *", async () => {
    try {
      // 1. Aisi EMIs dhoondo jo 30 din se zyada late hain
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(today.getDate() - 30);

      // Aisi EMIs dhoondo jo 'Overdue' hain aur 'dueDate' 30 din se purana hai
      const overdueEMIs = await RepaymentSchedule.find({
        "emis.status": "Overdue",
        "emis.dueDate": { $lt: thirtyDaysAgo },
      }).select("userId");

      const userIdsToMarkNPA = overdueEMIs.map((schedule) => schedule.userId);

      if (userIdsToMarkNPA.length > 0) {
        // 2. Unn saare users ko 'NPA' mark kar do
        await User.updateMany(
          { _id: { $in: userIdsToMarkNPA } },
          { $set: { status: "NPA", recoveryStatus: "Active" } }
        );
      }
    } catch (err) {
      console.error("NPA Agent Error:", err.message);
    }
  });
};

module.exports = { startNPAAgent };
