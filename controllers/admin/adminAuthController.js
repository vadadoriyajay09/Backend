const { StatusCodes } = require("http-status-codes");
const bcrypt = require("bcryptjs");
const ErrorHandler = require("../../middleware/errorHandler");
const { generateToken } = require("../../utils/tokenGenerator");
const Admin = require("../../models/adminModel");
const OTP = require("../../models/OTP");
const { sendOTP, verifyOTP } = require("../../utils/verifyOTP");

module.exports.sendAdminLoginOTP = async (req, res, next) => {
  try {
    const adminEmail = process.env.ADMIN_EMAIL;
    const { email } = req.body;

    if (!email)
      return next(new ErrorHandler("Email is required", StatusCodes.BAD_REQUEST));

    if (email !== adminEmail)
      return next(new ErrorHandler("Unauthorized email", StatusCodes.UNAUTHORIZED));

    await sendOTP(email, "admin");

    res.status(StatusCodes.OK).json({
      success: true,
      message: "OTP sent to admin email",
    });

  } catch (error) {
    return next(new ErrorHandler(error.message, StatusCodes.INTERNAL_SERVER_ERROR));
  }
};

module.exports.loginAdmin = async (req, res, next) => {
  try {
    const adminEmail = process.env.ADMIN_EMAIL;
    const { email, otp } = req.body;

    if (!email || !otp)
      return next(new ErrorHandler("Email and OTP are required", StatusCodes.BAD_REQUEST));

    if (email !== adminEmail)
      return next(new ErrorHandler("Unauthorized email", StatusCodes.UNAUTHORIZED));

    await verifyOTP(email, otp, "admin");

    let admin = await Admin.findOne({ email });
    if (!admin) {
      admin = await Admin.create({ email });
    }

    const token = generateToken(admin);

    res.status(StatusCodes.OK).json({
      success: true,
      message: "Admin login successful",
      token,
    });

  } catch (error) {
    return next(new ErrorHandler(error.message || "Server error", error.code === 400 ? 400 : StatusCodes.INTERNAL_SERVER_ERROR));
  }
};