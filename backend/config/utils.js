// backend/config/utils.js

// Is function ko hum har jagah use kar sakte hain
exports.calculateEMI = (principal, annualRate, tenureMonths) => {
  // 1. Monthly rate nikalo
  const monthlyRate = annualRate / 12 / 100;

  // 2. n (tenure)
  const n = tenureMonths;

  // 3. Agar rate 0 hai (interest-free loan)
  if (monthlyRate === 0) {
    return principal / n;
  }

  // 4. Formula lagao
  const emi =
    (principal * monthlyRate * Math.pow(1 + monthlyRate, n)) /
    (Math.pow(1 + monthlyRate, n) - 1);

  // 5. Result ko round karke bhejo (e.g., 8884.88 -> 8885)
  return Math.round(emi);
};

exports.calculateLateFees = (emi, loanAmount) => {
  // Sirf 'Pending' EMI par hi fee lagegi
  if (emi.status !== "Pending") return 0;

  const today = new Date();
  const dueDate = new Date(emi.dueDate);

  // Agar due date aayi nahi hai, toh 0 fee
  if (today <= dueDate) return 0;

  // Kitne din late hai
  const diffTime = Math.abs(today - dueDate);
  // Dinon ko calculate karo (e.g., 2.1 days = 3 days)
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  let dailyCharge = 0;
  if (loanAmount <= 10000) {
    dailyCharge = 15;
  } else if (loanAmount <= 50000) {
    dailyCharge = 250;
  } else if (loanAmount <= 100000) {
    dailyCharge = 500;
  } else {
    dailyCharge = 1000;
  }

  // Total fee (jitne din late * daily charge)
  return diffDays * dailyCharge;
};
