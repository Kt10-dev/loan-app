// backend/routes/loan.js (Poora Sahi Code)
const express = require("express");
const router = express.Router();
const User = require("../models/User");
const Query = require("../models/Query");
const authMiddleware = require("../middleware/auth");
const { calculateLateFees, calculateEMI } = require("../config/utils");
const RepaymentSchedule = require("../models/RepaymentSchedule");

// --- YEH RAHA FIX ---
const multer = require("multer"); // 1. YEH LINE MISSING THI
const { readPANCard } = require("../config/ocrService");
const { analyzeBankStatement } = require("../config/bankStatementAnalyzer");

const upload = multer({ storage: multer.memoryStorage() });

const {
  uploadResidenceProof,
  uploadDocuments,
  uploadBankPassbook,
} = require("../middleware/multer");

// --- HELPER FUNCTION (Correction ke liye) ---
const handleCorrectionSubmit = async (userId) => {
  const user = await User.findById(userId);
  if (user && user.status === "ActionRequired") {
    user.status = "Pending";
    user.currentStep = 10; // "Complete/Review" state mein daalo
    user.reUploadRequest = {
      stepToUnlock: null,
      reason: null,
      requestedAt: null,
    };
    await user.save();
    console.log(
      `User ${userId} submitted correction. Status reset to Pending, Step to 10.`
    );
    return true;
  }
  return false;
};
// --- END HELPER ---

