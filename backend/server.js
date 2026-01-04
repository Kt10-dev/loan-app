const express = require("express");
const cors = require("cors");
const path = require("path");
const connectDB = require("./config/db");
require("dotenv").config();
const { startEmiReminderAgent } = require("./services/emiReminderService");
const { sendSMS, triggerVoiceCall } = require("./config/notificationService");
const loanRoutes = require("./routes/loan");
const {
  startCollectionAgent,
  startGoldenCustomerAgent,
} = require("./services/cronJobs");

const http = require("http");
const { Server } = require("socket.io");

const app = express();
const PORT = 8080;

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: ["http://localhost:3000", "http://127.0.0.1:3000"],
    methods: ["GET", "POST"],
    credentials: true,
  },
});

connectDB();
startEmiReminderAgent();
startCollectionAgent();
startGoldenCustomerAgent();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

app.use((req, res, next) => {
  req.io = io;
  next();
});

app.use("/api/payment", require("./routes/payment"));
app.use("/api/loan", loanRoutes);
app.use(
  "/proofs",
  express.static(path.join(__dirname, "uploads/residence-proofs"))
);
app.use("/api/recovery", require("./routes/recovery"));

app.use("/api", require("./routes/auth"));
// app.use("/api", require("./routes/loan"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/query", require("./routes/query"));

io.on("connection", (socket) => {
  socket.on("joinRoom", (userId) => {
    socket.join(userId);
  });

  socket.on("disconnect", () => {});
});
app.get("/trigger-agent", async (req, res) => {
  try {
    console.log("👨‍💻 Manual Trigger initiated...");
    const summary = await runCollectionScan();
    res.json({ success: true, message: "Agent ran successfully!", summary });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
// --- TEMPORARY TWILIO TEST ROUTE ---
// Upar imports mein yeh zaroor hona chahiye:

app.get("/test-twilio", async (req, res) => {
  const { mobile, type } = req.query;

  if (!mobile) {
    return res
      .status(400)
      .json({ error: "Mobile number missing! (?mobile=xxxxxxxxxx)" });
  }

  try {
    if (type === "call") {
      await triggerVoiceCall(mobile);
      res.json({ success: true, message: `📞 Call initiated to ${mobile}` });
    } else {
      await sendSMS(mobile, "🚀 Final Test: Your loan app is LIVE!");
      res.json({ success: true, message: `📨 SMS sent to ${mobile}` });
    }
  } catch (error) {
    // Asli error browser mein dikhega ab
    res
      .status(500)
      .json({ success: false, error: error.message, code: error.code });
  }
});

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.statusCode || 500).send({
    success: false,
    error: err.message || "Something broke on the server!",
  });
});

server.listen(PORT, () => {
  console.log(
    `Backend server (with Socket.IO) is running on http://localhost:${PORT}`
  );
});
