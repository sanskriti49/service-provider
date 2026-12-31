const router = require("express").Router();
const Joi = require("joi");
const auth = require("../controllers/authController");
const { firstStep: signedIn } = require("../middleware/verifyToken");
const adminAudit = require("../middleware/adminAudit");
const human = require("../middleware/verifyRecaptcha");
const validate = require("../middleware/validate");
const { authLimiter, addressLimiter } = require("../middleware/rateLimiter");
const { passwordRule } = require("../utils/passwordPolicy");
const { uuidParam } = require("../utils/params");

const email = Joi.string().trim().max(254).email({ tlds: false }).required().messages({ "*": "Enter a valid email address" });
const typedPassword = Joi.string().max(1000).required().messages({ "*": "Enter your password" });
const role = Joi.string().valid("customer", "provider").required().messages({ "*": "Invalid role selected" });
const phone = Joi.string().trim().allow("", null).pattern(/^\+91 ?[6-9]\d{9}$/)
	.messages({ "*": "Phone must be a valid Indian number (+91 followed by 10 digits)" });
const code = Joi.string().trim().pattern(/^\d{6}$/).required().messages({ "*": "Valid OTP is required" });

router.param("id", uuidParam);
router.post("/register", authLimiter, human, validate({ name: Joi.string().trim().min(2).max(100).required().messages({ "*": "Enter your name" }), email, password: passwordRule, role, phone }), auth.register);
router.post("/login", authLimiter, human, validate({ email, password: typedPassword }), auth.login);
const secondStep = Joi.string().trim().min(6).max(40).messages({ "*": "Enter the 6 digits from your app" });
router.post("/login/two-factor", authLimiter, validate({ challenge: Joi.string().max(2000).required(), code: secondStep.required() }), auth.finishLogin);
router.get("/two-factor", signedIn, auth.twoFactorStatus);
router.post("/two-factor/setup", authLimiter, signedIn, validate({ password: Joi.string().max(1000).allow("", null), code: secondStep.allow("", null) }), adminAudit, auth.setUpTwoFactor);
router.post("/two-factor/confirm", authLimiter, signedIn, validate({ code }), adminAudit, auth.confirmTwoFactor);
router.post("/google", addressLimiter, validate({ googleToken: Joi.string().max(10000).required(), lat: Joi.number().allow(null), lng: Joi.number().allow(null), location: Joi.string().max(200).allow("", null) }), auth.googleSignIn);
router.post("/logout", signedIn, auth.logout);
router.get("/me", signedIn, auth.me);
router.post("/set-role", signedIn, validate({ role }), auth.setRole);
router.get("/sessions", signedIn, auth.listSessions);
router.delete("/sessions/:id", signedIn, auth.endSession);
router.post("/sessions/end-others", signedIn, auth.endOtherSessions);
router.post("/forgot-password", authLimiter, validate({ email }), auth.forgotPassword);
router.put("/reset-password/:resetToken", authLimiter, validate({ password: passwordRule }), auth.resetPassword);
router.post("/update-password", authLimiter, signedIn, validate({ currentPassword: Joi.string().max(1000).allow("", null), newPassword: passwordRule }), auth.updatePassword);
router.post("/request-email-change", authLimiter, signedIn, validate({ newEmail: email }), auth.requestEmailChange);
router.post("/verify-email-change", authLimiter, signedIn, validate({ otp: code }), auth.verifyEmailChange);

module.exports = router;
