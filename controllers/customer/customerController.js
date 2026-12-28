const { addressError, shippingRules } = require("../../utils/shipping");
const { StatusCodes } = require("http-status-codes");
const ErrorHandler = require("../../middleware/errorHandler");
const Customer = require("../../models/customerModel");
const blogModel = require("../../models/blogModel");
const { sanitizeBlogForResponse } = require("../../utils/blogContentSanitizer");

// Get customer data by ID
module.exports.getCustomerData = async (req, res, next) => {
  try {
    const { id } = req.params;
    const customer = await Customer.findById(id).select("-fcmToken")

    if (!customer) {
      return next(new ErrorHandler("Customer not found", StatusCodes.NOT_FOUND));
    }

    return res.status(StatusCodes.OK).json({
      code: StatusCodes.OK,
      success: true,
      message: "Customer data retrieved successfully",
      data: customer,
    });
  } catch (error) {
    return next(new ErrorHandler(error.message, error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR));
  }
};

// Update customer data
module.exports.updateCustomerData = async (req, res, next) => {
  try {
    const { id } = req.params;
    const updatedData = {};
    for (const key of ["name", "mobile_number", "profile_photo", "addresses"]) {
      if (Object.hasOwn(req.body, key)) updatedData[key] = req.body[key];
    }
    if (req.body.email && req.body.email !== req.user.email)
      return next(new ErrorHandler("Email changes require separate verification.", 400));
    if (updatedData.addresses !== undefined && !Array.isArray(updatedData.addresses))
      return next(new ErrorHandler("Invalid address list.", 400));
    if (Array.isArray(updatedData.addresses)) {
      for (const address of updatedData.addresses) {
        const issue = addressError(address);
        if (issue) return next(new ErrorHandler(issue, StatusCodes.BAD_REQUEST));
        address.country = shippingRules(address.country).country;
        address.pincode = (address.pincode ?? address.zipcode ?? "").trim();
      }
    }

    const customer = await Customer.findByIdAndUpdate(id, updatedData, {
      new: true, projection: { fcmToken: 0 },
      runValidators: true,
    });

    if (!customer) {
      return next(new ErrorHandler("Customer not found", StatusCodes.NOT_FOUND));
    }

    return res.status(StatusCodes.OK).json({
      code: StatusCodes.OK,
      success: true,
      message: "Customer data updated successfully",
      data: customer,
    });
  } catch (error) {
    return next(new ErrorHandler(error.message, error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR));
  }
};

// Check profile completion status
module.exports.checkProfileCompletion = async (req, res, next) => {
  try {
    const { id } = req.params;
    const customer = await Customer.findById(id).select("-fcmToken");

    if (!customer) {
      return next(new ErrorHandler("Customer not found", StatusCodes.NOT_FOUND));
    }

    const requiredFields = ["name", "email", "mobile_number"];
    const isComplete = requiredFields.every((field) => customer[field]);

    return res.status(StatusCodes.OK).json({
      code: StatusCodes.OK,
      success: true,
      message: "Profile completion status retrieved",
      data: { isComplete },
    });
  } catch (error) {
    return next(new ErrorHandler(error.message, error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR));
  }
};

module.exports.getBlogs = async (req, res, next) => {
  try {
    const { search } = req.query;
    let query = { status: "published" };

    if (search) {
      query.$or = [
        { main_title: { $regex: search, $options: "i" } },
        { "content.title": { $regex: search, $options: "i" } },
        { "content.description": { $regex: search, $options: "i" } }
      ];
    }

    const blogs = await blogModel.find(query).sort({ createdAt: -1 });

    res.status(StatusCodes.OK).json({
      success: true,
      count: blogs.length,
      data: blogs.map(sanitizeBlogForResponse),
    });
  } catch (error) {
    return next(new ErrorHandler(error.message, StatusCodes.INTERNAL_SERVER_ERROR));
  }
};

module.exports.getBlog = async (req, res, next) => {
  try {
    const { id } = req.params;

    const blog = await blogModel.findById(id);

    if (!blog) {
      return next(new ErrorHandler("Blog not found", StatusCodes.NOT_FOUND));
    }

    res.status(StatusCodes.OK).json({
      success: true,
      data: sanitizeBlogForResponse(blog),
    });
  } catch (error) {
    return next(new ErrorHandler(error.message, StatusCodes.INTERNAL_SERVER_ERROR));
  }
};
