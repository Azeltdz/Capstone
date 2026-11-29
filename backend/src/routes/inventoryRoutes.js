const express = require('express');
const router = express.Router();
const c = require('../controllers/inventoryController');
const { protect } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const { requirePermission } = require('../utils/permissions');
const {
  createInventoryRules, updateInventoryRules, movementRules, movementListRules
} = require('../middleware/validators/inventoryValidators');

// nested under /branches/:branchId (cashiers and kitchen are limited to their own branch in the controller)
router.get('/branches/:branchId/inventory', protect, c.listInventory);
router.get('/branches/:branchId/inventory/low-stock', protect, c.lowStockForBranch);
router.post('/branches/:branchId/inventory', protect, requireRole('owner'), createInventoryRules, c.addInventoryEntry);

// owner only
router.get('/inventory', protect, requireRole('owner'), c.listAllInventory);
router.get('/inventory/low-stock', protect, requireRole('owner'), c.lowStockAllBranches);
router.put('/inventory/:id', protect, requireRole('owner'), updateInventoryRules, c.editInventory);
router.delete('/inventory/:id', protect, requireRole('owner'), c.removeInventoryEntry);

// owner and kitchen (the controller checks the exact kind of change and the branch)
router.post('/inventory/:id/movements', protect,
  requirePermission('inventory:restock', 'inventory:spoilage', 'inventory:count'), movementRules, c.addMovement);
router.get('/inventory/:id/movements', protect, requirePermission('inventory:view'), movementListRules, c.getMovements);

module.exports = router;