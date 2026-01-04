// backend/services/emiReminderService.js (FIXED)
const cron = require("node-cron");
const RepaymentSchedule = require("../models/RepaymentSchedule");
// User model ki zaroorat nahi hai agar hum 'populate' sahi se karein
const { sendEmail } = require("../config/emailService");

// Helper: Email ka template
const createEmailBody = (userName, emiAmount, dueDate) => {
  return `
    <div style="font-family: Arial, sans-serif; line-height: 1.6;">
      <h2>Pehchan Fincorp - EMI Reminder</h2>
      <p>Hi ${userName || "User"},</p>
      <p>This is a friendly reminder that your EMI payment of <b>₹${emiAmount}</b> is due on <b>${dueDate.toLocaleDateString(
    "en-IN"
  )}</b>.</p>
      <p>Please pay your EMI on time to avoid late fees.</p>
      <p>Thank you,<br>Team Pehchan Fincorp</p>
    </div>
  `;
};

const startEmiReminderAgent = () => {
  console.log("EMI Reminder Agent activated. Checking schedule...");

  // Production ke liye: Har subah 8 baje ('0 8 * * *')
  // Test ke liye: Har 1 minute ('*/1 * * * *')
  cron.schedule("0 8 * * *", async () => {
    console.log("--- EMI Agent Jaag Gaya! (Har minute check kar raha hai) ---");

    try {
      // 1. Test ke liye 35 din aage tak check karo
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const futureDate = new Date();
      futureDate.setDate(today.getDate() + 5); // Test

      // 2. Saare schedules dhoondo aur 'userId' ko populate karo
      // (NAYA) Ab hum 'status' ko bhi populate kar rahe hain
      const schedules = await RepaymentSchedule.find().populate({
        path: "userId",
        select: "accountDetails mobileNumber status", // <-- 'status' add kiya
      });

      for (const schedule of schedules) {
        if (!schedule.userId || !schedule.userId.accountDetails) {
          console.log(
            `Skipping schedule ${schedule._id}, user details missing.`
          );
          continue;
        }

        const user = schedule.userId;

        // --- YEH RAHA ASLI FIX ---
        // 3. Pehle check karo ki user ka loan abhi bhi "Approved" hai ya nahi
        if (user.status !== "Approved") {
          console.log(
            `Skipping user ${user.mobileNumber}, status is '${user.status}', not 'Approved'.`
          );
          continue; // Is user ko chhod do (Reject ho chuka hai)
        }
        // --- FIX ENDS ---

        const userEmail = user.accountDetails.personalEmail;
        const userName = user.accountDetails.pancard || user.mobileNumber;

        if (!userEmail || !userEmail.includes("@")) {
          console.log(`Skipping user ${userName}, invalid email: ${userEmail}`);
          continue;
        }

        // 4. Har user ki saari EMIs check karo
        for (const emi of schedule.emis) {
          const emiDueDate = new Date(emi.dueDate);
          emiDueDate.setHours(0, 0, 0, 0);

          // 5. Condition Check Karo
          if (
            emi.status === "Pending" &&
            emiDueDate <= futureDate &&
            emiDueDate >= today
          ) {
            console.log(
              `Reminder bhej raha hai: User ${userEmail}, EMI Due: ${emi.dueDate}`
            );

            // 6. Email Bhejo
            const emailBody = createEmailBody(
              userName,
              emi.emiAmount,
              emi.dueDate
            );
            sendEmail(
              userEmail,
              "Urgent: Your EMI Payment is Due Soon",
              emailBody
            );
          }
        }
      }
      console.log(
        "--- EMI Agent ka kaam poora hua. Agle minute phir chalega. ---"
      );
    } catch (err) {
      console.error("EMI Agent Error:", err.message);
    }
  });
};

module.exports = { startEmiReminderAgent };
