const OTP = require("../models/OTP");
const crypto = require("crypto");
const ErrorHandler = require("../middleware/errorHandler");
const { StatusCodes } = require("http-status-codes");
const otpTemplate = require("../view/otpTemplate");
const sendEmail = require("./sendMail");

const digest = (email, type, otp) => crypto.createHmac("sha256", process.env.JWT_SECRET_KEY)
  .update(JSON.stringify([email, type, otp])).digest("hex");

async function verifyOTP(email, otp, type) {
  const used = await OTP.findOneAndDelete({ email, type, otp: digest(email, type, otp),
    expires_at: { $gt: new Date() } });
  if (!used) throw new ErrorHandler("Invalid or expired OTP", StatusCodes.BAD_REQUEST);
}

async function sendOTP(email, type) {
  const otp = String(crypto.randomInt(100000, 1000000));
  const hash = digest(email, type, otp);
  await OTP.findOneAndUpdate({ email, type }, { otp: hash, expires_at: new Date(Date.now() + 300000) }, { upsert: true });
  try {
    await sendEmail.OTPEmail(email, "Your OTP Code", otpTemplate(otp));
  } catch (error) {
    await OTP.deleteOne({ email, type, otp: hash });
    throw error;
  }
}

module.exports = { verifyOTP, sendOTP };
