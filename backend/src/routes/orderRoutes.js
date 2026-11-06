const express = require('express');
const router = express.Router();
const {
  placeOrder, listOrders, getOrder, getReceipt, settlePayment, updateOrderStatus, 
  combineOrders, voidOrder, transferOrder, uploadProof, getProof,
} = require('../controllers/posController');
const { protect } = require('../middleware/authMiddleware');
const {
  placeOrderRules, orderIdRule, listOrdersRules, settlePaymentRules, orderStatusRules, combineRules, voidOrderRules, transferRules
} = require('../middleware/validators/orderValidators');
const uploadProofMw = require('../middleware/uploadProof');

router.use(protect);

router.post('/', placeOrderRules, placeOrder);
router.get('/', listOrdersRules, listOrders);
router.get('/:id', orderIdRule, getOrder);
router.get('/:id/receipt', orderIdRule, getReceipt);
router.patch('/:id/payment', settlePaymentRules, settlePayment);
router.patch('/:id/status', orderStatusRules, updateOrderStatus);

router.post('/combine', combineRules, combineOrders);
router.patch('/:id/void', voidOrderRules, voidOrder);
router.patch('/:id/transfer', transferRules, transferOrder);

router.post('/:id/proof', orderIdRule, uploadProofMw, uploadProof);
router.get('/:id/proof', orderIdRule, getProof);

module.exports = router;