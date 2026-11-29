const bcrypt = require('bcrypt');
const { findUserByUsername, findUserById, getPasswordHash, setOwnPassword } = require('../models/userModel');
const generateToken = require('../utils/generateToken');
const { invalidateUserCache } = require('../middleware/authMiddleware');
const { isWithinHours, describeHours } = require('../utils/shift');
const { isBranchRole, permissionsFor } = require('../utils/permissions');

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const BAD_LOGIN = { message: 'Invalid Credentials' };

async function login(req, res, next) {
  try {
    const { user_name, password, portal } = req.body;
    const user = await findUserByUsername(user_name);
    const passwordOk = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);

    if (!user || !passwordOk || !user.is_active || user.role !== portal) {
      return res.status(401).json(BAD_LOGIN);
    }

    // An unused temporary password stops working after 24 hours.
    if (user.must_change_password && user.temp_password_expires_at && new Date(user.temp_password_expires_at) < new Date()) {
      return res.status(401).json(BAD_LOGIN);
    }

    if (isBranchRole(user.role) && (!user.branch_id || user.branch_is_active === false)) {
      return res.status(403).json({
        message: user.branch_id
          ? 'Your branch is deactivated. Please contact the owner.'
          : 'No branch is assigned to this account. Please contact the owner.',
        code: 'BRANCH_INACTIVE',
      });
    }

    if (isBranchRole(user.role) && !isWithinHours(user.branch_opens_at, user.branch_closes_at)) {
      return res.status(403).json({
        message: `Your branch is closed right now. Cashiers can sign in around opening hours (${describeHours(user.branch_opens_at, user.branch_closes_at)}). Please contact the owner.`,
        code: 'OUTSIDE_HOURS',
      });
    }

    res.json({
      message: 'Login successful',
      token: generateToken(user),
      user: {
        user_id: user.user_id,
        full_name: user.full_name,
        user_name: user.user_name,
        role: user.role,
        branch_id: user.branch_id,
        permissions: permissionsFor(user.role),
        must_change_password: !!user.must_change_password,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res, next) {
  try {
    const user = await findUserById(req.user.user_id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ user: { ...user, permissions: permissionsFor(user.role) } });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/change-password  (any signed-in user, including one forced to change a temporary password)
async function changePassword(req, res, next) {
  try {
    const { current_password, new_password } = req.body;
    const hash = await getPasswordHash(req.user.user_id);
    if (!hash || !(await bcrypt.compare(current_password, hash))) {
      return res.status(400).json({ message: 'Your current password is incorrect' });
    }
    if (current_password === new_password) {
      return res.status(400).json({ message: 'Choose a password different from the current one' });
    }

    const user = await setOwnPassword(req.user.user_id, await bcrypt.hash(new_password, 10), new Date());
    invalidateUserCache(req.user.user_id);

    // Every older token is now invalid, so hand back a fresh one.
    res.json({
      message: 'Password changed',
      token: generateToken(user),
      user: {
        user_id: user.user_id,
        full_name: user.full_name,
        user_name: user.user_name,
        role: user.role,
        branch_id: user.branch_id,
        permissions: permissionsFor(user.role),
        must_change_password: false,
      },
    });
  } catch (err) {
    next(err);
  }
}

function logout(req, res) {
  res.clearCookie('token').json({ message: 'Logged out' });
}

module.exports = { login, getMe, changePassword, logout };