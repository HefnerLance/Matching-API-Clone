const { Request, Response } = require('express');
const { validationResult } = require('express-validator');
const matchingService = require('../services/matching.service');
const bubbleService = require('../services/bubble.service');
const auditService = require('../services/audit.service');

// Handles the /match-business endpoint logic
const handleMatchBusiness = async (req: any, res: any) => {
  const paymentData = req.body;
  try {
    const potentialMatches = await matchingService.findAndScoreMatches(paymentData);
    res.status(200).json({ potentialMatches });
  } catch (error) {
    console.error('Error in /match-business route:', error);
    res.status(500).json({ error: 'An internal server error occurred.' });
  }
};

// Handles the /match-by-id endpoint logic
const handleMatchById = async (req: any, res: any) => {
  const { paymentId } = req.body;
  try {
    const paymentData = await bubbleService.fetchPaymentById(paymentId);
    if (!paymentData) {
      return res.status(404).json({ error: 'Payment not found in Bubble.' });
    }
    const potentialMatches = await matchingService.findAndScoreMatches(paymentData);
    res.status(200).json({ potentialMatches });
  } catch (error) {
    console.error('Error in /match-by-id route:', error);
    res.status(500).json({ error: 'An internal server error occurred.' });
  }
};

// Handles the /reconcile-payment endpoint logic
const handleReconcilePayment = async (req: any, res: any) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const result = await bubbleService.reconcilePayment(req.body);
    res.status(200).json(result);
  } catch (error: any) {
    console.error('Error in /reconcile-payment route:', error);
    res.status(500).json({ error: error.message || 'An internal server error occurred during reconciliation.' });
  }
};

// Handles the /flag-for-audit endpoint logic
const handleFlagForAudit = async (req: any, res: any) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const result = await auditService.flagBusinessForAudit(req.body);
    res.status(result.status).json(result.data);
  } catch (error: any) {
    console.error('Error in /flag-for-audit route:', error);
    res.status(500).json({ error: error.message || 'An internal server error occurred during audit flagging.' });
  }
};

module.exports = {
  handleMatchBusiness,
  handleMatchById,
  handleReconcilePayment,
  handleFlagForAudit
};
