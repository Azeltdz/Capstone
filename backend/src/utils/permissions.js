const BRANCH_ROLES = new Set(['cashier', 'kitchen']);

// owner = everything. cashier keeps its existing route-by-route access. kitchen = the list below.
const PERMISSIONS = {
  owner: ['*'],
  cashier: [],
  kitchen: ['inventory:view', 'inventory:restock', 'inventory:spoilage', 'inventory:count', 'shopping:view'],
};

const permissionsFor = (role) => PERMISSIONS[role] ?? [];
const can = (role, permission) => {
  const list = permissionsFor(role);
  return list.includes('*') || list.includes(permission);
};
const isBranchRole = (role) => BRANCH_ROLES.has(role);

const requirePermission = (...permissions) => (req, res, next) =>
  permissions.some((p) => can(req.user?.role, p)) ? next() : res.status(403).json({ message: 'Forbidden' });

// Deny by default: a kitchen account can call ONLY these endpoints, whatever any route's own checks say.
const KITCHEN_ALLOWED = [
  ['GET', /^\/api\/auth\/me$/],
  ['POST', /^\/api\/auth\/(change-password|logout)$/],
  ['GET', /^\/api\/branches$/],
  ['GET', /^\/api\/branches\/\d+\/inventory(\/low-stock)?$/],
  ['GET', /^\/api\/inventory\/\d+\/movements$/],
  ['POST', /^\/api\/inventory\/\d+\/movements$/],
  ['GET', /^\/api\/kitchen\/(shopping-list|stock-cover)$/],
];
const kitchenAllows = (method, url) => {
  const path = String(url).split('?')[0].replace(/\/+$/, '');
  return KITCHEN_ALLOWED.some(([m, re]) => m === method && re.test(path));
};

module.exports = { permissionsFor, can, isBranchRole, requirePermission, kitchenAllows };