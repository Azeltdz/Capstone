const express = require('express');
const router = express.Router();

const { login, getMe, changePassword, logout } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { loginRules, changePasswordRules } = require('../middleware/validators/authValidators');
const rateLimit = require('express-rate-limit');

const failedLimiter = ({ windowMs, max, message, keyGenerator }) =>
  rateLimit({
    windowMs,
    max,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    message: { message, code: 'RATE_LIMITED' },
  });

const normalise = (req) => String(req.body?.user_name ?? '').trim().toLowerCase().slice(0, 64);

// 1. Per account: 5 failed tries for the same username in 10 minutes.
const accountLimiter = failedLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many failed attempts for this account. Wait 10 minutes or ask the Owner to unlock it.',
  keyGenerator: (req) => `acct:${normalise(req) || req.ip}`,
});

const ownerLimiter = failedLimiter({
  windowMs: 5 * 60 * 1000,
  max: 15,
  message: 'Too many failed attempts. Wait 5 minutes and try again.',
  keyGenerator: (req) => `owner:${normalise(req) || req.ip}`,
});

const accountOrOwner = (req, res, next) => (req.body?.portal === 'owner' ? ownerLimiter(req, res, next) : accountLimiter(req, res, next));

const ipLimiter = failedLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many failed attempts from this network. Try again in a few minutes.',
  keyGenerator: (req) => `ip:${req.ip}`,
});

const changeLimiter = failedLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many failed attempts. Try again in 15 minutes.',
  keyGenerator: (req) => `chg:${req.ip}`,
});

router.post('/login', ipLimiter, accountOrOwner, loginRules, login);
router.get('/me', protect, getMe);
router.post('/change-password', protect, changeLimiter, changePasswordRules, changePassword);
router.post('/logout', protect, logout);

const resetAccountLimit = (userName) => {
  const name = String(userName).trim().toLowerCase();
  accountLimiter.resetKey(`acct:${name}`);
  ownerLimiter.resetKey(`owner:${name}`);
};

module.exports = router;
module.exports.resetAccountLimit = resetAccountLimit;