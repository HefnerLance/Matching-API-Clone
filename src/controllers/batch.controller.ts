import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
const matchingService = require('../services/matching.service');
const bubbleService = require('../services/bubble.service');

const HIGH_SCORE_THRESHOLD = 175;

// Define interfaces for our result objects to give them a clear structure
interface ReconciledResult {
  paymentId: string;
  matchScore: number;
}

interface FailedResult {
  paymentId: string;
  reason: string;
}

interface FlaggedResult {
  paymentId: string;
  reason: string;
}

export const handleBatchReconcile = async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { paymentIds } = req.body;
  // Initialize results with the correct types
  const results: {
    reconciled: ReconciledResult[];
    failed: FailedResult[];
    flagged_for_review: FlaggedResult[];
  } = {
    reconciled: [],
    failed: [],
    flagged_for_review: [],
  };

  for (const paymentId of paymentIds) {
    try {
      const paymentData = await bubbleService.fetchPaymentById(paymentId);
      if (!paymentData) {
        results.failed.push({ paymentId, reason: 'Payment not found in Bubble.' });
        continue;
      }

      const potentialMatches = await matchingService.findAndScoreMatches(paymentData);

      if (potentialMatches.length > 0 && potentialMatches[0].matchScore >= HIGH_SCORE_THRESHOLD) {
        await bubbleService.reconcilePayment({
          paymentId,
          businessId: potentialMatches[0].businessId,
          pincode: paymentData.pincode,
        });
        results.reconciled.push({ paymentId, matchScore: potentialMatches[0].matchScore });
      } else {
        // --- FIX: Flag the record in Bubble for manual review ---
        await bubbleService.patchBubbleObject('payments', paymentId, { needs_manual_review: true });
        results.flagged_for_review.push({ paymentId, reason: 'Score too low for auto-reconciliation.' });
      }
    } catch (error: any) { // Type the error to handle it safely
      results.failed.push({ paymentId, reason: error.message });
    }
  }

  res.status(200).json(results);
};

module.exports = {
  handleBatchReconcile,
};
