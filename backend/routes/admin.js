// backend/routes/admin.js (Poora Sahi Code)
const express = require("express");
const router = express.Router();
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Parser } = require("json2csv");
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");

// 1. (FIX) Email functions ko import karo
const {
  sendApprovedEmail,
  sendRejectedEmail,
} = require("../config/emailService");

// Models
const AdminUser = require("../models/AdminUser");
const Transaction = require("../models/Transaction");
const User = require("../models/User");
const Query = require("../models/Query");
const {
  runCollectionScan,
  runGoldenCustomerScan,
} = require("../services/cronJobs");
const RepaymentSchedule = require("../models/RepaymentSchedule");
const { calculateEMI, calculateLateFees } = require("../config/utils");
const RecoveryLog = require("../models/RecoveryLog");
const InterestRule = require("../models/InterestRule");

// Middleware
const { adminAuth, superAdminAuth } = require("../middleware/adminAuth");

const JWT_SECRET = "gR8DQVVEWV82I3z3";

// --- Route 1: Admin Login ---
router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  try {
    const admin = await AdminUser.findOne({ email });
    if (!admin) {
      return res.status(404).json({ error: "Admin not found" });
    }
    const isMatch = await admin.matchPassword(password);
    if (!isMatch) {
      return res.status(400).json({ error: "Invalid credentials" });
    }
    const token = jwt.sign(
      { adminId: admin._id, role: admin.role },
      JWT_SECRET,
      { expiresIn: "8h" }
    );
    res.json({
      success: true,
      token: token,
      admin: { email: admin.email, role: admin.role },
    });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

/* --- (Temporary) Register SuperAdmin Route ---
router.post("/register-superadmin", async (req, res) => {
   // ... (code)
});
*/

// --- Route 2: Saari loan applications dekho (Koi bhi admin) ---
router.get("/all-applications", adminAuth, async (req, res) => {
  try {
    let query = {};

    // YEH HAI ASLI LOGIC
    if (req.admin.role !== "superAdmin") {
      // FIX: String ID ko Mongoose ObjectId mein convert karo
      query = { assignedTo: new mongoose.Types.ObjectId(req.admin.adminId) };
    }

    const applications = await User.find(query)
      .populate("sourcedBy", "email")
      .populate("assignedTo", "email")
      .populate("processedBy", "email")
      .select(
        "mobileNumber status currentStep accountDetails createdAt sourcedBy assignedTo processedBy"
      )
      .sort({ createdAt: -1 });

    // Agar SuperAdmin ne cases assign kiye hain, toh ab dikh jaayenge
    res.json(applications);
  } catch (err) {
    console.error("Error in /all-applications route:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 3: Application ka status badlo (Custom Loan Fix) ---
router.put("/update-status/:userId", adminAuth, async (req, res) => {
  const { newStatus } = req.body;
  const adminId = req.admin.adminId;

  if (!["Pending", "Approved", "Rejected"].includes(newStatus)) {
    return res.status(400).json({ error: "Invalid status" });
  }

  try {
    // 1. Pehle User ko find karo
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: "User application not found" });
    }

    // User ki details (email/name) pehle hi nikaal lo
    const userEmail = user.accountDetails.personalEmail;
    const userName = user.accountDetails.pancard;

    // --- 2. AGAR LOAN APPROVE HO RAHA HAI ---
    if (newStatus === "Approved") {
      const existingSchedule = await RepaymentSchedule.findOne({
        userId: user._id,
      });

      if (existingSchedule) {
        // Schedule pehle se hai, status update karke aage badho
        user.status = newStatus;
        user.processedBy = adminId;
        await user.save();
      } else {
        // Schedule nahi hai, toh banao
        const loanDetails = user.accountDetails.selectedLoan;

        if (!loanDetails || !loanDetails.amount || !loanDetails.tenure) {
          return res.status(400).json({
            error: "User has incomplete loan details (amount/tenure missing).",
          });
        }

        const principal = loanDetails.amount;
        const tenureMonths = loanDetails.tenure;
        let annualRate;

        // Custom loan fix
        if (
          loanDetails.interest === null ||
          loanDetails.interest === undefined
        ) {
          console.log(
            "Custom loan detected, applying default 14% interest rate."
          );
          annualRate = 14.0;
          user.accountDetails.selectedLoan.interest = 14.0;
          user.markModified("accountDetails");
        } else {
          annualRate = loanDetails.interest;
        }
        if (user.referredBy && user.status !== "Approved") {
          console.log(
            `User ${user.mobileNumber} was referred by ${user.referredBy}. Processing commission...`
          );

          const referrerId = user.referredBy; // User A's ID
          const commissionAmount = 250; // ₹250

          // 1. User A (referrer) ke earnings update karo
          await User.findByIdAndUpdate(referrerId, {
            $inc: { referralEarnings: commissionAmount }, // $inc se amount add karo
          });

          const newTransaction = new Transaction({
            userId: referrerId, // Paisa User A ko mila
            referredUserId: user._id, // User B ki wajah se
            amount: commissionAmount,
            type: "REFERRAL_BONUS",
            status: "Pending", // SuperAdmin isse baad mein 'Completed' karega
          });
          await newTransaction.save();

          console.log(
            `Successfully paid ₹${commissionAmount} commission to user ${referrerId}`
          );
        }

        const monthlyEMI = calculateEMI(principal, annualRate, tenureMonths);

        let emiList = [];
        let today = new Date();
        for (let i = 1; i <= tenureMonths; i++) {
          let dueDate = new Date(today.getFullYear(), today.getMonth() + i, 5);
          emiList.push({
            emiAmount: monthlyEMI,
            dueDate: dueDate,
            status: "Pending",
          });
        }

        const newSchedule = new RepaymentSchedule({
          userId: user._id,
          approvedBy: adminId,
          loanAmount: principal,
          annualInterestRate: annualRate,
          tenureInMonths: tenureMonths,
          monthlyEMI: monthlyEMI,
          emis: emiList,
        });

        await newSchedule.save();

        // (NAYA) Schedule ko email mein bhejne ke liye 'finalSchedule' mein daalo
        sendApprovedEmail(userEmail, userName, newSchedule);
      }
    } else if (newStatus === "Rejected") {
      // (NAYA) Rejected Email Bhejo
      sendRejectedEmail(userEmail, userName);
    }
    // --- END NAYA LOGIC ---

    // 3. Ab User ka status update karo
    user.status = newStatus;
    user.processedBy = adminId;
    await user.save();

    // 4. Automatic Query/Notification bhejo
    let subject, message;
    if (newStatus === "Approved") {
      subject = "Your Application is Approved!";
      message =
        "Congratulations! Your loan has been approved. Please check 'My Repayments' section for your EMI schedule.";
    } else if (newStatus === "Rejected") {
      subject = "Your Application Status: Rejected";
      message =
        "We regret to inform you that your application could not be approved at this time. Please contact support for more details.";
    }

    if (subject) {
      const newQuery = new Query({
        user: user._id,
        assignedTo: adminId,
        subject: subject,
        status: "Closed",
        messages: [{ sender: "Admin", text: message }],
        isReadByUser: false,
      });
      await newQuery.save();

      const targetUserId = user._id.toString();
      const notificationData = { subject, message };
      req.io.to(targetUserId).emit("new_notification", notificationData);
    }

    res.json({ success: true, message: `Status updated to ${newStatus}` });
  } catch (err) {
    console.error("UPDATE STATUS ERROR:", err.message);
    res.status(500).json({ error: "Server error: " + err.message });
  }
});

// --- Route 4: Saare employees (admins) dekho (Sirf SuperAdmin) ---
router.get("/all-employees", superAdminAuth, async (req, res) => {
  try {
    const employees = await AdminUser.find({
      _id: { $ne: req.admin.adminId },
    }).select("email role createdAt referralCode");
    res.json(employees);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 5: Naya Employee (Admin) banana (Sirf SuperAdmin) ---
router.post("/create-employee", superAdminAuth, async (req, res) => {
  try {
    // 1. 'role' ko bhi body se nikalo
    const { email, password, referralCode, role } = req.body;

    if (!email || !password || !referralCode) {
      return res.status(400).json({ error: "All fields are required." });
    }

    // 2. Valid roles check karo (SuperAdmin koi API se hack na kar le)
    const validRoles = ["admin", "recoveryAgent"];
    const assignedRole = validRoles.includes(role) ? role : "admin"; // Default to 'admin' if invalid

    // 3. Duplicate check
    const existingEmail = await AdminUser.findOne({ email });
    if (existingEmail)
      return res.status(400).json({ error: "Email already in use." });

    const existingReferral = await AdminUser.findOne({ referralCode });
    if (existingReferral)
      return res.status(400).json({ error: "Referral code already in use." });

    // 4. Save new user with selected ROLE
    const newAdmin = new AdminUser({
      email,
      password,
      referralCode,
      role: assignedRole, // <--- YEH IMPORTANT HAI
    });

    await newAdmin.save();
    res
      .status(201)
      .json({ success: true, message: `New ${assignedRole} created.` });
  } catch (err) {
    console.error("Create Employee Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 6: Employee (Admin) ko delete karna (Sirf SuperAdmin) ---
router.delete("/delete-employee/:adminId", superAdminAuth, async (req, res) => {
  try {
    const adminToDelete = await AdminUser.findById(req.params.adminId);
    if (!adminToDelete) {
      return res.status(404).json({ error: "Admin user not found." });
    }
    if (adminToDelete.role === "superAdmin") {
      return res.status(403).json({ error: "Cannot delete a SuperAdmin." });
    }
    await AdminUser.findByIdAndDelete(req.params.adminId);
    res.json({ success: true, message: "Employee deleted." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Route 7: Application Assign karna (Sirf SuperAdmin) ---
router.put("/assign-application", superAdminAuth, async (req, res) => {
  const { applicationId, employeeId } = req.body;
  try {
    if (!applicationId || !employeeId) {
      return res
        .status(400)
        .json({ error: "Application ID and Employee ID are required." });
    }
    const employee = await AdminUser.findById(employeeId);
    if (!employee) {
      return res.status(404).json({ error: "Employee (admin) not found." });
    }
    const application = await User.findById(applicationId);
    if (!application) {
      return res.status(404).json({ error: "User application not found." });
    }
    await User.findByIdAndUpdate(applicationId, {
      $set: { assignedTo: employee._id },
    });
    res.json({ success: true, message: "Application assigned." });
  } catch (err) {
    console.error("Assign Application Error:", err.message);
    res.status(500).json({ error: "Server error during assignment" });
  }
});

// --- Route 8: Get Employee Stats (Sirf SuperAdmin) ---
router.get("/employee-stats", superAdminAuth, async (req, res) => {
  try {
    const employees = await AdminUser.find({ role: "admin" })
      .select("email")
      .lean();
    const stats = await User.aggregate([
      { $match: { assignedTo: { $ne: null } } },
      {
        $group: {
          _id: "$assignedTo",
          totalAssigned: { $sum: 1 },
          pending: { $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] } },
          approved: {
            $sum: { $cond: [{ $eq: ["$status", "Approved"] }, 1, 0] },
          },
          rejected: {
            $sum: { $cond: [{ $eq: ["$status", "Rejected"] }, 1, 0] },
          },
        },
      },
    ]);
    const statsMap = new Map();
    stats.forEach((stat) => statsMap.set(stat._id.toString(), stat));
    const mergedStats = employees.map((emp) => {
      const empStats = statsMap.get(emp._id.toString());
      return {
        _id: emp._id,
        email: emp.email,
        totalAssigned: empStats?.totalAssigned || 0,
        pending: empStats?.pending || 0,
        approved: empStats?.approved || 0,
        rejected: empStats?.rejected || 0,
      };
    });
    res.json(mergedStats);
  } catch (err) {
    console.error("Stats Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 9: Get Single Application Details (Koi bhi admin) ---
router.get("/application/:userId", adminAuth, async (req, res) => {
  try {
    const application = await User.findById(req.params.userId)
      .populate("sourcedBy", "email")
      .populate("assignedTo", "email")
      .populate("processedBy", "email")
      .select("-__v")
      .lean();
    if (!application) {
      return res.status(404).json({ error: "Application not found" });
    }
    const schedule = await RepaymentSchedule.findOne({
      userId: req.params.userId,
    })
      .select("isAgreementAccepted")
      .lean();
    application.isAgreementAccepted = schedule
      ? schedule.isAgreementAccepted
      : false;

    if (
      req.admin.role !== "superAdmin" &&
      application.assignedTo?._id.toString() !== req.admin.adminId
    ) {
      return res
        .status(403)
        .json({ error: "You are not assigned to this application." });
    }

    res.json(application);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Server error" }); // <-- 2. (FIX) YEH 5G THA
  }
});

router.get("/golden-customers", superAdminAuth, async (req, res) => {
  try {
    console.log("--- DEBUG: Golden Customers Route HIT! ---");

    // 1. Simplest possible Mongoose query:
    const goldenUsers = await User.find({
      "preApprovedOffer.status": "Generated", // Simple dot notation match
    })
      // 2. .lean() ko HATA diya (taaki Mongoose poora document laaye)
      .select("mobileNumber accountDetails preApprovedOffer");

    if (!goldenUsers || goldenUsers.length === 0) {
      console.log(
        "--- DEBUG: Database mein 'Generated' status waala koi user nahi mila. (0 FOUND)"
      );
      return res.json([]);
    }

    console.log(
      `--- DEBUG: Database se seedha ${goldenUsers.length} 'Golden' user mile. (SUCCESS)`
    );

    // 3. Data ko saaf karke frontend ko bhejo
    const report = goldenUsers.map((user) => ({
      userId: user._id,
      mobileNumber: user.mobileNumber,
      // Ab .lean() nahi hai, isliye optional chaining ki zaroorat nahi
      pancard: user.accountDetails.pancard || "N/A",
      offerAmount: user.preApprovedOffer.offerAmount,
      offerTenure: user.preApprovedOffer.offerTenure,
      offerInterestRate: user.preApprovedOffer.offerInterestRate,
      generatedAt: user.preApprovedOffer.generatedAt,
    }));

    res.json(report);
  } catch (err) {
    console.error("Golden Customers Report Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});
router.put("/request-correction/:userId", adminAuth, async (req, res) => {
  const { stepToUnlock, reason } = req.body;
  if (!stepToUnlock || !reason) {
    return res
      .status(400)
      .json({ error: "Step number and reason are required." });
  }
  try {
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: "User application not found." });
    }
    const step = parseInt(stepToUnlock);
    let updateQuery = {
      $set: {
        status: "ActionRequired",
        currentStep: step,
        "reUploadRequest.stepToUnlock": step,
        "reUploadRequest.reason": reason,
        "reUploadRequest.requestedAt": new Date(),
      },
      $unset: {},
    };

    if (step === 3) {
      updateQuery.$unset["accountDetails.selectedLoan"] = "";
      await RepaymentSchedule.deleteOne({ userId: req.params.userId });
      console.log(
        `User ${req.params.userId} sent back to Step 3. Old repayment schedule deleted.`
      );
    }
    if (step === 2) updateQuery.$unset.selfieImage = "";
    if (step === 4) updateQuery.$unset["accountDetails.references"] = "";
    if (step === 5) updateQuery.$unset["accountDetails.residenceProof"] = "";
    if (step === 6) updateQuery.$unset["accountDetails.ekycDetails"] = "";
    if (step === 7) updateQuery.$unset["accountDetails.uploadedDocuments"] = "";
    if (step === 8) updateQuery.$unset["accountDetails.bankStatement"] = "";
    if (step === 9) updateQuery.$unset["accountDetails.bankDetails"] = "";

    await User.findByIdAndUpdate(req.params.userId, updateQuery);

    const newQuery = new Query({
      user: req.params.userId,
      assignedTo: req.admin.adminId,
      subject: `Action Required for Step ${stepToUnlock}`,
      status: "Open",
      messages: [{ sender: "Admin", text: reason }],
      isReadByUser: false,
    });
    await newQuery.save();

    const targetUserId = req.params.userId;
    const notificationData = {
      subject: `Action Required for Step ${stepToUnlock}`,
      message: reason,
    };
    req.io.to(targetUserId).emit("new_notification", notificationData);

    res.json({ success: true, message: "Correction request sent to user." });
  } catch (err) {
    console.error("Request Correction Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 11: SuperAdmin - Reset Employee Password ---
router.put(
  "/reset-employee-password/:adminId",
  superAdminAuth,
  async (req, res) => {
    const { newPassword } = req.body;
    if (!newPassword) {
      return res.status(400).json({ error: "New password is required." });
    }
    try {
      const admin = await AdminUser.findById(req.params.adminId);
      if (!admin) {
        return res.status(404).json({ error: "Employee not found." });
      }
      admin.password = newPassword;
      await admin.save();
      res.json({ success: true, message: "Employee password has been reset." });
    } catch (err) {
      console.error("Password Reset Error:", err.message);
      res.status(500).json({ error: "Server error" });
    }
  }
);

// --- Route 12: SuperAdmin - Edit User Application Details ---
router.put("/edit-user/:userId", superAdminAuth, async (req, res) => {
  const { accountDetails } = req.body;
  if (!accountDetails) {
    return res
      .status(400)
      .json({ error: "Account details object is required." });
  }
  try {
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: "User application not found." });
    }
    user.accountDetails = accountDetails;
    await user.save();
    res.json({ success: true, message: "User application details updated." });
  } catch (err) {
    console.error("Edit User Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 13: SuperAdmin - Delete User Application ---
router.delete("/delete-user/:userId", superAdminAuth, async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: "User application not found" });
    }
    res.json({
      success: true,
      message: "User application permanently deleted.",
    });
  } catch (err) {
    console.error("Delete User Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 14: Admin gets all queries ---
router.get("/all-queries", adminAuth, async (req, res) => {
  try {
    let query = {};
    if (req.admin.role !== "superAdmin") {
      query = { assignedTo: req.admin.adminId };
    }
    const queries = await Query.find(query)
      .populate("user", "mobileNumber")
      .select("subject status user createdAt updatedAt")
      .sort({ updatedAt: -1 });
    res.json(queries);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 15: Admin gets one query thread ---
router.get("/query/:queryId", adminAuth, async (req, res) => {
  try {
    const query = await Query.findById(req.params.queryId).populate(
      "user",
      "mobileNumber"
    );
    if (!query) {
      return res.status(404).json({ error: "Query not found" });
    }
    if (
      req.admin.role !== "superAdmin" &&
      query.assignedTo?.toString() !== req.admin.adminId
    ) {
      return res
        .status(403)
        .json({ error: "You are not assigned to this query." });
    }
    res.json(query);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 16: Admin replies to a query ---
router.post("/reply/:queryId", adminAuth, async (req, res) => {
  const { text } = req.body;
  if (!text) {
    return res.status(400).json({ error: "Message text is required." });
  }
  try {
    const query = await Query.findById(req.params.queryId);
    if (!query) {
      return res.status(404).json({ error: "Query not found" });
    }
    query.messages.push({
      sender: "Admin",
      text: text,
    });
    query.isReadByUser = false;
    query.status = "Open";
    await query.save();

    const targetUserId = query.user.toString();
    const notificationData = {
      subject: `New reply for: ${query.subject}`,
      message: text,
    };
    req.io.to(targetUserId).emit("new_notification", notificationData);

    res.json({ success: true, message: "Admin reply added." });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 17: Admin closes a query ---
router.put("/query/close/:queryId", adminAuth, async (req, res) => {
  try {
    const query = await Query.findById(req.params.queryId);
    if (!query) {
      return res.status(404).json({ error: "Query not found" });
    }
    query.status = "Closed";
    await query.save();
    res.json({ success: true, message: "Query has been closed." });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 18: Financial Report ---
router.get("/financial-report", superAdminAuth, async (req, res) => {
  try {
    const schedules = await RepaymentSchedule.find({})
      .populate("userId", "mobileNumber")
      .lean();

    let grandTotalDisbursed = 0;
    let grandTotalCollected = 0;
    let grandTotalExpectedProfit = 0;
    let grandTotalCollectedProfit = 0;
    let grandTotalLateFeesCollected = 0;

    const processedSchedules = schedules.map((schedule) => {
      grandTotalDisbursed += schedule.loanAmount;

      const scheduleExpectedProfit =
        schedule.monthlyEMI * schedule.tenureInMonths - schedule.loanAmount;
      grandTotalExpectedProfit += scheduleExpectedProfit;

      let scheduleCollected = 0;
      let scheduleCollectedProfit = 0;
      let totalLateFees = 0;
      const profitPerEMI = scheduleExpectedProfit / schedule.tenureInMonths;

      schedule.emis = schedule.emis.map((emi) => {
        const fees = calculateLateFees(emi, schedule.loanAmount);
        emi.lateFeesApplied = fees;
        totalLateFees += fees;

        if (emi.status === "Paid") {
          scheduleCollected += emi.emiAmount;
          scheduleCollectedProfit += profitPerEMI;
          grandTotalLateFeesCollected += emi.lateFeesApplied || 0;
        }
        return emi;
      });

      grandTotalCollected += scheduleCollected;
      grandTotalCollectedProfit += scheduleCollectedProfit;
      const hasOverdue = schedule.emis.some((e) => e.status === "Overdue");
      return {
        _id: schedule._id,
        userId: schedule.userId._id,
        userMobile: schedule.userId.mobileNumber || "N/A",
        loanAmount: schedule.loanAmount,
        status: schedule.emis.every((e) => e.status === "Paid")
          ? "Completed"
          : "Ongoing",
        expectedProfit: scheduleExpectedProfit,
        collectedProfit: scheduleCollectedProfit,
        remainingProfit: scheduleExpectedProfit - scheduleCollectedProfit,
        totalLateFees: totalLateFees,
        emis: schedule.emis,
        hasOverdue: hasOverdue,
      };
    });

    res.json({
      aggregateStats: {
        totalDisbursed: Math.round(grandTotalDisbursed),
        totalCollected: Math.round(grandTotalCollected),
        totalExpectedProfit: Math.round(grandTotalExpectedProfit),
        totalLateFeesCollected: Math.round(grandTotalLateFeesCollected),
        totalCollectedProfit: Math.round(grandTotalCollectedProfit),
      },
      detailedSchedules: processedSchedules,
    });
  } catch (err) {
    console.error("Financial Report Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 19: Export CSV ---
router.get("/export-csv", superAdminAuth, async (req, res) => {
  try {
    const applications = await User.find({})
      .populate("sourcedBy", "email")
      .populate("assignedTo", "email")
      .populate("processedBy", "email")
      .lean();

    if (!applications.length) {
      return res.status(404).json({ error: "No applications to export." });
    }

    console.log(`Found ${applications.length} applications to export.`);

    const flattenedData = applications.map((app) => {
      const details = app.accountDetails || {};
      const loan = details.selectedLoan || {};
      const references = details.references || [{}, {}];
      const bank = details.bankDetails || {};

      return {
        User_ID: app._id.toString(),
        Mobile_Number: app.mobileNumber,
        Status: app.status,
        Current_Step: app.currentStep,
        Application_Date: app.createdAt
          ? app.createdAt.toLocaleDateString("en-IN")
          : "N/A",
        PAN_Card: details.pancard,
        DOB: details.dob,
        Gender: details.gender,
        Personal_Email: details.personalEmail,
        Employment_Type: details.employmentType,
        Company_Name: details.companyName,
        Monthly_Income: details.netMonthlyIncome,
        PIN_Code: details.pinCode,
        City: details.city,
        State: details.state,
        CIBIL_Score: app.cibilScore,
        Loan_Type: loan.loanType,
        Loan_Amount: loan.amount,
        Loan_Tenure_Months: loan.tenure,
        Interest_Rate_Percent: loan.interest,
        Ref1_Name: references[0]?.name,
        Ref1_Mobile: references[0]?.mobile,
        Ref2_Name: references[1]?.name,
        Ref2_Mobile: references[1]?.mobile,
        Account_Holder_Name: bank.accountHolderName,
        Account_Number: bank.accountNumber,
        IFSC_Code: bank.ifscCode,
        Sourced_By_Agent: app.sourcedBy ? app.sourcedBy.email : "Organic",
        Assigned_To_Employee: app.assignedTo
          ? app.assignedTo.email
          : "Unassigned",
        Processed_By: app.processedBy ? app.processedBy.email : "N/A",
      };
    });

    const fields = Object.keys(flattenedData[0]);
    const json2csvParser = new Parser({ fields });
    const csv = json2csvParser.parse(flattenedData);

    res.header("Content-Type", "text/csv");
    res.attachment("all_loan_applications.csv");
    res.send(csv);
  } catch (err) {
    console.error("CSV Export Error:", err.message);
    res.status(500).json({ error: "Server error during CSV export." });
  }
});

// --- Route 20: Export PDF ---
router.get("/export-pdf/:userId", superAdminAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).lean();
    if (!user) {
      return res.status(404).json({ error: "Application not found." });
    }

    console.log(`Generating PDF for user: ${user.mobileNumber}`);
    const doc = new PDFDocument({ margin: 50 });
    const filename = `Application_${user.mobileNumber}.pdf`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/pdf");
    doc.pipe(res);

    doc
      .fontSize(20)
      .font("Helvetica-Bold")
      .text("Loan Application Report", { align: "center" });
    doc.moveDown(2);

    const addSection = (title, data) => {
      doc.fontSize(16).font("Helvetica-Bold").text(title, { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(10).font("Helvetica");
      data.forEach((item) => {
        doc
          .text(item.label + ": ", {
            continued: true,
            stroke: true,
            opacity: 0.7,
          })
          .font("Helvetica-Bold")
          .text(item.value || "N/A");
      });
      doc.moveDown(1.5);
    };

    addSection("Personal Information", [
      { label: "Mobile Number", value: user.mobileNumber },
      { label: "Status", value: user.status },
      { label: "CIBIL Score", value: user.cibilScore },
      { label: "PAN Card", value: user.accountDetails?.pancard },
      { label: "Email", value: user.accountDetails?.personalEmail },
      { label: "DOB", value: user.accountDetails?.dob },
      { label: "Employment", value: user.accountDetails?.employmentType },
      {
        label: "Income",
        value: `Rs. ${user.accountDetails?.netMonthlyIncome}`,
      },
    ]);
    addSection("Loan Details", [
      {
        label: "Loan Type",
        value: user.accountDetails?.selectedLoan?.loanType,
      },
      {
        label: "Amount",
        value: `Rs. ${user.accountDetails?.selectedLoan?.amount}`,
      },
      {
        label: "Tenure",
        value: `${user.accountDetails?.selectedLoan?.tenure} months`,
      },
      {
        label: "Interest",
        value: `${user.accountDetails?.selectedLoan?.interest || "N/A"} %`,
      },
    ]);
    addSection("Bank Details", [
      {
        label: "Account Holder",
        value: user.accountDetails?.bankDetails?.accountHolderName,
      },
      {
        label: "Account Number",
        value: user.accountDetails?.bankDetails?.accountNumber,
      },
      { label: "IFSC Code", value: user.accountDetails?.bankDetails?.ifscCode },
    ]);

    doc.addPage();
    doc
      .fontSize(16)
      .font("Helvetica-Bold")
      .text("Uploaded Documents", { underline: true });
    doc.moveDown(1);

    const addImageOrLink = (label, filePath) => {
      doc.fontSize(12).font("Helvetica-Bold").text(label);
      if (filePath) {
        try {
          const fullPath = filePath;
          if (fs.existsSync(fullPath)) {
            if (path.extname(fullPath).toLowerCase() === ".pdf") {
              doc
                .fontSize(10)
                .font("Helvetica")
                .text(`File: ${path.basename(fullPath)} (Uploaded PDF)`, {
                  color: "blue",
                  link: `file://${fullPath}`,
                });
              doc.moveDown(1);
            } else {
              doc.image(fullPath, { fit: [200, 200], align: "left" });
              doc.moveDown(1);
            }
          } else {
            doc
              .fontSize(10)
              .font("Helvetica")
              .text("File not found on server.", { color: "red" });
            doc.moveDown(1);
          }
        } catch (e) {
          doc
            .fontSize(10)
            .font("Helvetica")
            .text(`Error loading file: ${e.message}`, { color: "red" });
          doc.moveDown(1);
        }
      } else {
        doc.fontSize(10).font("Helvetica").text("Not Uploaded.");
        doc.moveDown(1);
      }
    };

    doc.fontSize(12).font("Helvetica-Bold").text("Live Selfie");
    if (user.selfieImage) {
      const base64Data = user.selfieImage.split(";base64,").pop();
      const imgBuffer = Buffer.from(base64Data, "base64");
      doc.image(imgBuffer, { fit: [200, 200], align: "left" });
      doc.moveDown(1);
    } else {
      doc.fontSize(10).font("Helvetica").text("Not Uploaded.");
      doc.moveDown(1);
    }

    addImageOrLink(
      "Residence Proof",
      user.accountDetails?.residenceProof?.filePath
    );
    addImageOrLink(
      "Photograph",
      user.accountDetails?.uploadedDocuments?.photograph
    );
    addImageOrLink(
      "English Signature",
      user.accountDetails?.uploadedDocuments?.signatureEng
    );
    addImageOrLink(
      "Hindi Signature",
      user.accountDetails?.uploadedDocuments?.signatureHin
    );
    addImageOrLink(
      "Passbook/Cheque",
      user.accountDetails?.bankDetails?.passbookImageUrl
    );

    doc.end();
  } catch (err) {
    console.error("PDF Export Error:", err.message);
    res.status(500).json({ error: "Server error during PDF export." });
  }
});
router.get("/referrals/:userId", async (req, res) => {
  try {
    const transactions = await Transaction.find({ userId: req.params.userId })
      .populate("referredUserId", "mobileNumber")
      .sort({ createdAt: -1 });

    res.json(transactions);
  } catch (err) {
    console.error("Error fetching referral transactions:", err);
    res.status(500).json({ message: "Server error" });
  }
});

// --- Route 21: Add Internal Remark ---
router.post("/add-remark/:userId", adminAuth, async (req, res) => {
  const { note } = req.body;
  if (!note) {
    return res.status(400).json({ error: "Note text is required." });
  }
  try {
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: "Application not found." });
    }
    const newRemark = {
      adminId: req.admin.adminId,
      adminEmail: "Loading...", // Placeholder
      note: note,
    };
    const admin = await AdminUser.findById(req.admin.adminId).select("email");
    if (admin) {
      newRemark.adminEmail = admin.email;
    }
    user.internalRemarks.push(newRemark);
    await user.save();
    res.status(201).json(user.internalRemarks);
  } catch (err) {
    console.error("Add Remark Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 22: Admin Forgot Password - Send OTP ---
router.post("/forgot-password/send-otp", async (req, res) => {
  const { email } = req.body;
  const adminOtpStore = {}; // (Note: Yeh har call par reset ho jaayega, isse upar define karna hai)
  try {
    const admin = await AdminUser.findOne({ email });
    if (!admin) {
      return res
        .status(404)
        .json({ error: "Admin with this email not found." });
    }
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    adminOtpStore[email] = otp;
    console.log(`--- ADMIN OTP FOR ${email} IS: ${otp} ---`);
    res.json({ success: true, message: "OTP sent (check backend console)" });
  } catch (err) {
    console.error("Admin Send OTP Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- Route 23: Admin Forgot Password - Reset ---
router.post("/forgot-password/reset-password", async (req, res) => {
  const { email, otp, newPassword } = req.body;
  const adminOtpStore = {}; // (Note: Yeh bhi upar define hona chahiye)
  if (!email || !otp || !newPassword) {
    return res
      .status(400)
      .json({ error: "Email, OTP, and new password are required." });
  }
  try {
    if (adminOtpStore[email] && adminOtpStore[email] === otp) {
      const admin = await AdminUser.findOne({ email });
      if (!admin) {
        return res.status(404).json({ error: "Admin not found." });
      }
      admin.password = newPassword;
      await admin.save();
      delete adminOtpStore[email];
      res.json({
        success: true,
        message: "Password has been reset successfully. Please login.",
      });
    } else {
      res.status(400).json({ error: "Wrong or expired OTP!" });
    }
  } catch (err) {
    console.error("Admin Reset Password Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/payout-requests", superAdminAuth, async (req, res) => {
  try {
    // Woh transactions dhoondo jo 'Requested' hain
    const requests = await Transaction.find({ status: "Requested" })
      .populate(
        "userId",
        "mobileNumber accountDetails.pancard accountDetails.bankDetails"
      ) // Bank details bhi chahiye payment ke liye
      .populate("referredUserId", "mobileNumber")
      .sort({ updatedAt: 1 }); // Jo pehle request aayi woh pehle dikhe

    res.json(requests);
  } catch (err) {
    console.error("Fetch Payout Requests Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// --- ROUTE: Approve Payout (Mark as Completed) ---
router.put("/approve-payout/:txnId", superAdminAuth, async (req, res) => {
  try {
    const transaction = await Transaction.findById(req.params.txnId);
    if (!transaction) {
      return res.status(404).json({ error: "Transaction not found." });
    }

    if (transaction.status !== "Requested") {
      return res
        .status(400)
        .json({ error: "Can only approve 'Requested' transactions." });
    }

    transaction.status = "Completed";
    await transaction.save();

    // Optional: User ko notification bhejo ki paisa mil gaya
    // sendNotification(transaction.userId, "Payout Processed", "Your referral bonus of ₹250 has been sent to your bank.");

    res.json({ success: true, message: "Payout marked as completed." });
  } catch (err) {
    console.error("Approve Payout Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/payout-history", superAdminAuth, async (req, res) => {
  try {
    const history = await Transaction.find({
      status: "Completed",
      type: "REFERRAL_BONUS",
    })
      .populate("userId", "mobileNumber accountDetails.pancard")
      .populate("referredUserId", "mobileNumber")
      .sort({ updatedAt: -1 }) // Latest completed first
      .limit(100); // Last 100 transactions only (performance ke liye)

    res.json(history);
  } catch (err) {
    console.error("Fetch Payout History Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// 2. PUT: Bulk Approve Payouts
router.put("/approve-payout-bulk", superAdminAuth, async (req, res) => {
  const { txnIds } = req.body; // Frontend se IDs ka array aayega: ['id1', 'id2']

  if (!txnIds || !Array.isArray(txnIds) || txnIds.length === 0) {
    return res.status(400).json({ error: "No transactions selected." });
  }

  try {
    // 1. Update all selected transactions
    const result = await Transaction.updateMany(
      { _id: { $in: txnIds }, status: "Requested" },
      { $set: { status: "Completed" } }
    );

    // 6. FEATURE: Automated Notifications (Placeholder)
    // Yahan tum loop chala kar sabko email bhej sakte ho agar chaho toh.
    // txnIds.forEach(async (id) => {
    //    const txn = await Transaction.findById(id).populate('userId');
    //    sendPayoutSuccessEmail(txn.userId.email, txn.amount);
    // });

    res.json({
      success: true,
      message: `Successfully approved ${result.modifiedCount} payouts.`,
    });
  } catch (err) {
    console.error("Bulk Approve Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// 1. Create New Rule
router.post("/interest-rules", superAdminAuth, async (req, res) => {
  const { minCibil, maxCibil, rate } = req.body;
  try {
    if (!minCibil || !maxCibil || !rate) {
      return res.status(400).json({ error: "All fields are required" });
    }
    // Basic validation: min should be less than max
    if (Number(minCibil) >= Number(maxCibil)) {
      return res
        .status(400)
        .json({ error: "Min CIBIL must be less than Max CIBIL" });
    }

    const newRule = new InterestRule({ minCibil, maxCibil, rate });
    await newRule.save();
    res.json({ success: true, message: "Interest rule created." });
  } catch (err) {
    // Catch duplicate key error (roughly)
    if (err.code === 11000) {
      return res
        .status(400)
        .json({ error: "A rule starting with this CIBIL already exists." });
    }
    res.status(500).json({ error: err.message });
  }
});

// 2. Get All Rules
router.get("/interest-rules", superAdminAuth, async (req, res) => {
  try {
    // Sort by CIBIL Score descending (Highest first)
    const rules = await InterestRule.find({}).sort({ minCibil: -1 });
    res.json(rules);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// 3. Delete Rule
router.delete("/interest-rules/:id", superAdminAuth, async (req, res) => {
  try {
    await InterestRule.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: "Rule deleted." });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/risk-report", superAdminAuth, async (req, res) => {
  try {
    const report = await User.aggregate([
      // 1. Sirf wahi users lo jo 'Approved' hain aur kisi ne process kiye hain
      { $match: { status: "Approved", processedBy: { $ne: null } } },

      // 2. Employee (processedBy) ke hisaab se group karo
      {
        $group: {
          _id: "$processedBy", // Employee ID
          totalApproved: { $sum: 1 }, // Total kitne approve kiye
          totalNPA: {
            $sum: { $cond: [{ $eq: ["$isNPA", true] }, 1, 0] }, // Unme se kitne NPA nikle
          },
        },
      },

      // 3. Employee ki details (email) laane ke liye join karo
      {
        $lookup: {
          from: "adminusers", // Admin collection ka naam
          localField: "_id",
          foreignField: "_id",
          as: "employeeDetails",
        },
      },

      // 4. Data saaf karo
      {
        $project: {
          email: { $arrayElemAt: ["$employeeDetails.email", 0] },
          totalApproved: 1,
          totalNPA: 1,
          // NPA Rate calculate karo: (NPA / Total) * 100
          npaRate: {
            $multiply: [{ $divide: ["$totalNPA", "$totalApproved"] }, 100],
          },
        },
      },

      // 5. Sabse zyada risky employee upar dikhe (Descending NPA Rate)
      { $sort: { npaRate: -1 } },
    ]);

    res.json(report);
  } catch (err) {
    console.error("Risk Report Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

const calculatePotentialEMI = (principal, rate, tenureMonths) => {
  const r = rate / 12 / 100; // Monthly interest rate
  const emi =
    (principal * r * Math.pow(1 + r, tenureMonths)) /
    (Math.pow(1 + r, tenureMonths) - 1);
  return Math.round(emi);
};

// --- AI RISK ENGINE ROUTE ---
router.post("/run-ai-check/:userId", adminAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.userId);
    if (!user) return res.status(404).json({ error: "User not found" });

    // 1. DATA GATHERING
    const cibil = user.cibilScore || 0;
    const income = parseFloat(user.accountDetails?.netMonthlyIncome) || 0;
    const employmentType = user.accountDetails?.employmentType || "Unknown";
    const loanDetails = user.accountDetails?.selectedLoan;

    if (!loanDetails || !income) {
      return res.status(400).json({
        error: "Insufficient data for AI check (Income or Loan missing).",
      });
    }

    // Calculate Potential EMI & DTI (Debt-to-Income Ratio)
    // Agar custom interest nahi hai, toh default 14% maanke chalo risk check ke liye
    const interestRate = loanDetails.interest || 14;
    const potentialEMI = calculatePotentialEMI(
      loanDetails.amount,
      interestRate,
      loanDetails.tenure
    );
    const dtiRatio = (potentialEMI / income) * 100; // e.g., 50%

    // 2. THE "AI BRAIN" (SCORING LOGIC) 🧠
    let score = 0;
    let breakdown = [];

    // -- Rule 1: CIBIL Score (Max 40 points) --
    if (cibil >= 750) {
      score += 40;
      breakdown.push({
        rule: "CIBIL Score",
        status: "PASS",
        message: `Excellent score (${cibil}).`,
        color: "green",
      });
    } else if (cibil >= 700) {
      score += 30;
      breakdown.push({
        rule: "CIBIL Score",
        status: "OKAY",
        message: `Good score (${cibil}).`,
        color: "yellow",
      });
    } else {
      score += 0;
      breakdown.push({
        rule: "CIBIL Score",
        status: "FAIL",
        message: `Poor score (${cibil}). High risk.`,
        color: "red",
      });
    }

    // -- Rule 2: DTI Ratio (Income vs EMI) (Max 40 points) --
    // DTI jitna kam, utna achha. 30% se kam best hai. 50% se zyada danger hai.
    if (dtiRatio <= 30) {
      score += 40;
      breakdown.push({
        rule: "Income vs EMI (DTI)",
        status: "PASS",
        message: `Safe ratio (${dtiRatio.toFixed(1)}%). EMI is affordable.`,
        color: "green",
      });
    } else if (dtiRatio <= 50) {
      score += 20;
      breakdown.push({
        rule: "Income vs EMI (DTI)",
        status: "OKAY",
        message: `Moderate risk (${dtiRatio.toFixed(
          1
        )}%). EMI is high but manageable.`,
        color: "yellow",
      });
    } else {
      score += 0;
      breakdown.push({
        rule: "Income vs EMI (DTI)",
        status: "FAIL",
        message: `CRITICAL RISK (${dtiRatio.toFixed(
          1
        )}%). EMI is more than half of income!`,
        color: "red",
      });
    }

    // -- Rule 3: Employment Type (Max 20 points) --
    if (employmentType === "Salaried") {
      score += 20;
      breakdown.push({
        rule: "Employment Stability",
        status: "PASS",
        message: "Salaried employee (Stable income).",
        color: "green",
      });
    } else if (employmentType === "Self-Employed") {
      score += 10;
      breakdown.push({
        rule: "Employment Stability",
        status: "OKAY",
        message: "Self-employed (Variable income risk).",
        color: "yellow",
      });
    } else {
      score += 0;
      breakdown.push({
        rule: "Employment Stability",
        status: "FAIL",
        message: "Employment type unknown or risky.",
        color: "red",
      });
    }

    // 3. FINAL VERDICT
    let suggestedAction = "REJECT";
    if (score >= 80) suggestedAction = "APPROVE";
    else if (score >= 50) suggestedAction = "MANUAL REVIEW (High Interest)";

    // Save to DB
    const aiReport = {
      score,
      suggestedAction,
      dtiRatio: dtiRatio.toFixed(1),
      potentialEMI,
      breakdown,
      generatedAt: new Date(),
    };

    user.aiRiskReport = aiReport;
    await user.save();

    res.json({ success: true, report: aiReport });
  } catch (err) {
    console.error("AI Check Error:", err);
    res.status(500).json({ error: "Server error during AI analysis." });
  }
});

router.get("/npa-users", superAdminAuth, async (req, res) => {
  try {
    // 1. (NAYA) Frontend se filter lo (e.g., ?status=Solved)
    const { status } = req.query;

    let filter = { status: "NPA" }; // Basic filter toh NPA hi hai

    // 2. Filter ko update karo
    if (status === "Solved") {
      filter.recoveryStatus = "Solved";
    } else {
      filter.recoveryStatus = "Active"; // Default hamesha 'Active'
    }
    // --- END NAYA LOGIC ---

    // 3. Filtered 'NPA' user dhoondo
    const npaUsers = await User.find(filter)
      .populate("assignedRecoveryAgent", "email")
      .select(
        "mobileNumber accountDetails assignedRecoveryAgent recoveryStatus"
      )
      .lean();

    // 4. Har NPA user ki details (total due, days late) nikaalo
    const detailedNpaList = await Promise.all(
      npaUsers.map(async (user) => {
        const schedule = await RepaymentSchedule.findOne({ userId: user._id });

        let totalOverdue = 0;
        let daysLate = 0;

        if (schedule) {
          schedule.emis.forEach((emi) => {
            if (emi.status !== "Paid") {
              const fees = calculateLateFees(emi, schedule.loanAmount);
              totalOverdue += emi.emiAmount + fees;
            }
          });
          const firstPending = schedule.emis.find((e) => e.status !== "Paid");
          if (firstPending) {
            const diffTime = new Date() - new Date(firstPending.dueDate);
            daysLate = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          }
        }

        return {
          ...user,
          totalOverdue: Math.round(totalOverdue),
          daysLate: daysLate > 0 ? daysLate : 0,
        };
      })
    );

    res.json(detailedNpaList);
  } catch (err) {
    console.error("NPA List Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});
router.get("/export-npa-csv", superAdminAuth, async (req, res) => {
  try {
    // 1. Saare NPA users dhoondo
    const npaUsers = await User.find({ isNPA: true }).lean();

    if (npaUsers.length === 0) {
      return res
        .status(404)
        .json({ error: "No NPA defaulters found to export." });
    }

    // 2. Har user ki detailed report banao
    const detailedReport = await Promise.all(
      npaUsers.map(async (user) => {
        const schedule = await RepaymentSchedule.findOne({ userId: user._id });
        const details = user.accountDetails || {};
        const bank = details.bankDetails || {};

        let totalPrincipalDue = 0;
        let totalLateFees = 0;
        let overdueEMIsCount = 0;
        let lastPaymentDate = "Never";

        if (schedule) {
          schedule.emis.forEach((emi) => {
            if (emi.status === "Paid") {
              if (emi.paymentDate)
                lastPaymentDate = new Date(emi.paymentDate).toLocaleDateString(
                  "en-IN"
                );
            } else {
              // Pending or Overdue
              totalPrincipalDue += emi.emiAmount;
              totalLateFees += emi.lateFeesApplied || 0;
              if (emi.status === "Overdue") overdueEMIsCount++;
            }
          });
        }

        // Address ko combine karo
        const fullAddress = `${details.city || ""}, ${details.state || ""} - ${
          details.pinCode || ""
        }`;

        return {
          "Customer Name": details.pancard || "N/A",
          "Mobile Number": user.mobileNumber,
          Email: details.personalEmail || "N/A",
          "Current Address": fullAddress, // Agent ke ghar jaane ke liye
          "Loan Amount": schedule?.loanAmount || 0,
          "Total Outstanding (Principal + Penalty)":
            totalPrincipalDue + totalLateFees,
          "Principal Overdue": totalPrincipalDue,
          "Penalty Due": totalLateFees,
          "Overdue EMIs Count": overdueEMIsCount,
          "Last Payment Date": lastPaymentDate,
          "Bank Name": bank.accountHolderName || "N/A", // Sometimes useful for tracking
          "Account Number": bank.accountNumber
            ? `'${bank.accountNumber}`
            : "N/A", // ' lagaya taaki Excel mein number format na bigde
          IFSC: bank.ifscCode || "N/A",
        };
      })
    );

    // 3. CSV Convert karo
    const fields = Object.keys(detailedReport[0]);
    const json2csvParser = new Parser({ fields });
    const csv = json2csvParser.parse(detailedReport);

    // 4. File bhejo
    res.header("Content-Type", "text/csv");
    res.attachment(
      `NPA_Defaulters_List_${new Date().toISOString().split("T")[0]}.csv`
    );
    res.send(csv);
  } catch (err) {
    console.error("NPA Export Error:", err);
    res.status(500).json({ error: "Server error during export." });
  }
});

// --- NEW ROUTE: Assign Recovery Agent to NPA User ---
router.put("/assign-recovery-agent", superAdminAuth, async (req, res) => {
  const { userId, agentId } = req.body;

  if (!userId || !agentId) {
    return res
      .status(400)
      .json({ error: "User ID and Agent ID are required." });
  }

  try {
    // 1. Check karo ki agent valid hai
    const agent = await AdminUser.findById(agentId);
    if (!agent || agent.role !== "recoveryAgent") {
      return res.status(404).json({ error: "Invalid Recovery Agent." });
    }

    // 2. User ko "NPA" mark karo aur assign karo
    const updatedUser = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          status: "NPA",
          recoveryStatus: "Active",
          assignedRecoveryAgent: agentId,
        },
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(404).json({ error: "User application not found." });
    }

    res.json({ success: true, message: `Case assigned to ${agent.email}` });
  } catch (err) {
    console.error("Assign Recovery Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});
// --- HELPER ROUTE: Get All Recovery Agents (Dropdown ke liye) ---
router.get("/all-recovery-agents", superAdminAuth, async (req, res) => {
  try {
    const agents = await AdminUser.find({ role: "recoveryAgent" }).select(
      "email referralCode"
    );
    res.json(agents);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/recovery-history/:userId", superAdminAuth, async (req, res) => {
  try {
    const logs = await RecoveryLog.find({ userId: req.params.userId })
      .populate("agentId", "email") // Agent ka email bhi dikhao
      .sort({ createdAt: -1 });

    res.json(logs);
  } catch (err) {
    console.error("SuperAdmin History Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/trigger-collection-agent", superAdminAuth, async (req, res) => {
  try {
    console.log(
      "--- ⚠️ WARNING: SuperAdmin ne Collection Agent ko manually trigger kiya! ---"
    );

    // 2. 'cronJobs.js' se function ko call karo
    const results = await runCollectionScan();

    res.json({
      success: true,
      message: "Collection Agent scan completed.",
      results: results, // Yeh { level1: 0, level2: 1, ... } waala object return karega
    });
  } catch (err) {
    console.error("Manual Agent Trigger Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/trigger-golden-agent", superAdminAuth, async (req, res) => {
  try {
    console.log(
      "--- ⚠️ WARNING: SuperAdmin ne Golden Customer Agent ko manually trigger kiya! ---"
    );

    // 2. 'cronJobs.js' se function ko call karo
    await runGoldenCustomerScan();

    res.json({
      success: true,
      message: "Golden Customer Agent scan completed.",
    });
  } catch (err) {
    console.error("Manual Golden Agent Trigger Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/approve-golden-offer/:userId", adminAuth, async (req, res) => {
  // Frontend se offer details aayengi, jo Admin confirm kar raha hai
  const { offerAmount, offerTenure, offerInterestRate } = req.body;
  const adminId = req.admin.adminId;

  if (!offerAmount || !offerTenure || !offerInterestRate) {
    return res
      .status(400)
      .json({ error: "Offer details are required for final approval." });
  }

  try {
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: "User application not found." });
    }

    // Safety Check 1: Ensure offer was generated (optional, but good)
    if (user.preApprovedOffer?.status !== "Generated") {
      // Agar user ne accept nahi kiya hai (या Golden Agent से आया है)
      // फिर भी Admin approve kar sakta hai, par hum status ko directly FinalApproved nahi karenge.
      // For simplicity, hum assume karte hain ki Admin approve kar sakta hai.
    }

    // 1. User aur Offer data update karo
    await User.findByIdAndUpdate(req.params.userId, {
      $set: {
        status: "Approved", // ⭐ Final Status: Approved (Ready for Disbursal)
        processedBy: adminId,

        // Final selectedLoan details ko Golden Offer se set karo
        "accountDetails.selectedLoan.amount": offerAmount,
        "accountDetails.selectedLoan.tenure": offerTenure,
        "accountDetails.selectedLoan.interest": offerInterestRate,
        "accountDetails.selectedLoan.loanType": "GoldenTopUp",

        // Golden Offer status ko 'FinalApproved' karo
        "preApprovedOffer.status": "FinalApproved",
      },
    });

    // 2. Schedule Notification to User
    req.io.to(user._id.toString()).emit("new_notification", {
      subject: "✨ Golden Offer Approved!",
      message: `Aapka ₹${offerAmount} ka Golden Top-Up offer Admin dwara final approve kar diya gaya hai. Aap ab Disbursal step complete kar sakte hain.`,
    });

    res.json({
      success: true,
      message: "Golden Offer Finalized and Approved.",
    });
  } catch (err) {
    console.error("ADMIN GOLDEN APPROVAL ERROR:", err);
    res.status(500).json({ error: "Server error during approval." });
  }
});

router.post(
  "/generate-golden-offer/:userId",
  superAdminAuth,
  async (req, res) => {
    // 1. Offer details body se nikalo (Agar manual hai)
    const { amount, tenure, interestRate } = req.body;

    // 2. Data check karo (Example ke liye 50% kist waala check hata diya)
    if (!amount || !tenure || !interestRate) {
      return res.status(400).json({ error: "Offer details missing." });
    }

    try {
      const user = await User.findById(req.params.userId);
      if (!user) {
        return res.status(404).json({ error: "User not found." });
      }

      // 3. User ke document mein offer details save karo
      user.preApprovedOffer = {
        offerAmount: amount,
        offerTenure: tenure,
        offerInterestRate: interestRate,
        status: "Generated", // ⭐ YEH STATUS BAHUT ZAROORI HAI
        generatedAt: new Date(),
      };

      // ⭐ Agar user ka loan APPROVED hai aur ab GOLDEN OFFER mila hai, toh status change nahi hona chahiye
      // Agar user ka loan 'Approved' nahi hai, tabhi status change karo:
      // if (user.status !== 'Approved') { user.status = 'OfferAvailable'; } // Optional

      await user.save();

      // 4. User ko Socket.IO notification bhejo ki offer mil gaya
      req.io.to(user._id.toString()).emit("new_notification", {
        subject: "🌟 New Pre-Approved Offer!",
        message: `Aapko ${amount} ka Golden Top-Up offer mila hai!`,
      });

      res.json({
        success: true,
        message: "Golden Offer generated and user notified.",
      });
    } catch (err) {
      console.error("GENERATE OFFER ERROR:", err);
      res.status(500).json({ error: "Server error during offer generation." });
    }
  }
);
module.exports = router;
