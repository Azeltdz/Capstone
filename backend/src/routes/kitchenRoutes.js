const express = require('express');
const router = express.Router();
const c = require('../controllers/kitchenController');
const { protect } = require('../middleware/authMiddleware');
const { requirePermission } = require('../utils/permissions');

router.use(protect);
router.get('/shopping-list', requirePermission('shopping:view'), c.shoppingList);
router.get('/stock-cover', requirePermission('inventory:view'), c.stockCover);

module.exports = router;