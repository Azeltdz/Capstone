const express = require('express');
const router = express.Router();
const { editBOM, removeFromBOM } = require('../controllers/bomController');
const { protect } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const { bomEntryRules, idRule } = require('../middleware/validators/menuValidators');

router.put('/:id', protect, requireRole('owner'), bomEntryRules, editBOM);
router.delete('/:id', protect, requireRole('owner'), idRule, removeFromBOM);

module.exports = router;