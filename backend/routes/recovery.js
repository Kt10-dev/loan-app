// backend/routes/recovery.js (Poora Sahi Code)
const express = require("express");
const router = express.Router();
const User = require("../models/User");
const RepaymentSchedule = require("../models/RepaymentSchedule");
const RecoveryLog = require("../models/RecoveryLog");
const { recoveryAgentAuth } = require("../middleware/adminAuth"); // Naya Guard

// --- (NAYA) PDF IMPORTS ---
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
// --- END ---

// ==========================================
// 1. GET: MY ASSIGNED CASES (DASHBOARD)
// ==========================================
router.get("/my-cases", recoveryAgentAuth, async (req, res) => {
  try {
    const { status } = req.query; // 'Active' ya 'Solved'

    const filter = {
      status: "NPA", // Sirf NPA loans
      assignedRecoveryAgent: req.admin.adminId,
    };

    if (status && status === "Solved") {
      filter.recoveryStatus = "Solved";
    } else {
      filter.recoveryStatus = "Active";
    }

    const myUsers = await User.find(filter)
      .select(
        "mobileNumber accountDetails.pancard accountDetails.city accountDetails.residenceProof recoveryStatus selfieImage accountDetails.references"
      )
      .lean();

    const detailedCases = await Promise.all(
      myUsers.map(async (user) => {
        const schedule = await RepaymentSchedule.findOne({ userId: user._id });
        let totalDue = 0;
        let daysLate = 0;
        if (schedule) {
          schedule.emis.forEach((emi) => {
            if (emi.status !== "Paid") {
              totalDue += emi.emiAmount + (emi.lateFeesApplied || 0);
            }
          });
          const firstPending = schedule.emis.find((e) => e.status !== "Paid");
          if (firstPending) {
            const diffTime = new Date() - new Date(firstPending.dueDate);
            daysLate = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          }
        }
        const lastLog = await RecoveryLog.findOne({ userId: user._id }).sort({
          createdAt: -1,
        });
        const address = user.accountDetails?.residenceProof?.docType
          ? `(${user.accountDetails.residenceProof.docType})`
          : "No address proof";

        return {
          _id: user._id,
          name: user.accountDetails?.pancard || "Unknown",
          mobile: user.mobileNumber,
          city: user.accountDetails?.city || "N/A",
          address: address,
          totalDue,
          daysLate: daysLate > 0 ? daysLate : 0,
          lastAction: lastLog ? lastLog.status : "Fresh Case",
          selfieImage: user.selfieImage || null,
          references: user.accountDetails?.references || [],
        };
      })
    );

    res.json(detailedCases);
  } catch (err) {
    console.error("Agent Cases Error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// ==========================================
// 2. POST: UPDATE CASE STATUS (VISIT LOG)
// ==========================================
router.post("/log-visit/:userId", recoveryAgentAuth, async (req, res) => {
  try {
    const { status, remarks, nextActionDate } = req.body;
    const userId = req.params.userId;

    if (!status) {
      return res.status(400).json({ error: "Status is required" });
    }

    const newLog = new RecoveryLog({
      userId: userId,
      agentId: req.admin.adminId,
      status,
      remarks,
      nextActionDate: nextActionDate ? new Date(nextActionDate) : null,
    });
    await newLog.save();

    if (
      status &&
      (status.includes("Full Payment") || status.includes("Settlement"))
    ) {
      await User.findByIdAndUpdate(userId, {
        $set: { recoveryStatus: "Solved" },
      });
      return res.json({
        success: true,
        message: "Case closed and moved to Solved tab!",
      });
    }

    res.json({ success: true, message: "Update saved successfully." });
  } catch (err) {
    console.error("🔥 Log Visit Error:", err);
    res.status(500).json({ error: "Failed to update case." });
  }
});

// ==========================================
// 3. GET: CASE HISTORY
// ==========================================
router.get("/case-history/:userId", recoveryAgentAuth, async (req, res) => {
  try {
    const logs = await RecoveryLog.find({ userId: req.params.userId }).sort({
      createdAt: -1,
    });
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// ==========================================
// 4. (NAYA) GET: DOWNLOAD CASE PDF (Agent Only)
// ==========================================
router.get("/export-pdf/:userId", recoveryAgentAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).lean();
    if (!user) {
      return res.status(404).json({ error: "Application not found." });
    }

    // --- (NAYA) SECURITY CHECK ---
    // Check karo ki yeh case isi agent ko assigned hai
    if (user.assignedRecoveryAgent?.toString() !== req.admin.adminId) {
      return res
        .status(403)
        .json({ error: "You are not assigned to this case." });
    }
    // --- END SECURITY CHECK ---

    console.log(`(Agent) Generating PDF for user: ${user.mobileNumber}`);
    const doc = new PDFDocument({ margin: 50 });
    const filename = `RecoveryCase_${user.mobileNumber}.pdf`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/pdf");
    doc.pipe(res);

    // --- PDF CONTENT ---
    doc
      .fontSize(20)
      .font("Helvetica-Bold")
      .text("Recovery Case Report", { align: "center" });
    doc.moveDown(2);

    // Helper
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

    // --- Personal Details ---
    addSection("Defaulter Information", [
      { label: "Mobile Number", value: user.mobileNumber },
      { label: "Name (from PAN)", value: user.accountDetails?.pancard },
      { label: "Email", value: user.accountDetails?.personalEmail },
      { label: "City", value: user.accountDetails?.city },
    ]);

    // --- Reference Details ---
    addSection("Reference Details", [
      {
        label: "Ref 1 Name",
        value: user.accountDetails?.references?.[0]?.name,
      },
      {
        label: "Ref 1 Mobile",
        value: user.accountDetails?.references?.[0]?.mobile,
      },
      {
        label: "Ref 2 Name",
        value: user.accountDetails?.references?.[1]?.name,
      },
      {
        label: "Ref 2 Mobile",
        value: user.accountDetails?.references?.[1]?.mobile,
      },
    ]);

    // --- Images ---
    doc.addPage();
    doc
      .fontSize(16)
      .font("Helvetica-Bold")
      .text("User Images", { underline: true });
    doc.moveDown(1);

    // Helper function image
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
                .text(`File: ${path.basename(fullPath)} (Uploaded PDF)`);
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

    // Live Selfie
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

    // Photograph
    addImageOrLink(
      "Photograph",
      user.accountDetails?.uploadedDocuments?.photograph
    );
    // Passbook
    addImageOrLink(
      "Passbook/Cheque",
      user.accountDetails?.bankDetails?.passbookImageUrl
    );

    doc.end();
  } catch (err) {
    console.error("Agent PDF Export Error:", err.message);
    res.status(500).json({ error: "Server error during PDF export." });
  }
});

module.exports = router;
