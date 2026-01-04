// backend/middleware/auth.js
const jwt = require("jsonwebtoken");

// Aapka JWT_SECRET
const JWT_SECRET = "gR8DQVVEWV82I3z3";

const authMiddleware = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (token == null) {
    return res.sendStatus(401);
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      // --- DEBUG 4 ---
      console.error(
        "--- DEBUG ERROR: Token verification fail! 403 bhej raha hai.",
        err.message
      );
      return res.sendStatus(403); // Token galat hai
    }

    // 'user' payload hai { userId: '...', mobile: '...' }
    req.user = { userId: user.userId, mobile: user.mobile };

    // --- DEBUG 5 ---

    next();
  });
};

module.exports = authMiddleware;
