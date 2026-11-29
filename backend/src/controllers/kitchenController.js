const analytics = require('../services/analyticsService');

// GET /api/kitchen/shopping-list: what the branch should buy. Quantities only, never prices.
async function shoppingList(req, res, next) {
  try {
    const data = await analytics.getProcurement(req.user.branch_id);
    res.json({
      horizon_days: data.horizon_days,
      items: data.items.map((i) => ({
        ingredient_id: i.ingredient_id,
        ingredient_name: i.ingredient_name,
        unit: i.unit,
        on_hand: i.on_hand,
        days_of_cover: i.days_of_cover,
        urgent: i.urgent,
        order_qty: i.order_qty,
        transfer_qty: i.transfer_qty,
        transfer_from: i.transfer_from,
      })),
    });
  } catch (err) { next(err); }
}

// GET /api/kitchen/stock-cover: days of cover per ingredient, for the Inventory screen.
async function stockCover(req, res, next) {
  try {
    const { usage } = await analytics.getAllocation();
    res.json(
      usage
        .filter((u) => u.branch_id === req.user.branch_id)
        .map(({ branch_id, ingredient_id, days_of_cover, status, daily_usage }) => ({
          branch_id, ingredient_id, days_of_cover, status, daily_usage,
        }))
    );
  } catch (err) { next(err); }
}

module.exports = { shoppingList, stockCover };