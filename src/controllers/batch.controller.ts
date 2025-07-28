import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
const matchingService = require('../services/matching.service');
const bubbleService = require('../services/bubble.service');

const HIGH_SCORE_THRESHOLD = 175;
const BATCH_SIZE = 10; // Set a safe batch size to avoid rate limits

// Define interfaces for our result objects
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

// This function processes a single payment and returns a structured result
const processPayment = async (paymentId: string) => {
    try {
        const paymentData = await bubbleService.fetchPaymentById(paymentId);
        if (!paymentData) {
            return { status: 'failed', paymentId, reason: 'Payment not found in Bubble.' };
        }

        const potentialMatches = await matchingService.findAndScoreMatches(paymentData);

        if (potentialMatches.length > 0 && potentialMatches[0].matchScore >= HIGH_SCORE_THRESHOLD) {
            await bubbleService.reconcilePayment({
                paymentId,
                businessId: potentialMatches[0].businessId,
                pincode: paymentData.pincode,
            });
            return { status: 'reconciled', paymentId, matchScore: potentialMatches[0].matchScore };
        } else {
            await bubbleService.patchBubbleObject('payments', paymentId, { needs_manual_review: true });
            return { status: 'flagged', paymentId, reason: 'Score too low for auto-reconciliation.' };
        }
    } catch (error: any) {
        return { status: 'failed', paymentId, reason: error.message };
    }
};

export const handleBatchReconcile = async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
    }

    const { paymentIds } = req.body;
    const allResults = [];

    // Process the paymentIds in smaller, controlled batches
    for (let i = 0; i < paymentIds.length; i += BATCH_SIZE) {
        const batch = paymentIds.slice(i, i + BATCH_SIZE);
        console.log(`Processing batch of ${batch.length} payments...`);

        const batchPromises = batch.map(processPayment);
        const settledBatchResults = await Promise.all(batchPromises);
        allResults.push(...settledBatchResults);
    }

    // Categorize the final results
    const finalResults = {
        reconciled: allResults.filter(r => r.status === 'reconciled'),
        failed: allResults.filter(r => r.status === 'failed'),
        flagged_for_review: allResults.filter(r => r.status === 'flagged'),
    };

    res.status(200).json(finalResults);
};

module.exports = {
  handleBatchReconcile,
};
