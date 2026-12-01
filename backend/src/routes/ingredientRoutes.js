const express = require('express');
const router = express.Router();
const c = require('../controllers/ingredientController');
const { protect } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const { ingredientRules, ingredientUpdateRules, idRule } = require('../middleware/validators/menuValidators');

router.use(protect, requireRole('owner'));

router.get('/', c.listIngredients);
router.get('/:id', idRule, c.getIngredient);
router.post('/', ingredientRules, c.addIngredient);
router.put('/:id', ingredientUpdateRules, c.editIngredient);
router.delete('/:id', idRule, c.removeIngredient);

module.exports = router;