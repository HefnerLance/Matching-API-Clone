import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
import { UnlinkedPayment } from '../types/index.ts'; // Note the .js extension
import * as matchingService from '../services/matching.service.ts'; // Note the .js extension
import * as bubbleService from '../services/bubble.service.ts'; // Note the .js extension
import * as auditService from '../services/audit.service.ts'; // Note the .js extension

// Handles the /match-business endpoint logic
export const handleMatchBusiness = async (req: Request, res: Response) => {
  const paymentData: UnlinkedPayment = req.body;
  try {
    const potentialMatches = await matchingService.findAndScoreMatches(paymentData);
    res.status(200).json({ potentialMatches });
  } catch (error) {
    console.error('Error in /match-business route:', error);
    res.status(500).json({ error: 'An internal server error occurred.' });
  }
};

// Handles the /match-by-id endpoint logic
export const handleMatchById = async (req: Request, res: Response) => {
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
export const handleReconcilePayment = async (req: Request, res: Response) => {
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
export const handleFlagForAudit = async (req: Request, res: Response) => {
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
