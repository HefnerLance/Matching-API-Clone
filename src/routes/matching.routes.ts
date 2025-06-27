const { Router } = require('express');
const { body } = require('express-validator');
const {
  handleMatchBusiness,
  handleMatchById,
  handleReconcilePayment,
  handleFlagForAudit
} = require('../controllers/matching.controller');

const router = Router();

/**
 * POST /api/v1/match-business
 * Finds potential business matches for a given set of fields.
 */
router.post('/match-business', handleMatchBusiness);

/**
 * POST /api/v1/match-by-id
 * Finds matches by fetching the payment object directly from Bubble's Data API.
 */
router.post(
  '/match-by-id',
  [body('paymentId').isString().notEmpty()],
  handleMatchById
);

/**
 * POST /api/v1/reconcile-payment
 * Confirms a match, saves a new reconciled payment document, and updates Bubble.
 */
router.post(
  '/reconcile-payment',
  [
    body('paymentId').isString().notEmpty(),
    body('businessId').isString().notEmpty(),
    body('pincode').isString().notEmpty(),
  ],
  handleReconcilePayment
);

/**
 * POST /api/v1/flag-for-audit
 * Creates or updates a document in the audit_staging collection.
 */
router.post(
  '/flag-for-audit',
  [
    body('businessId').isString().notEmpty(),
    body('flag').isString().notEmpty(),
    body('actorId').isString().notEmpty(),
  ],
  handleFlagForAudit
);

module.exports = router;
