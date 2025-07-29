import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
import { findAndScoreMatches } from '../services/matching.service';
import { fetchFromBubble, reconcileBubblePayment, patchToBubble } from '../services/bubble.service';
import { fetchFromDomainNetworks, reconcileDomainNetworksPayment } from '../services/domainNetworks.service';

const HIGH_SCORE_THRESHOLD = 175;
const BATCH_SIZE = 10;

// --- Helper Interfaces ---
interface PaymentToProcess {
  paymentId: string;
  source: 'bubble' | 'domainNetworks';
}

/**
 * Processes a single payment, dynamically calling the correct service based on its source.
 * @param payment The payment object containing the ID and source.
 * @returns A structured result object indicating the outcome.
 */
const processPayment = async (payment: PaymentToProcess): Promise<{ status: string, paymentId: string, [key: string]: any }> => {
  const { paymentId, source } = payment;
  try {
    let rawPaymentData;
    let reconcileFn;
    let patchFn;

    // Choose the correct service functions based on the source
    if (source === 'bubble') {
      rawPaymentData = await fetchFromBubble(paymentId);
      reconcileFn = reconcileBubblePayment;
      patchFn = patchToBubble;
    } else {
      rawPaymentData = await fetchFromDomainNetworks(paymentId);
      reconcileFn = reconcileDomainNetworksPayment;
      patchFn = (type: string, id: string, payload: object) => Promise.resolve(); // DN doesn't need flagging yet
    }

    if (!rawPaymentData) {
      return { status: 'failed', paymentId, reason: `Payment not found in ${source}.` };
    }

    // FIX: Add the missing data normalization steps
    const unwrappedData = rawPaymentData.response ? rawPaymentData.response : rawPaymentData;
    const normalizedPaymentData: { [key: string]: any } = {};
    for (const key in unwrappedData) {
      if (Object.prototype.hasOwnProperty.call(unwrappedData, key)) {
        normalizedPaymentData[key.toLowerCase().replace(/ /g, '_')] = unwrappedData[key];
      }
    }

    if (normalizedPaymentData.pincode) {
      normalizedPaymentData.old_pin_code = normalizedPaymentData.pincode;
    }
    // End of FIX

    const potentialMatches = await findAndScoreMatches(normalizedPaymentData, source);

    if (potentialMatches.length > 0 && potentialMatches[0].matchScore >= HIGH_SCORE_THRESHOLD) {
      await reconcileFn({
        paymentId,
        businessId: potentialMatches[0].businessId,
        pincode: potentialMatches[0].campaignPinCode, // Use the matched pin code for reconciliation
      });
      return { status: 'reconciled', paymentId, matchScore: potentialMatches[0].matchScore };
    } else {
      await patchFn('payments', paymentId, { needs_manual_review: true });
      return { status: 'flagged', paymentId, reason: 'Score too low for auto-reconciliation.' };
    }
  } catch (error: any) {
    console.error(`Failed to process payment ${paymentId} from ${source}:`, error);
    return { status: 'failed', paymentId, reason: error.message };
  }
};

/**
 * Handles the /batch/reconcile endpoint.
 */
export const handleBatchReconcile = async (req: Request, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }

  const paymentsToProcess: PaymentToProcess[] = req.body;
  const allResults: { status: string, paymentId: string, [key: string]: any }[] = [];

  for (let i = 0; i < paymentsToProcess.length; i += BATCH_SIZE) {
    const batch = paymentsToProcess.slice(i, i + BATCH_SIZE);
    console.log(`Processing batch of ${batch.length} payments...`);

    const batchPromises = batch.map(processPayment);
    const settledBatchResults = await Promise.all(batchPromises);
    allResults.push(...settledBatchResults);
  }

  const finalResults = {
    reconciled: allResults.filter(r => r.status === 'reconciled'),
    failed: allResults.filter(r => r.status === 'failed'),
    flagged_for_review: allResults.filter(r => r.status === 'flagged'),
  };

  res.status(200).json(finalResults);
};
