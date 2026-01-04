// backend/config/ocrService.js
const { createWorker } = require("tesseract.js");
const path = require("path");

// Helper function jo Tesseract ko setup karega
const initializeWorker = async () => {
  // Bhasha (language) 'eng' (English) set karo
  // (Yeh language file download karega, pehli baar time lagega)
  const worker = await createWorker("eng");
  return worker;
};

// Asli function jo image ko padhega
exports.readPANCard = async (imageBuffer) => {
  let worker;
  try {
    console.log("🤖 AI (Tesseract): Worker ko load kar raha hai...");
    worker = await initializeWorker();

    console.log("🤖 AI (Tesseract): Photo ko padh raha hai...");
    const {
      data: { text },
    } = await worker.recognize(imageBuffer);

    console.log("🤖 AI (Tesseract): Text mil gaya:", text);

    // --- (NAYA) PAN Number Dhoondhne ka Logic ---
    // PAN number ka format hota hai: ABCDE1234F (10 characters)
    // Hum 'RegEx' (Regular Expression) ka use karenge
    const panRegex = /[A-Z]{5}[0-9]{4}[A-Z]{1}/;
    const match = text.match(panRegex);

    if (match) {
      // PAN number mil gaya!
      const panNumber = match[0];
      console.log(`🤖 AI (Tesseract): PAN NUMBER MIL GAYA: ${panNumber}`);

      // (Abhi ke liye hum naam manually nikaal rahe hain, baad mein isse bhi smart kar sakte hain)
      const name = text.split("\n")[1] || "Name Not Found"; // Maan lo ki naam doosri line mein hai

      return {
        success: true,
        panNumber: panNumber,
        nameOnCard: name,
      };
    } else {
      // PAN number nahi mila
      console.log("🤖 AI (Tesseract): PAN number nahi mila.");
      return {
        success: false,
        error:
          "AI could not read the PAN number from the image. Please upload a clearer photo.",
      };
    }
  } catch (err) {
    console.error("OCR Error:", err.message);
    return { success: false, error: "AI service failed." };
  } finally {
    // Worker ko band karna zaroori hai (memory bachane ke liye)
    if (worker) {
      await worker.terminate();
      console.log("🤖 AI (Tesseract): Worker band ho gaya.");
    }
  }
};
