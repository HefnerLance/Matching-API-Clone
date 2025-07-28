import { Router } from 'express';
import { body } from 'express-validator';
import {
  handleMatchBusiness,
  handleMatchFromSource,
  handleReconcileBubble,
  handleReconcileDomainNetworks,
  handleFlagForAudit
} from '../controllers/matching.controller';

const router = Router();

/**
 * POST /api/v1/match-business
 * Finds potential business matches for a given set of fields sent directly in the body.
 */
router.post('/match-business', handleMatchBusiness);

/**
 * POST /api/v1/match
 * Fetches a payment object from a specified source ('bubble' or 'domainNetworks')
 * by its ID and then finds potential matches.
 */
router.post(
  '/match',
  [
    body('paymentId').isString().notEmpty(),
    body('source').isIn(['bubble', 'domainNetworks']).withMessage('Source must be either "bubble" or "domainNetworks"'),
  ],
  handleMatchFromSource
);

/**
 * POST /api/v1/reconcile/bubble
 * Confirms a match for a Bubble payment, creating a reconciled payment record.
 */
router.post(
  '/reconcile/bubble',
  [
    body('paymentId').isString().notEmpty(),
    body('businessId').isString().notEmpty(),
    body('pincode').isString().notEmpty(),
  ],
  handleReconcileBubble
);

/**
 * POST /api/v1/reconcile/domainnetworks
 * Confirms a match for a DomainNetworks payment, creating a reconciled payment record.
 */
router.post(
  '/reconcile/domainnetworks',
  [
    body('paymentId').isString().notEmpty(),
    body('businessId').isString().notEmpty(),
    body('pincode').isString().notEmpty(),
  ],
  handleReconcileDomainNetworks
);

/**
 * POST /api/v1/flag-for-audit
 * Creates or updates a document in the audit_staging collection for manual review.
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

export default router;
