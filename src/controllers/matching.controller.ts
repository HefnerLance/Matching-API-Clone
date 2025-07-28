import { Request, Response } from 'express';
import { validationResult } from 'express-validator';
import { getDb } from '../database';
import { findAndScoreMatches } from '../services/matching.service';
import { flagBusinessForAudit } from '../services/audit.service';
import { fetchFromBubble, reconcileBubblePayment } from '../services/bubble.service';
import { fetchFromDomainNetworks, reconcileDomainNetworksPayment } from '../services/domainNetworks.service';

/**
 * Handles the /match-business endpoint logic.
 */
export const handleMatchBusiness = async (req: Request, res: Response): Promise<void> => {
  try {
    const potentialMatches = await findAndScoreMatches(req.body, 'direct');
    res.status(200).json({ potentialMatches });
  } catch (error) {
    console.error('Error in /match-business route:', error);
    res.status(500).json({ error: 'An internal server error occurred.' });
  }
};

/**
 * Handles the /match endpoint logic by fetching from a dynamic source.
 */
export const handleMatchFromSource = async (req: Request, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }

  const { paymentId, source } = req.body;
  let rawPaymentData;

  try {
    if (source === 'bubble') {
      rawPaymentData = await fetchFromBubble(paymentId);
    } else if (source === 'domainNetworks') {
      rawPaymentData = await fetchFromDomainNetworks(paymentId);
    }

    if (!rawPaymentData) {
      res.status(404).json({ error: `Payment not found in source: ${source}.` });
      return;
    }

    const unwrappedData = rawPaymentData.response ? rawPaymentData.response : rawPaymentData;
    const normalizedPaymentData: { [key: string]: any } = {};
    for (const key in unwrappedData) {
      if (Object.prototype.hasOwnProperty.call(unwrappedData, key)) {
        normalizedPaymentData[key.toLowerCase()] = unwrappedData[key];
      }
    }

    if (normalizedPaymentData.pincode) {
      normalizedPaymentData.old_pin_code = normalizedPaymentData.pincode;
    }

    const potentialMatches = await findAndScoreMatches(normalizedPaymentData, source);
    res.status(200).json({ potentialMatches });

  } catch (error: any) {
    console.error(`Error in /match route for source ${source}:`, error);
    res.status(500).json({ error: error.message || 'An internal server error occurred.' });
  }
};

/**
 * Handles reconciliation for a payment from Bubble.
 */
export const handleReconcileBubble = async (req: Request, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }
  try {
    const result = await reconcileBubblePayment(req.body);
    res.status(200).json(result);
  } catch (error: any) {
    console.error('Bubble reconciliation failed:', error);
    res.status(500).json({ message: error.message });
  }
};

/**
 * Handles reconciliation for a payment from DomainNetworks.
 */
export const handleReconcileDomainNetworks = async (req: Request, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }
  try {
    const result = await reconcileDomainNetworksPayment(req.body);
    res.status(200).json(result);
  } catch (error: any) {
    console.error('DomainNetworks reconciliation failed:', error);
    res.status(500).json({ message: error.message });
  }
};

/**
 * Handles flagging a business for manual audit.
 */
export const handleFlagForAudit = async (req: Request, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }
  try {
    const result = await flagBusinessForAudit(req.body);
    res.status(200).json(result);
  } catch (error: any) {
    console.error('Error in /flag-for-audit route:', error);
    res.status(500).json({ error: error.message });
  }
};
