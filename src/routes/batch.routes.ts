const { Router } = require('express');
const { body } = require('express-validator');
const { handleBatchReconcile } = require('../controllers/batch.controller');

const router = Router();

/**
 * POST /api/v1/batch/reconcile
 * Processes a list of payment IDs and auto-reconciles the ones with high scores.
 */
router.post(
  '/reconcile',
  [body('paymentIds').isArray({ min: 1 }).withMessage('paymentIds must be an array with at least one item.')],
  handleBatchReconcile
);

module.exports = router;
