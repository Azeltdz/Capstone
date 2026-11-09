const express = require('express');
const router = express.Router();

const { login, getMe, changePassword, logout } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { loginRules, changePasswordRules } = require('../middleware/validators/authValidators');
const rateLimit = require('express-rate-limit');

const failedAttemptLimiter = (message) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
  });

const loginLimiter = failedAttemptLimiter('Too many failed attempts. Try again in 15 minutes.');
const changeLimiter = failedAttemptLimiter('Too many failed attempts. Try again in 15 minutes.');

router.post('/login', loginLimiter, loginRules, login);
router.get('/me', protect, getMe);
router.post('/change-password', protect, changeLimiter, changePasswordRules, changePassword);
router.post('/logout', protect, logout);

module.exports = router;