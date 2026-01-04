// backend/middleware/adminAuth.js
const jwt = require("jsonwebtoken");

// Aapka JWT_SECRET
const JWT_SECRET = "gR8DQVVEWV82I3z3";

// 1. Yeh check karega ki user 'admin' YA 'superAdmin' hai
const adminAuth = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];
  if (token == null) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err, payload) => {
    if (err) return res.sendStatus(403);

    // Check karo ki yeh admin token hai (User token nahi)
    if (!payload.adminId) {
      return res.status(403).json({ error: "Access Denied: Not an Admin" });
    }

    if (
      !payload.role ||
      !["admin", "superAdmin", "recoveryAgent"].includes(payload.role)
    ) {
      return res.status(403).json({ error: "Invalid admin role" });
    }

    // req.admin mein { adminId: '...', role: '...' } save kiya
    req.admin = payload;
    next();
  });
};

const superAdminAuth = (req, res, next) => {
  adminAuth(req, res, () => {
    if (req.admin.role !== "superAdmin") {
      return res
        .status(403)
        .json({ error: "Forbidden: SuperAdmin access only" });
    }
    next();
  });
};

// 2. Yeh check karega ki user SIRF 'superAdmin' hai
const recoveryAgentAuth = (req, res, next) => {
  // Pehle check karo ki admin logged in hai
  adminAuth(req, res, () => {
    // Ab check karo ki uska role 'superAdmin' hai
    if (req.admin.role !== "recoveryAgent") {
      return res
        .status(403)
        .json({ error: "Forbidden: Recovery Agent access only" });
    }
    next(); // Agar hai, toh aage jaane do
  });
};

// Dono ko export karo
module.exports = { adminAuth, superAdminAuth, recoveryAgentAuth };
