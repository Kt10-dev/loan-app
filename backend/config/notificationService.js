// backend/config/notificationService.js

const twilio = require("twilio");
const nodemailer = require("nodemailer");

// --- CONFIGURATION LOADER ---
const accountSid = process.env.TWILIO_SID;
const authToken = process.env.TWILIO_TOKEN;
const twilioNumber = process.env.TWILIO_PHONE;

let client = null;
if (accountSid && authToken && twilioNumber) {
  console.log("✅ Twilio configuration found. Initializing client...");
  client = new twilio(accountSid, authToken);
} else {
  console.error("❌ Twilio configuration MISSING in .env file!");
}

// Email Transporter (Yeh tumhara pehle se set hai)
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// =========================================
// 1. SEND SMS
// =========================================
const sendSMS = async (toMobile, message) => {
  if (!client) {
    console.log("⚠️ Cannot send SMS: Twilio client not initialized.");
    return;
  }

  try {
    // India code (+91) zabardasti lagayenge agar nahi hai
    let formattedNumber = toMobile.toString().replace(/\D/g, ""); // Sirf digits rakho
    if (formattedNumber.length === 10) {
      formattedNumber = `+91${formattedNumber}`;
    } else if (!formattedNumber.startsWith("+")) {
      formattedNumber = `+${formattedNumber}`;
    }

    console.log(`📨 Sending SMS to ${formattedNumber}...`);
    const msg = await client.messages.create({
      body: message,
      from: twilioNumber,
      to: formattedNumber,
    });
    console.log(`✅ SMS sent successfully! SID: ${msg.sid}`);
    return msg;
  } catch (error) {
    console.error("🔥 SMS FAILED:", error.message);
    // Agar error code 21608 aaye, matlab number verified nahi hai (Trial account limitation)
    if (error.code === 21608) {
      console.error(
        "💡 TIP: Trial account se sirf verified numbers par SMS bhej sakte hain."
      );
    }
    throw error; // Error upar phenko taaki pata chale
  }
};

// =========================================
// 2. TRIGGER VOICE CALL
// =========================================
const triggerVoiceCall = async (toMobile) => {
  if (!client) {
    console.log("⚠️ Cannot trigger call: Twilio client not initialized.");
    return;
  }

  try {
    let formattedNumber = toMobile.toString().replace(/\D/g, "");
    if (formattedNumber.length === 10) {
      formattedNumber = `+91${formattedNumber}`;
    } else if (!formattedNumber.startsWith("+")) {
      formattedNumber = `+${formattedNumber}`;
    }

    console.log(`☎️ Initiating call to ${formattedNumber}...`);
    const call = await client.calls.create({
      twiml:
        '<Response><Say voice="alice">This is an automated call from Pehchan Fincorp. Your loan EMI is overdue. Please pay immediately.</Say></Response>',
      to: formattedNumber,
      from: twilioNumber,
    });
    console.log(`✅ Call initiated! SID: ${call.sid}`);
    return call;
  } catch (error) {
    console.error("🔥 Call FAILED:", error.message);
    throw error;
  }
};

// =========================================
// 3. SEND EMAIL
// =========================================
const sendEmail = async (to, subject, htmlContent) => {
  try {
    await transporter.sendMail({
      from: `"Pehchan Fincorp" <${process.env.EMAIL_USER}>`,
      to: to,
      subject: subject,
      html: htmlContent,
    });
    console.log(`📧 Email sent to ${to}`);
  } catch (error) {
    console.error("🔥 Email Failed:", error.message);
  }
};

module.exports = { sendSMS, triggerVoiceCall, sendEmail };
