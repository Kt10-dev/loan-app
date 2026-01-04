// backend/services/cronJobs.js (DEBUG MODE)

const cron = require("node-cron");
const RepaymentSchedule = require("../models/RepaymentSchedule");
const User = require("../models/User");
const {
  sendOverdueEmail,
  sendLegalWarningEmail,
} = require("../config/emailService");
const { calculateLateFees } = require("../config/utils");

// --- "ULTIMATE" AGENT (Collection) ---
// (Yeh poora 'runCollectionScan' aur 'startCollectionAgent' waise ka waisa hai)
const runCollectionScan = async () => {
  console.log("🤖 AI Collection Agent (Ultimate) started scanning...");
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const approvedUsers = await User.find({ status: "Approved" }).select("_id");
    const approvedUserIds = approvedUsers.map((user) => user._id);

    const schedules = await RepaymentSchedule.find({
      userId: { $in: approvedUserIds },
      "emis.status": { $in: ["Pending", "Overdue"] },
    }).populate("userId", "mobileNumber accountDetails status isNPA");

    let actionCounts = { level1: 0, level2: 0, level3: 0, level4: 0 };

    for (const schedule of schedules) {
      const user = schedule.userId;
      if (!user) continue;

      let isScheduleModified = false;

      for (const emi of schedule.emis) {
        if (emi.status === "Paid") continue;

        const dueDate = new Date(emi.dueDate);
        const diffTime = today - dueDate;
        const daysOverdue = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (daysOverdue <= 0) continue;

        const currentLateFee = calculateLateFees(emi, schedule.loanAmount);

        // --- LEVEL 1: 1-5 Din Late ---
        if (daysOverdue >= 1 && daysOverdue <= 5 && emi.collectionLevel < 1) {
          emi.status = "Overdue";
          emi.lateFeesApplied = currentLateFee;
          emi.collectionLevel = 1;
          isScheduleModified = true;
          actionCounts.level1++;
          console.log(
            `👉 [L1] Sending Overdue Email to ${user.accountDetails.personalEmail}`
          );
          // await sendOverdueEmail(...)
        }
        // --- LEVEL 2: 6-15 Din Late ---
        else if (
          daysOverdue >= 6 &&
          daysOverdue <= 15 &&
          emi.collectionLevel < 2
        ) {
          emi.lateFeesApplied = currentLateFee;
          emi.collectionLevel = 2;
          isScheduleModified = true;
          actionCounts.level2++;
          console.log(`👉 [L2] Triggering Call to ${user.mobileNumber}`);
          // await triggerVoiceCall(user.mobileNumber);
        }
        // --- LEVEL 3: 16-30 Din Late ---
        else if (
          daysOverdue >= 16 &&
          daysOverdue <= 30 &&
          emi.collectionLevel < 3
        ) {
          emi.lateFeesApplied = currentLateFee;
          emi.collectionLevel = 3;
          isScheduleModified = true;
          actionCounts.level3++;
          console.log(
            `👉 [L3] Sending Legal Notice to ${user.accountDetails.personalEmail}`
          );
          // await sendLegalWarningEmail(...);
        }
        // --- LEVEL 4: 30+ Din Late (MARK NPA) ---
        else if (daysOverdue > 30 && emi.collectionLevel < 4) {
          emi.lateFeesApplied = currentLateFee;
          emi.collectionLevel = 4;
          isScheduleModified = true;
          actionCounts.level4++;
          if (user.status !== "NPA") {
            user.status = "NPA";
            user.recoveryStatus = "Active";
            await user.save();
            console.log(`🚨 [L4] USER ${user.mobileNumber} MARKED AS NPA`);
          }
        }

        if (emi.status === "Overdue" && emi.lateFeesApplied < currentLateFee) {
          emi.lateFeesApplied = currentLateFee;
          isScheduleModified = true;
        }
      } // EMI loop ends

      if (isScheduleModified) await schedule.save();
    } // Schedule loop ends

    console.log("🏁 Collection Scan Finished. Summary:", actionCounts);
    return actionCounts;
  } catch (err) {
    console.error("🔥 Collection Agent Error:", err.message);
  }
};

