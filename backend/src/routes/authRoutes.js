const express = require('express');
const router = express.Router();

const rateLimitLib = require('express-rate-limit');
const rateLimit = rateLimitLib.rateLimit ?? rateLimitLib;
const { ipKeyGenerator } = rateLimitLib;

const { login, getMe, changePassword, logout } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { loginRules, changePasswordRules } = require('../middleware/validators/authValidators');

const failedLimiter = ({ windowMs, max, message, keyGenerator }) =>
  rateLimit({
    windowMs,
    max,
    skipSuccessfulRequests: true, // only failed sign-ins count
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    message: { message, code: 'RATE_LIMITED' },
  });

const ipKey = (req) => ipKeyGenerator(req.ip);
const normalise = (req) => String(req.body?.user_name ?? '').trim().toLowerCase().slice(0, 64);

// 1. Per cashier account: 5 failed tries for the same username in 10 minutes.
const accountLimiter = failedLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: 'Too many failed attempts for this account. Wait 10 minutes or ask the owner to unlock it.',
  keyGenerator: (req) => `acct:${normalise(req) || ipKey(req)}`,
});

// 2. Owner portal: a softer limit and a shorter lock.
const ownerLimiter = failedLimiter({
  windowMs: 5 * 60 * 1000,
  max: 15,
  message: 'Too many failed attempts. Wait 5 minutes and try again.',
  keyGenerator: (req) => `owner:${normalise(req) || ipKey(req)}`,
});

// 3. Per network: a high ceiling a whole shop of typos can't reach, but one attacker guessing many usernames will.
const ipLimiter = failedLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many failed attempts from this network. Try again in a few minutes.',
  keyGenerator: (req) => `ip:${ipKey(req)}`,
});

const changeLimiter = failedLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many failed attempts. Try again in 15 minutes.',
  keyGenerator: (req) => `chg:${ipKey(req)}`,
});

// owner sign-ins use the softer limiter, cashier sign-ins use the account limiter
const accountOrOwner = (req, res, next) =>
  (req.body?.portal === 'owner' ? ownerLimiter(req, res, next) : accountLimiter(req, res, next));

router.post('/login', ipLimiter, accountOrOwner, loginRules, login);
router.get('/me', protect, getMe);
router.post('/change-password', protect, changeLimiter, changePasswordRules, changePassword);
router.post('/logout', protect, logout);

// Clears the lockout counters for one username (used by the Unlock button on the Staff page).
const resetAccountLimit = (userName) => {
  const name = String(userName).trim().toLowerCase();
  accountLimiter.resetKey(`acct:${name}`);
  ownerLimiter.resetKey(`owner:${name}`);
};

module.exports = router;
module.exports.resetAccountLimit = resetAccountLimit;