// --- ROUTE 3: CHECK ELIGIBILITY ---
router.post("/check-eligibility", authMiddleware, async (req, res) => {
  console.log("Request on /api/check-eligibility for user:", req.user.mobile);
  const formData = req.body;
  const score = 650 + Math.floor(Math.random() * 200);
  const isEligible = score >= 720;
  try {
    if (isEligible) {
      await User.findByIdAndUpdate(req.user.userId, {
        currentStep: 2,
        accountDetails: formData,
        cibilScore: score,
      });
      res.json({ eligible: true, score: score });
    } else {
      res.json({
        eligible: false,
        score: score,
        reason: "Your CIBIL score is below 720",
      });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 4: SELFIE UPLOAD ---
router.post("/upload-selfie", authMiddleware, async (req, res) => {
  const { image } = req.body;
  if (!image) {
    return res
      .status(400)
      .json({ success: false, error: "No image data sent" });
  }
  try {
    const wasCorrection = await handleCorrectionSubmit(req.user.userId);
    let updateQuery = { $set: { selfieImage: image } };
    if (!wasCorrection) {
      updateQuery.$set.currentStep = 3;
    }
    await User.findByIdAndUpdate(req.user.userId, updateQuery);
    res.json({ success: true, message: "Selfie uploaded successfully" });
  } catch (err) {
    console.error("❌ Database error during selfie upload:", err);
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 5: SELECT PRE-DEFINED OFFER ---
router.post("/loan/select-offer", authMiddleware, async (req, res) => {
  const { loanType, amount, tenure, interest } = req.body;
  if (!loanType || !amount || !tenure || !interest) {
    return res.status(400).json({ error: "Missing loan offer details" });
  }
  try {
    const wasCorrection = await handleCorrectionSubmit(req.user.userId);
    let updateQuery = {
      $set: {
        "accountDetails.selectedLoan": {
          loanType,
          amount,
          tenure,
          interest,
          purpose: null,
        },
      },
    };
    if (!wasCorrection) {
      updateQuery.$set.currentStep = 4;
    }
    await User.findByIdAndUpdate(req.user.userId, updateQuery);
    res.json({ success: true, message: "Offer selected." });
  } catch (err) {
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 6: APPLY FOR CUSTOM LOAN ---
router.post("/loan/apply-custom", authMiddleware, async (req, res) => {
  const { amount, tenure, purpose } = req.body;
  if (!amount || !tenure || !purpose) {
    return res.status(400).json({ error: "Missing custom loan details" });
  }
  try {
    const wasCorrection = await handleCorrectionSubmit(req.user.userId);
    let updateQuery = {
      $set: {
        "accountDetails.selectedLoan": {
          loanType: "Custom",
          amount,
          tenure,
          interest: null,
          purpose,
        },
      },
    };
    if (!wasCorrection) {
      updateQuery.$set.currentStep = 4;
    }
    await User.findByIdAndUpdate(req.user.userId, updateQuery);
    res.json({ success: true, message: "Custom loan applied." });
  } catch (err) {
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 7: SUBMIT REFERENCE DETAILS ---
router.post("/loan/submit-references", authMiddleware, async (req, res) => {
  const { references } = req.body;
  if (!references || references.length !== 2) {
    return res
      .status(400)
      .json({ error: "All fields are required for references." });
  }
  try {
    const wasCorrection = await handleCorrectionSubmit(req.user.userId);
    let updateQuery = { $set: { "accountDetails.references": references } };
    if (!wasCorrection) {
      updateQuery.$set.currentStep = 5;
    }
    await User.findByIdAndUpdate(req.user.userId, updateQuery);
    res.json({ success: true, message: "References saved." });
  } catch (err) {
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 8: UPLOAD RESIDENCE PROOF ---
// (Yeh 'disk' uploader use kar raha hai)
router.post("/loan/upload-residence-proof", authMiddleware, (req, res) => {
  uploadResidenceProof(req, res, async (err) => {
    if (err) {
      return res
        .status(400)
        .json({ error: "File upload failed. " + err.message });
    }
    const { docType } = req.body;
    if (!req.file || !docType) {
      return res.status(400).json({ error: "File and docType are required." });
    }
    try {
      const wasCorrection = await handleCorrectionSubmit(req.user.userId);
      let updateQuery = {
        $set: {
          "accountDetails.residenceProof": {
            docType: docType,
            filePath: req.file.path,
          },
        },
      };
      if (!wasCorrection) {
        updateQuery.$set.currentStep = 6;
      }
      await User.findByIdAndUpdate(req.user.userId, updateQuery);
      res.json({ success: true, message: "Residence proof uploaded." });
    } catch (dbErr) {
      res.status(500).json({ success: false, error: "Server error" });
    }
  });
});

// --- ROUTE 9: SIMULATE EKYC COMPLETION ---
router.post("/loan/ekyc-complete", authMiddleware, async (req, res) => {
  try {
    const wasCorrection = await handleCorrectionSubmit(req.user.userId);
    let updateQuery = {
      $set: {
        "accountDetails.ekycDetails": {
          status: "Verified",
          docType: "Aadhaar",
          verifiedAt: new Date(),
        },
      },
    };
    if (!wasCorrection) {
      updateQuery.$set.currentStep = 7;
    }
    await User.findByIdAndUpdate(req.user.userId, updateQuery);
    res.json({ success: true, message: "eKYC verified." });
  } catch (err) {
    console.error("Database error during eKYC simulation:", err);
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 10: UPLOAD PHOTO & SIGNATURES ---
// (Yeh 'disk' uploader use kar raha hai)
router.post("/loan/upload-documents", authMiddleware, (req, res) => {
  uploadDocuments(req, res, async (err) => {
    if (err) {
      return res
        .status(400)
        .json({ error: "File upload failed. " + err.message });
    }
    if (!req.files) {
      return res.status(400).json({ error: "All three files are required." });
    }
    try {
      const wasCorrection = await handleCorrectionSubmit(req.user.userId);
      let updateQuery = {
        $set: {
          "accountDetails.uploadedDocuments": {
            photograph: req.files.photograph[0].path,
            signatureEng: req.files.signatureEng[0].path,
            signatureHin: req.files.signatureHin[0].path,
          },
        },
      };
      if (!wasCorrection) {
        updateQuery.$set.currentStep = 8;
      }
      await User.findByIdAndUpdate(req.user.userId, updateQuery);
      res.json({ success: true, message: "Documents uploaded." });
    } catch (dbErr) {
      res.status(500).json({ success: false, error: "Server error" });
    }
  });
});

// --- ROUTE 11: UPLOAD BANK STATEMENT (AI AGENT) ---
// (Yeh 'memory' uploader use kar raha hai)
router.post(
  "/loan/upload-bank-statement",
  authMiddleware,
  upload.single("bankStatement"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No PDF file uploaded." });
    }

    try {
      // 1. AI Agent ko PDF buffer bhejo
      const aiResult = await analyzeBankStatement(req.file.buffer);

      if (!aiResult.success) {
        return res.status(400).json({ error: aiResult.error });
      }

      // 2. AI Risk Engine ko update karo
      const user = await User.findById(req.user.userId);
      const claimedIncome = user.accountDetails.netMonthlyIncome || 0;
      const detectedIncome = aiResult.analysis.detectedSalary;

      let riskReason = "Bank Statement Verified.";
      let suggestion = "Manual-Review";

      // AI Decision Logic
      if (detectedIncome > 0 && claimedIncome > detectedIncome * 1.5) {
        riskReason = `INCOME MISMATCH: User claimed ₹${claimedIncome}, but AI detected only ₹${detectedIncome}.`;
        suggestion = "Reject";
      } else if (aiResult.analysis.chequeBounces > 0) {
        riskReason = `CHEQUE BOUNCE: ${aiResult.analysis.chequeBounces} bounce(s) detected.`;
        suggestion = "Reject";
      } else if (aiResult.analysis.hiddenEMIs > 0) {
        riskReason = `HIDDEN LOANS: ${aiResult.analysis.hiddenEMIs} other EMI(s) detected.`;
        suggestion = "Manual-Review";
      } else if (claimedIncome > 0 && detectedIncome > 0) {
        riskReason = "Income matches claimed amount.";
        suggestion = "Approve";
      }

      // (TODO: Humein file ko disk par save karke uska path yahaan daalna hoga)
      // Abhi ke liye, hum sirf analysis save kar rahe hain

      // 3. Database mein poori AI report save karo
      const wasCorrection = await handleCorrectionSubmit(req.user.userId);
      let updateQuery = {
        $set: {
          // "accountDetails.bankStatement": { filePath: "...", ... }
          "aiAnalysis.bankAnalysis": aiResult.analysis,
          "aiAnalysis.suggestion": suggestion,
          "aiAnalysis.reason": riskReason,
        },
      };

      if (!wasCorrection) {
        updateQuery.$set.currentStep = 9; // Agle step par bhejo
      }

      await User.findByIdAndUpdate(req.user.userId, updateQuery);

      res.json({
        success: true,
        message: "Bank statement analyzed and uploaded.",
      });
    } catch (dbErr) {
      console.error("Bank Statement Upload Error:", dbErr.message);
      res.status(500).json({ success: false, error: "Server error" });
    }
  }
);

// --- ROUTE 12: SUBMIT DISBURSAL BANK DETAILS ---
// (Yeh 'disk' uploader use kar raha hai)
router.post("/loan/submit-bank-details", authMiddleware, (req, res) => {
  uploadBankPassbook(req, res, async (err) => {
    if (err) {
      return res
        .status(400)
        .json({ error: "File upload failed. " + err.message });
    }
    const { accountHolderName, accountNumber, ifscCode } = req.body;
    if (!accountHolderName || !accountNumber || !ifscCode || !req.file) {
      return res
        .status(400)
        .json({ error: "All fields and passbook image are required." });
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode)) {
      return res.status(400).json({ error: "Invalid IFSC code format." });
    }

    try {
      // User ko fetch karo
      const user = await User.findById(req.user.userId);
      const userEmail = user.accountDetails.personalEmail;
      const userName = user.accountDetails.pancard;

      await User.findByIdAndUpdate(req.user.userId, {
        $set: {
          "accountDetails.bankDetails": {
            accountHolderName,
            accountNumber,
            ifscCode,
            passbookImageUrl: req.file.path,
          },
          currentStep: 10,
          status: "Pending",
          "reUploadRequest.stepToUnlock": null,
          "reUploadRequest.reason": null,
          "reUploadRequest.requestedAt": null,
        },
      });

      // (NAYA) Pending Email Bhejo
      // sendPendingEmail(userEmail, userName); // (Yeh humne pehle add kiya tha)

      res.json({
        success: true,
        message: "Bank details submitted. Application is under review.",
      });
    } catch (dbErr) {
      res.status(500).json({ success: false, error: "Server error" });
    }
  });
});

// --- ROUTE 13: GET USER PROFILE ---
router.get("/get-user-profile", authMiddleware, async (req, res) => {
  console.log("Request on /api/get-user-profile for user:", req.user.mobile);
  try {
    // ⭐ YEH HAI ASLI FIX: 'preApprovedOffer' ko select list mein add kiya
    const user = await User.findById(req.user.userId).select(
      "mobileNumber currentStep accountDetails cibilScore selfieImage status reUploadRequest userReferralCode aiAnalysis preApprovedOffer"
    );
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // NOTE: Agar tumhare database mein 'preApprovedOffer' null/undefined hai,
    // toh use safe-check karke Frontend ko bhejte hain.
    res.json({
      success: true,
      user: {
        _id: user._id,
        mobile: user.mobileNumber,
        currentStep: user.currentStep,
        accountDetails: user.accountDetails,
        cibilScore: user.cibilScore,
        hasSelfie: user.selfieImage ? true : false,
        selectedLoan: user.accountDetails.selectedLoan || null,
        status: user.status,
        reUploadRequest: user.reUploadRequest,
        userReferralCode: user.userReferralCode,
        aiAnalysis: user.aiAnalysis,
        // ⭐ YEH NAYA FIELD HAI JO AB JSON RESPONSE MEIN DIKHEGA
        preApprovedOffer: user.preApprovedOffer || null,
      },
    });
  } catch (err) {
    console.error("Database error fetching profile:", err);
    res.status(500).json({ success: false, error: "Server error" });
  }
});

// --- ROUTE 14: Get User's Repayment Schedule ---
router.get("/my-repayment-schedule", authMiddleware, async (req, res) => {
  try {
    // ⭐ FIX 1: find() ka result 'schedules' variable mein store karein
    const schedules = await RepaymentSchedule.find({
      userId: req.user.userId,
    })
      .sort({ createdAt: -1 })
      .select(
        "loanAmount annualInterestRate tenureInMonths monthlyEMI emis isAgreementAccepted loanType status" // status aur loanType bhi add karein
      )
      .lean(); // FIX 2: Null check 'schedules' par lagayein

    if (!schedules || schedules.length === 0) {
      return res.json([]);
    } // FIX 3: Late fees calculation ko safe banayein

    const processedSchedules = schedules.map((schedule) => {
      schedule.emis = schedule.emis.map((emi) => {
        // lateFees calculation mein fallback use karein
        const fees = calculateLateFees(emi, schedule.loanAmount || 0);
        emi.lateFeesApplied = fees;
        return emi;
      });
      return schedule;
    });

    res.json(processedSchedules);
  } catch (err) {
    console.error("Fetch Repayment Schedule CRASHED:", err);
    res.status(500).json({ error: "Server error" });
  }
});
// --- ROUTE 15: User accepts loan agreement ---
router.put("/accept-agreement", authMiddleware, async (req, res) => {
  try {
    const updatedSchedule = await RepaymentSchedule.findOneAndUpdate(
      { userId: req.user.userId, isAgreementAccepted: false },
      { $set: { isAgreementAccepted: true } },
      { new: true }
    ).select("loanType isAgreementAccepted");

    if (!updatedSchedule) {
      return res.json({
        success: true,
        message: "Agreement already accepted or schedule not found.",
      });
    }

    res.json({ success: true, message: "Agreement accepted." });
  } catch (err) {
    console.error("Accept Agreement Error:", err.message);
    res.status(500).json({ error: "Server error" });
  }
});

// --- ROUTE 16: Live PAN Card OCR & Verification ---
router.post(
  "/verify-pan-ocr",
  authMiddleware,
  upload.single("panCardImage"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No PAN card image uploaded." });
    }

    try {
      // 1. AI (Tesseract) ko image (buffer) bhejo
      const ocrResult = await readPANCard(req.file.buffer);

      if (!ocrResult.success) {
        return res.status(400).json({ error: ocrResult.error });
      }

      // 2. Hamara "Fake" PAN Verification API Logic
      let verificationResult;
      if (
        ocrResult.panNumber.startsWith("ABCDE") ||
        ocrResult.panNumber.startsWith("BBJPP")
      ) {
        verificationResult = {
          success: true,
          status: "VALID",
          fullName: ocrResult.nameOnCard || "Rohan Kumar Sharma (Test)",
        };
      } else {
        verificationResult = {
          success: false,
          status: "INVALID",
          error: "This PAN card is not valid (Fake API).",
        };
      }
      // --- End Fake API ---

      if (!verificationResult.success) {
        return res.status(400).json({ error: verificationResult.error });
      }

      // 3. Sab kuch sahi hai!
      await User.findByIdAndUpdate(req.user.userId, {
        $set: {
          "accountDetails.pancard": ocrResult.panNumber,
          "accountDetails.panName": verificationResult.fullName,
        },
      });

      res.json({
        success: true,
        panNumber: ocrResult.panNumber,
        fullName: verificationResult.fullName,
      });
    } catch (err) {
      console.error("PAN Verification Error:", err.message);
      res.status(500).json({ error: "Server error" });
    }
  }
);

router.put("/accept-preapproved-offer", authMiddleware, async (req, res) => {
  const userId = req.user.userId; // authMiddleware se userId fetch
  try {
    // Destructure aur validate karein inputs ko
    const {
      loanAmount: offerAmount,
      annualInterestRate: rate,
      tenureInMonths: tenure,
    } = req.body; // 0. Input Validation

    if (
      !offerAmount ||
      !rate ||
      !tenure ||
      isNaN(Number(offerAmount)) ||
      isNaN(Number(rate)) ||
      isNaN(Number(tenure))
    ) {
      console.error("Missing or Invalid Loan Parameters:", req.body);
      return res.status(400).json({
        message:
          "Missing or invalid loan offer parameters (Amount, Rate, or Tenure).",
      });
    } // Explicitly numbers mein convert karein

    const loanAmount = Number(offerAmount);
    const annualInterestRate = Number(rate);
    const tenureInMonths = Number(tenure);

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    } // 1️⃣ Close existing active schedule

    const existingSchedule = await RepaymentSchedule.findOne({
      userId,
      status: "Active",
    });

    if (existingSchedule) {
      existingSchedule.status = "Closed_TopUp";
      existingSchedule.closedDate = new Date();
      await existingSchedule.save(); // Purane schedule ko archive kiya
    } // 2️⃣ Generate NEW Golden Customer Schedule

    const monthlyInterestRate = annualInterestRate / 12 / 100;
    // EMI Calculation (standard formula)
    const monthlyEMI =
      (loanAmount *
        monthlyInterestRate *
        Math.pow(1 + monthlyInterestRate, tenureInMonths)) /
      (Math.pow(1 + monthlyInterestRate, tenureInMonths) - 1);

    // Final NaN check (safety)
    if (isNaN(monthlyEMI)) {
      console.error(
        "CRASH: EMI calculation failed despite initial validation."
      );
      return res.status(500).json({
        message: "EMI calculation failed due to invalid parameters in formula.",
      });
    }

    const emis = [];
    let today = new Date();
    for (let i = 1; i <= tenureInMonths; i++) {
      const dueDate = new Date(today.getFullYear(), today.getMonth() + i, 5); // Har mahine ki 5th tareekh
      emis.push({
        dueDate,
        emiAmount: Math.round(monthlyEMI),
        status: "Pending",
        loanType: "GoldenTopUp",
      });
    }

    const newSchedule = new RepaymentSchedule({
      userId,
      approvedBy: user.processedBy, // Assuming processedBy is the approver
      loanAmount,
      annualInterestRate,
      tenureInMonths,
      monthlyEMI: Math.round(monthlyEMI),
      loanType: "GoldenTopUp",
      status: "Active", // Naya schedule Active set kiya
      emis,
    });

    await newSchedule.save(); // Naya schedule save kiya // 3️⃣ User Status Update

    await User.findByIdAndUpdate(userId, {
      $set: {
        "preApprovedOffer.status": "Accepted", // Offer accepted mark kiya
        status: "Approved", // Application status Approved kiya for disbursal
        "accountDetails.selectedLoan.amount": loanAmount,
        "accountDetails.selectedLoan.tenure": tenureInMonths,
        "accountDetails.selectedLoan.interest": annualInterestRate,
        "accountDetails.selectedLoan.loanType": "GoldenTopUp",
        currentStep: 11, // Disbursal ke liye ready
      },
    });

    return res.json({
      success: true,
      message: "Golden Customer Offer Accepted. New schedule created.",
      schedule: newSchedule,
    });
  } catch (error) {
    console.error("CRITICAL 500 ERROR in /accept-preapproved-offer:", error); // E11000 error ke liye check karein
    if (error.code === 11000) {
      return res.status(500).json({
        message:
          "Database Error: Duplicate Schedule found. Please drop 'userId' unique index.",
        error: error.message,
      });
    }
    return res
      .status(500)
      .json({ message: "Internal Server Error during Top-Up process." });
  }
});

module.exports = router;
