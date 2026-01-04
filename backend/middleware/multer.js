// backend/middleware/multer.js
const multer = require("multer");
const path = require("path");
const fs = require("fs");

// Helper function directory banane ke liye
const createDir = (dirPath) => {
  // Path ko 'middleware' folder se ek level upar ('backend/') set karo
  const fullPath = path.join(__dirname, "..", dirPath);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
    console.log(`Created directory: ${fullPath}`);
  }
  return fullPath; // Poora path return karo
};

// --- Saare Paths ---
const proofUploadDir = createDir("uploads/residence-proofs");
const docUploadDir = createDir("uploads/user-documents");
const statementUploadDir = createDir("uploads/bank-statements");
const passbookUploadDir = createDir("uploads/bank-passbooks");

// --- Config 1: Residence Proof ---
const residenceStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, proofUploadDir),
  filename: (req, file, cb) => {
    const docType = req.body.docType || "proof";
    const uniqueSuffix = Date.now() + path.extname(file.originalname);
    cb(null, `${req.user.userId}-${docType}-${uniqueSuffix}`);
  },
});
exports.uploadResidenceProof = multer({
  storage: residenceStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
}).single("residenceProof");

// --- Config 2: Photo & Signatures ---
const documentStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, docUploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + path.extname(file.originalname);
    cb(null, `${req.user.userId}-${file.fieldname}-${uniqueSuffix}`);
  },
});
exports.uploadDocuments = multer({
  storage: documentStorage,
  limits: { fileSize: 1024 * 100 },
}).fields([
  { name: "photograph", maxCount: 1 },
  { name: "signatureEng", maxCount: 1 },
  { name: "signatureHin", maxCount: 1 },
]);

// --- Config 3: Bank Statement (PDF) ---
const bankStatementStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, statementUploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + path.extname(file.originalname);
    cb(null, `${req.user.userId}-bank-statement-${uniqueSuffix}`);
  },
});
exports.uploadBankStatement = multer({
  storage: bankStatementStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "application/pdf") {
      cb(null, true);
    } else {
      cb(new Error("Only .pdf files are allowed!"), false);
    }
  },
}).single("bankStatement");

// --- Config 4: Bank Passbook (Image) ---
const bankPassbookStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, passbookUploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + path.extname(file.originalname);
    cb(null, `${req.user.userId}-passbook-${uniqueSuffix}`);
  },
});
exports.uploadBankPassbook = multer({
  storage: bankPassbookStorage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (
      file.mimetype.startsWith("image/") ||
      file.mimetype === "application/pdf"
    ) {
      cb(null, true);
    } else {
      cb(new Error("Only .jpg, .jpeg, .png files are allowed!"), false);
    }
  },
}).single("passbookImage");
