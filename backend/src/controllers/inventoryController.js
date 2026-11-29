const {
  getInventoryByBranch, getAllInventory, getInventoryById, findInventoryEntry, createInventoryEntry,
  updateInventoryEntry, getLowStockByBranch, getLowStockAll, recordMovement, listMovements, deleteInventoryEntry
} = require('../models/inventoryModel');
const { getBranchById } = require('../models/branchModel');
const { getIngredientById } = require('../models/ingredientModel');
const { isWholeUnit } = require('../constants/units');
const { isBranchRole, can } = require('../utils/permissions');

const wholeError = { message: 'Pieces must be whole numbers (no decimals).' };

function assertBranchAccess(req, branchId) {
  if (isBranchRole(req.user.role) && Number(branchId) !== req.user.branch_id) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }
}

// GET /api/branches/:branchId/inventory
async function listInventory(req, res, next) {
  try {
    const { branchId } = req.params;
    assertBranchAccess(req, branchId);

    const branch = await getBranchById(branchId);
    if (!branch) return res.status(404).json({ message: 'Branch not found' });

    const rows = await getInventoryByBranch(branchId);
    // Kitchen staff never receive cost fields: they are removed here, not just hidden on screen.
    res.json(req.user.role === 'kitchen' ? rows.map(({ unit_cost, ...rest }) => rest) : rows);
  } catch (err) { next(err); }
}

async function listAllInventory(req, res, next) {
  try {
    res.json(await getAllInventory());
  } catch (err) { next(err); }
}

async function lowStockForBranch(req, res, next) {
  try {
    const { branchId } = req.params;
    assertBranchAccess(req, branchId);
    res.json(await getLowStockByBranch(branchId));
  } catch (err) { next(err); }
}

async function lowStockAllBranches(req, res, next) {
  try {
    res.json(await getLowStockAll());
  } catch (err) { next(err); }
}

async function addInventoryEntry(req, res, next) {
  try {
    const { branchId } = req.params;
    const { ingredient_id, quantity_on_hand, reorder_threshold } = req.body;

    const branch = await getBranchById(branchId);
    if (!branch) return res.status(404).json({ message: 'Branch not found' });

    const ingredient = await getIngredientById(ingredient_id);
    if (!ingredient) return res.status(404).json({ message: 'Ingredient not found' });

    if (isWholeUnit(ingredient.unit)
        && !(Number.isInteger(Number(quantity_on_hand ?? 0)) && Number.isInteger(Number(reorder_threshold)))) {
      return res.status(400).json(wholeError);
    }

    const existing = await findInventoryEntry(branchId, ingredient_id);
    if (existing) {
      return res.status(409).json({ message: 'This ingredient already has an inventory record for this branch. Use PUT/PATCH to update it.' });
    }

    const entry = await createInventoryEntry({
      branch_id: branchId, ingredient_id, quantity_on_hand, reorder_threshold, performed_by: req.user.user_id,
    });
    res.status(201).json({ message: 'Inventory record created', entry });
  } catch (err) { next(err); }
}

async function editInventory(req, res, next) {
  try {
    const { id } = req.params;
    const existing = await getInventoryById(id);
    if (!existing) return res.status(404).json({ message: 'Inventory record not found' });

    if (isWholeUnit(existing.unit) && !Number.isInteger(Number(req.body.reorder_threshold))) {
      return res.status(400).json(wholeError);
    }

    const entry = await updateInventoryEntry(id, { reorder_threshold: req.body.reorder_threshold });
    res.json({ message: 'Inventory updated', entry });
  } catch (err) { next(err); }
}

async function removeInventoryEntry(req, res, next) {
  try {
    const { id } = req.params;
    const existing = await getInventoryById(id);
    if (!existing) return res.status(404).json({ message: 'Inventory record not found' });

    await deleteInventoryEntry(id);
    res.json({ message: 'Inventory record deleted' });
  } catch (err) { next(err); }
}

const MOVEMENT_PERMISSION = { restock: 'inventory:restock', spoilage: 'inventory:spoilage', adjustment: 'inventory:count' };

async function addMovement(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!can(req.user.role, MOVEMENT_PERMISSION[req.body.type])) {
      return res.status(403).json({ message: 'You are not allowed to record this kind of stock change.' });
    }
    // A branch-bound user can only change their own branch's stock.
    if (isBranchRole(req.user.role)) {
      const row = await getInventoryById(id);
      if (!row || row.branch_id !== req.user.branch_id) return res.status(404).json({ message: 'Inventory record not found' });
    }
    const result = await recordMovement({
      inventory_id: id,
      type: req.body.type,
      quantity: Number(req.body.quantity),
      unit: req.body.unit,
      reason: req.body.reason?.trim(),
      performed_by: req.user.user_id,
    });
    res.status(201).json({ message: 'Stock updated', ...result });
  } catch (err) { next(err); }
}

async function getMovements(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await getInventoryById(id);
    if (!row || (isBranchRole(req.user.role) && row.branch_id !== req.user.branch_id)) {
      return res.status(404).json({ message: 'Inventory record not found' });
    }
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(req.query.pageSize)) || 25));
    const { rows, total } = await listMovements(id, pageSize, (page - 1) * pageSize);
    res.json({ rows, total, page, page_size: pageSize, page_count: Math.max(1, Math.ceil(total / pageSize)) });
  } catch (err) { next(err); }
}

module.exports = {
  listInventory, lowStockForBranch, lowStockAllBranches, listAllInventory, addInventoryEntry, 
  editInventory, removeInventoryEntry, addMovement, getMovements
};