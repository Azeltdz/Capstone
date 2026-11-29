const express = require('express');
const router = express.Router();
const c = require('../controllers/analyticsController');
const { protect } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(protect, requireRole('owner'));

router.get('/trends', c.getTrends);
router.get('/procurement', c.getProcurement);
router.get('/allocation', c.getAllocation);
router.post('/forecasts/refresh', c.refreshForecasts);
router.get('/branch-anomalies', c.getBranchAnomalies);
router.get('/food-costing', c.getFoodCosting);
router.get('/dashboard', c.getDashboard);
router.get('/branch-comparison', c.getBranchComparison);
router.get('/insights', c.getInsights);

module.exports = router;