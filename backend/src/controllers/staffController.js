const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { getAllStaff, getStaffByBranch, findUserById, updateUser, resetUserPassword } = require('../models/userModel');
const { createStaffAccount } = require('../services/userService');
const { invalidateUserCache } = require('../middleware/authMiddleware');
const { getBranchById } = require ('../models/branchModel');
const { isBranchRole } = require('../utils/permissions');

// GET /api/staff  (owner only — ?branchId= optional filter)
async function listStaff(req, res, next) {
  try {
    const { branchId } = req.query;
    const staff = branchId ? await getStaffByBranch(branchId) : await getAllStaff();
    res.json(staff);
  } catch (err) {
    next(err);
  }
}

// GET /api/staff/:id  (owner only)
async function getStaff(req, res, next) {
  try {
    const staff = await findUserById(req.params.id);
    if (!staff) return res.status(404).json({ message: 'Staff not found' });
    res.json(staff);
  } catch (err) {
    next(err);
  }
}

// POST /api/staff  (owner only — creates cashier/owner accounts)
async function createStaff(req, res, next) {
  try {
    const newStaff = await createStaffAccount(req.body);
    res.status(201).json({ message: 'Staff account created', staff: newStaff });
  } catch (err) {
    next(err);
  }
}

// PUT /api/staff/:id  (owner only — edit name, branch, role)
async function editStaff(req, res, next) {
  try {
    const { id } = req.params;
    const current = await findUserById(id);
    if (!current) return res.status(404).json({ message: 'Staff not found' });

    const role = req.body.role ?? current.role;
    const requested = req.body.branch_id !== undefined ? req.body.branch_id : current.branch_id;
    const branch_id = role === 'owner' ? null : requested;

    if (isBranchRole(role)) {
      if (!branch_id) return res.status(400).json({ message: 'This account must be assigned to a branch.' });
      if (Number(branch_id) !== current.branch_id) {
        const branch = await getBranchById(branch_id);
        if (!branch) return res.status(400).json({ message: 'Branch not found' });
        if (!branch.is_active) return res.status(400).json({ message: 'That branch is deactivated. Choose an active branch.' });
      }
    }

    const staff = await updateUser(id, { ...req.body, role, branch_id });
    invalidateUserCache(id);
    res.json({ message: 'Staff updated', staff });
  } catch (err) { next(err); }
}

// PATCH /api/staff/:id/deactivate  (owner only)
async function deactivateStaff(req, res, next) {
  try {
    const { id } = req.params;

    if (Number(id) === req.user.user_id) {
      return res.status(400).json({ message: 'You cannot deactivate your own account' });
    }

    const staff = await updateUser(id, { is_active: false });
    if (!staff) return res.status(404).json({ message: 'Staff not found' });
    invalidateUserCache(id);
    res.json({ message: 'Staff deactivated', staff });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/staff/:id/activate  (owner only)
async function activateStaff(req, res, next) {
  try {
    const { id } = req.params;
    const staff = await updateUser(id, { is_active: true });
    if (!staff) return res.status(404).json({ message: 'Staff not found' });
    invalidateUserCache(id);
    res.json({ message: 'Staff reactivated', staff });
  } catch (err) {
    next(err);
  }
}

// No look-alike characters (0, O, 1, l, I, o), so it can be read out or typed without mistakes.
const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const generateTempPassword = (length = 10) =>
  Array.from({ length }, () => TEMP_ALPHABET[crypto.randomInt(TEMP_ALPHABET.length)]).join('');

// POST /api/staff/:id/reset-password  (owner only)
async function resetStaffPassword(req, res, next) {
  try {
    const { id } = req.params;
    if (Number(id) === req.user.user_id) {
      return res.status(400).json({ message: 'Use Change password to update your own password' });
    }
    if (!(await findUserById(id))) return res.status(404).json({ message: 'Staff not found' });

    const temporary_password = generateTempPassword();
    const staff = await resetUserPassword({
      id,
      hashedPassword: await bcrypt.hash(temporary_password, 10),
      resetBy: req.user.user_id,
      changedAt: new Date(),
    });
    invalidateUserCache(id);

    // The plain password is returned this one time and never stored.
    res.json({ message: 'Password reset', staff, temporary_password, expires_at: staff.temp_password_expires_at });
  } catch (err) {
    next(err);
  }
}

// POST /api/staff/:id/unlock  (owner only): clears the sign-in lockout without touching the password
async function unlockStaff(req, res, next) {
  try {
    const staff = await findUserById(req.params.id);
    if (!staff) return res.status(404).json({ message: 'Staff not found' });
    require('../routes/authRoutes').resetAccountLimit(staff.user_name);
    res.json({ message: `${staff.full_name} can sign in again`, staff: { user_id: staff.user_id, full_name: staff.full_name } });
  } catch (err) {
    next(err);
  }
}

module.exports = { listStaff, getStaff, createStaff, editStaff, deactivateStaff, activateStaff, resetStaffPassword, unlockStaff };