const startCollectionAgent = () => {
  cron.schedule(
    "30 0 * * *",
    () => {
      runCollectionScan();
    },
    { scheduled: true, timezone: "Asia/Kolkata" }
  );
  console.log(
    "✅ AI Collection Agent (Ultimate) scheduled for 12:30 AM daily."
  );
};

// ======================================================
// --- (FIXED) TASK 12: "AI Golden Customer" Agent ---
// ======================================================

const runGoldenCustomerScan = async () => {
  console.log("🏆 AI Golden Customer Agent started scanning...");

  try {
    // 1. Aise users dhoondo jinka loan 'Approved' hai aur unke paas offer nahi hai
    // FIX: Hum 'select' nahi karenge, poora document load karenge
    const users = await User.find({
      status: "Approved",
      "preApprovedOffer.status": { $ne: "Generated" },
    });

    const userIds = users.map((u) => u._id);
    const schedules = await RepaymentSchedule.find({
      userId: { $in: userIds },
    }).lean();

    let offersGenerated = 0;

    for (const schedule of schedules) {
      const totalEMIs = schedule.tenureInMonths;
      const paidEMIs = schedule.emis.filter((e) => e.status === "Paid").length;
      const overdueEMIs = schedule.emis.filter(
        (e) => e.status === "Overdue"
      ).length;

      const is50PercentPaid = paidEMIs / totalEMIs >= 0.5;
      const hasNoOverdue = overdueEMIs === 0;

      if (is50PercentPaid && hasNoOverdue) {
        console.log(`[DEBUG] Golden Customer found: ${schedule.userId}`);

        const newOffer = {
          offerAmount: schedule.loanAmount,
          offerTenure: 12,
          offerInterestRate: 10.0,
          status: "Generated",
          generatedAt: new Date(),
        };

        // --- YEH RAHA ASLI FIX ---
        try {
          // 1. Sirf unhi users ko dhoondo jinke paas abhi bhi offer nahi hai
          const updateResult = await User.updateMany(
            {
              _id: schedule.userId,
              "preApprovedOffer.status": { $ne: "Generated" },
            },
            { $set: { preApprovedOffer: newOffer } } // Direct update to the nested object
          );

          if (updateResult.modifiedCount > 0) {
            // Check karo ki koi document update hua ya nahi
            offersGenerated++;
            console.log(
              `[DEBUG] SUCCESS: Directly updated 'Generated' status for user ${schedule.userId}`
            );
          } else {
            console.log(
              `[DEBUG] SKIPPED: User ${schedule.userId} already has offer or status not approved.`
            );
          }
        } catch (updateErr) {
          console.error(
            `[CRITICAL FAILURE] Golden User ${schedule.userId} save failed with:`,
            updateErr.message
          );
        }
        // --- FIX ENDS ---
      }
    }

    console.log(
      `🏆 Golden Customer Scan Finished. ${offersGenerated} new offers generated.`
    );
  } catch (err) {
    console.error("🔥 Golden Customer Agent Error:", err.message);
  }
};
// Har raat 1 baje chalega
const startGoldenCustomerAgent = () => {
  cron.schedule(
    "0 1 * * *", // Raat 1 baje
    () => {
      runGoldenCustomerScan();
    },
    { scheduled: true, timezone: "Asia/Kolkata" }
  );
  console.log("✅ AI Golden Customer Agent scheduled for 1:00 AM daily.");
};

// --- Exports (Yeh pehle se sahi tha) ---
module.exports = {
  startCollectionAgent,
  runCollectionScan,
  startGoldenCustomerAgent,
  runGoldenCustomerScan,
};
