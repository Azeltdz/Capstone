import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { permissionsFor, can, isBranchRole, requirePermission, kitchenAllows } = require('../../src/utils/permissions.js');

describe('permissions', () => {
  it('gives each role its list', () => {
    expect(permissionsFor('owner')).toEqual(['*']);
    expect(permissionsFor('cashier')).toEqual([]);
    expect(permissionsFor('kitchen')).toEqual([
      'inventory:view', 'inventory:restock', 'inventory:spoilage', 'inventory:count', 'shopping:view',
    ]);
    expect(permissionsFor('stranger')).toEqual([]);
  });

  it('lets the owner do anything and kitchen only what it was given', () => {
    expect(can('owner', 'anything:at-all')).toBe(true);
    expect(can('kitchen', 'inventory:restock')).toBe(true);
    expect(can('kitchen', 'inventory:manage')).toBe(false);
    expect(can('cashier', 'inventory:restock')).toBe(false);
  });

  it('treats cashier and kitchen as branch roles', () => {
    expect(isBranchRole('cashier')).toBe(true);
    expect(isBranchRole('kitchen')).toBe(true);
    expect(isBranchRole('owner')).toBe(false);
  });
});

describe('requirePermission', () => {
  const run = (role, ...permissions) => {
    const res = { code: null, status(c) { this.code = c; return this; }, json() { return this; } };
    let passed = false;
    requirePermission(...permissions)({ user: role ? { role } : undefined }, res, () => { passed = true; });
    return { passed, code: res.code };
  };

  it('passes when the role has any of the permissions', () => {
    expect(run('owner', 'inventory:manage').passed).toBe(true);
    expect(run('kitchen', 'inventory:restock').passed).toBe(true);
    expect(run('kitchen', 'inventory:manage', 'inventory:count').passed).toBe(true);
  });

  it('answers 403 otherwise, including with no user', () => {
    expect(run('kitchen', 'inventory:manage')).toEqual({ passed: false, code: 403 });
    expect(run('cashier', 'inventory:count')).toEqual({ passed: false, code: 403 });
    expect(run(undefined, 'inventory:count')).toEqual({ passed: false, code: 403 });
  });
});

describe('the kitchen allow-list', () => {
  it.each([
    ['GET', '/api/auth/me'], ['POST', '/api/auth/change-password'], ['POST', '/api/auth/logout'],
    ['GET', '/api/branches'], ['GET', '/api/branches/2/inventory'], ['GET', '/api/branches/2/inventory/low-stock'],
    ['GET', '/api/branches/2/inventory/'], ['GET', '/api/inventory/5/movements?page=2'],
    ['POST', '/api/inventory/5/movements'], ['GET', '/api/kitchen/shopping-list'], ['GET', '/api/kitchen/stock-cover'],
  ])('allows %s %s', (method, url) => {
    expect(kitchenAllows(method, url)).toBe(true);
  });

  it.each([
    ['GET', '/api/orders'], ['POST', '/api/orders'], ['PATCH', '/api/orders/1/void'], ['GET', '/api/menu-items'],
    ['GET', '/api/inventory'], ['GET', '/api/inventory/low-stock'], ['PUT', '/api/inventory/5'],
    ['DELETE', '/api/inventory/5'], ['POST', '/api/branches/2/inventory'], ['GET', '/api/analytics/insights'],
    ['GET', '/api/staff'], ['GET', '/api/branches/summary'], ['GET', '/api/branches/abc/inventory'],
    ['GET', '/api/auth/change-password'], ['GET', '/api/kitchen/shopping-list/extra'],
    ['GET', '/api/inventory/5/movements/../../orders'],
  ])('refuses %s %s', (method, url) => {
    expect(kitchenAllows(method, url)).toBe(false);
  });
});