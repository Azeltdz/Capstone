const jwt = require('jsonwebtoken');
const config = require('../config/config');
const { findUserById } = require('../models/userModel');
const { isWithinHours, describeHours } = require('../utils/shift');
const { isBranchRole, kitchenAllows } = require('../utils/permissions');

const CACHE_MS = 15 * 1000;
const cache = new Map();

// While a temporary password is in force, only these routes work.
const ALLOWED_WHILE_CHANGING = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout']);

async function loadUser(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.user;
  const user = await findUserById(id);
  cache.set(id, { user, at: Date.now() });
  return user;
}

const invalidateUserCache = (id) => cache.delete(Number(id));
const clearUserCache = () => cache.clear();
const deny = (res, code, message) => res.status(401).json({ message, code });

async function protect(req, res, next) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies?.token;
  if (!token) return deny(res, 'SESSION_EXPIRED', 'Not authenticated');

  let decoded;
  try {
    decoded = jwt.verify(token, config.accessTokenSecret);
  } catch {
    return deny(res, 'SESSION_EXPIRED', 'Invalid or expired token');
  }

  try {
    const user = await loadUser(decoded.user_id);
    if (!user || !user.is_active) return deny(res, 'ACCOUNT_INACTIVE', 'Account inactive or not found');

    // A password reset or change ends every older session.
    if (user.password_changed_at) {
      const changedAt = Math.floor(new Date(user.password_changed_at).getTime() / 1000);
      if (decoded.iat < changedAt) return deny(res, 'SESSION_EXPIRED', 'Your password was changed. Please sign in again.');
    }

    // Branch-bound roles (cashier, kitchen) need an active branch and must work inside its opening hours.
    if (isBranchRole(user.role) && (!user.branch_id || user.branch_is_active === false)) {
      return deny(res, 'BRANCH_INACTIVE', 'Your branch is deactivated');
    }
    if (isBranchRole(user.role) && !isWithinHours(user.branch_opens_at, user.branch_closes_at)) {
      return deny(res, 'OUTSIDE_HOURS', `Your branch is closed right now (${describeHours(user.branch_opens_at, user.branch_closes_at)}).`);
    }

    if (user.must_change_password && !ALLOWED_WHILE_CHANGING.has(req.originalUrl.split('?')[0])) {
      return res.status(403).json({ message: 'Choose a new password first', code: 'PASSWORD_CHANGE_REQUIRED' });
    }

    // Kitchen accounts are deny-by-default: anything not on the short allow-list is refused here.
    if (user.role === 'kitchen' && !kitchenAllows(req.method, req.originalUrl)) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    req.user = { user_id: user.user_id, role: user.role, branch_id: user.branch_id };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { protect, invalidateUserCache, clearUserCache };