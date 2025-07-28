import { Router } from 'express';
import { body } from 'express-validator';
import { handleBatchReconcile } from '../controllers/batch.controller';

const router = Router();

/**
 * POST /api/v1/batch/reconcile
 * Processes a list of payment objects (each with an ID and a source) and
 * auto-reconciles the ones with high scores.
 */
router.post(
  '/reconcile',
  [
    body()
      .isArray({ min: 1 })
      .withMessage('Request body must be an array with at least one payment object.'),
    body('*.paymentId')
      .isString()
      .notEmpty()
      .withMessage('Each payment object must have a non-empty paymentId.'),
    body('*.source')
      .isIn(['bubble', 'domainNetworks'])
      .withMessage('Each payment object must have a source of either "bubble" or "domainNetworks".')
  ],
  handleBatchReconcile
);

export default router;
