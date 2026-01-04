// backend/config/emailService.js
const nodemailer = require("nodemailer");

// 1. Email Transporter Setup
// NOTE: For production, use environment variables for email and password.
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER || "kt103263@gmail.com", // Using env var if available, else fallback
    pass: process.env.EMAIL_PASS || "xgcqjfjfkxpsxoek",
  },
});

// 2. Main Helper Function to Send Email
const sendEmail = async (to, subject, htmlBody) => {
  try {
    const mailOptions = {
      from: '"Pehchan Fincorp" <kt103263@gmail.com>',
      to: to,
      subject: subject,
      html: htmlBody,
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Email sent to ${to}: ${info.messageId}`);
    return true;
  } catch (error) {
    console.error(`🔥 Error sending email to ${to}:`, error.message);
    return false;
  }
};

// Export the main send function if needed elsewhere
exports.sendEmail = sendEmail;

// =========================================
// EMAIL TEMPLATES
// =========================================

// 1. Application Received (Pending)
exports.sendPendingEmail = (userEmail, userName) => {
  const subject = "Your Loan Application is Under Review";
  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <h2 style="color: #d97706;">Application Received!</h2>
      <p>Hi ${userName || "User"},</p>
      <p>We have successfully received your loan application. Our team is currently reviewing your details.</p>
      <p>We will notify you once there is an update on your application status (usually within 24-48 hours).</p>
      <p>Thank you,<br><strong>Team Pehchan Fincorp</strong></p>
    </div>
  `;
  sendEmail(userEmail, subject, htmlBody);
};

// 2. Application Rejected
exports.sendRejectedEmail = (userEmail, userName) => {
  const subject = "Update on Your Loan Application";
  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <h2 style="color: #dc2626;">Loan Application Status</h2>
      <p>Hi ${userName || "User"},</p>
      <p>We regret to inform you that after careful consideration, we are unable to approve your loan application at this time.</p>
      <p>If you have any questions, please feel free to raise a query in the "My Queries" section of your dashboard.</p>
      <p>Regards,<br><strong>Team Pehchan Fincorp</strong></p>
    </div>
  `;
  sendEmail(userEmail, subject, htmlBody);
};

// 3. EMI Payment Successful
exports.sendEmiPaidEmail = (userEmail, userName, emiAmount, dueDate) => {
  const subject = "Payment Confirmation - EMI Paid!";
  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <h2 style="color: #059669;">Payment Successful!</h2>
      <p>Hi ${userName || "User"},</p>
      <p>We have successfully received your EMI payment of <strong>₹${emiAmount}</strong> for the due date ${new Date(
    dueDate
  ).toLocaleDateString("en-IN")}.</p>
      <p>Your payment is now marked as "Paid" in your repayment schedule.</p>
      <p>Thank you for your timely payment,<br><strong>Team Pehchan Fincorp</strong></p>
    </div>
  `;
  sendEmail(userEmail, subject, htmlBody);
};

// 4. Loan Approved with Schedule
exports.sendApprovedEmail = (userEmail, userName, schedule) => {
  const subject = "Congratulations! Your Loan is Approved!";

  const emiRows = schedule.emis
    .map(
      (emi, index) => `
    <tr>
      <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${
        index + 1
      }</td>
      <td style="padding: 8px; border: 1px solid #ddd;">${new Date(
        emi.dueDate
      ).toLocaleDateString("en-IN")}</td>
      <td style="padding: 8px; border: 1px solid #ddd; text-align: right;">₹${emi.emiAmount.toLocaleString(
        "en-IN"
      )}</td>
    </tr>
  `
    )
    .join("");

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <h2 style="color: #059669;">Congratulations, ${userName || "User"}!</h2>
      <p>We are happy to inform you that your loan of <strong>₹${schedule.loanAmount.toLocaleString(
        "en-IN"
      )}</strong> has been approved.</p>
      <p>The amount will be disbursed to your registered bank account shortly.</p>
      
      <div style="background-color: #f9fafb; padding: 15px; border-radius: 8px; margin: 20px 0;">
        <h3 style="border-bottom: 2px solid #e5e7eb; padding-bottom: 10px; margin-top: 0;">Loan Summary</h3>
        <p><strong>Loan Amount:</strong> ₹${schedule.loanAmount.toLocaleString(
          "en-IN"
        )}</p>
        <p><strong>Interest Rate:</strong> ${
          schedule.annualInterestRate
        }% p.a.</p>
        <p><strong>Tenure:</strong> ${schedule.tenureInMonths} months</p>
        <p><strong>Monthly EMI:</strong> ₹${schedule.monthlyEMI.toLocaleString(
          "en-IN"
        )}</p>
      </div>
      
      <h3>Repayment Schedule</h3>
      <table style="width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 14px;">
        <thead style="background-color: #f3f4f6;">
          <tr>
            <th style="padding: 8px; border: 1px solid #ddd;">#</th>
            <th style="padding: 8px; border: 1px solid #ddd; text-align: left;">Due Date</th>
            <th style="padding: 8px; border: 1px solid #ddd; text-align: right;">EMI Amount</th>
          </tr>
        </thead>
        <tbody>
          ${emiRows}
        </tbody>
      </table>
      
      <p style="font-size: 12px; color: #6b7280; margin-top: 20px;">
        * Please ensure sufficient balance in your account on or before the 5th of every month to avoid late payment charges.
      </p>
      
      <p style="margin-top: 30px;">Best Regards,<br><strong>Team Pehchan Fincorp</strong></p>
    </div>
  `;
  sendEmail(userEmail, subject, htmlBody);
};

// 5. (NEW) Level 3 Legal Warning for Collection Agent
exports.sendLegalWarningEmail = (
  userEmail,
  userName,
  daysOverdue,
  totalDue
) => {
  const subject = "URGENT: Final Legal Warning Notice";
  const htmlBody = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; border: 2px solid #dc2626; padding: 20px;">
        <h2 style="color: #dc2626; text-transform: uppercase; margin-top: 0;">Final Legal Warning</h2>
        <p>Dear ${userName || "Borrower"},</p>
        <p>This is to formally notify you that your loan account is seriously overdue by <strong>${daysOverdue} days</strong>. The total outstanding amount currently due is <strong>₹${totalDue}</strong>.</p>
        <p style="background-color: #fee2e2; padding: 10px; border-left: 4px solid #dc2626; font-weight: bold;">
           Failure to make the full payment within the next 48 hours will leave us no choice but to initiate legal proceedings against you.
        </p>
        <p>Consequences of continued non-payment include:</p>
        <ul>
            <li>Permanent negative reporting to all credit bureaus (CIBIL, Experian).</li>
            <li>Legal action under Section 138 of the Negotiable Instruments Act.</li>
            <li>Visit by authorized field collection agents to your registered address.</li>
        </ul>
        <p>Please treat this as a matter of utmost urgency.</p>
        <p><strong>Legal Department,<br>Pehchan Fincorp</strong></p>
      </div>
    `;
  sendEmail(userEmail, subject, htmlBody);
};
