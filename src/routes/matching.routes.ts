// =================================================================
// ==== 7. FILE: src/routes/matching.routes.ts =====================
// =================================================================
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import fetch from 'node-fetch';
import { getDb } from '../database';
import config from '../config';
import { UnlinkedPayment, Business, PotentialMatch } from '../types';
import { ObjectId } from 'mongodb';

const router = Router();

// --- Configuration for Dynamic Field Matching ---
const fieldMapping: { [key in keyof UnlinkedPayment]?: [string, 'regex' | 'exact' | 'regex-normalized' | 'regex-digits' | 'exact-in-array', number] } = {
    'Website':          ['website', 'regex-normalized', 40],
    'Email':            ['contact.email', 'exact', 50],
    'pincode':          ['campaign_list.pin_code', 'exact-in-array', 100],
    'Public business id': ['public_id', 'exact', 80],
};

const normalizeWebsite = (url: string): string => {
  if (!url) return '';
  return url.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');
};

const findAndScoreMatches = async (paymentData: UnlinkedPayment): Promise<PotentialMatch[]> => {
    const db = getDb();
    const businessesCollection = db.collection<Business>('business');
    const queryConditions: any[] = [];

    for (const key of Object.keys(paymentData) as Array<keyof UnlinkedPayment>) {
      const mapping = fieldMapping[key];
      if (paymentData[key] && mapping) {
        const [dbField, queryType] = mapping;
        const value = String(paymentData[key]!);
        let condition: any = {};

        switch (queryType) {
          case 'exact': condition[dbField] = value; break;
          case 'regex': condition[dbField] = { $regex: value, $options: 'i' }; break;
          case 'regex-normalized': condition[dbField] = { $regex: normalizeWebsite(value), $options: 'i' }; break;
          case 'regex-digits': condition[dbField] = { $regex: value.replace(/\D/g, '') }; break;
          case 'exact-in-array': condition[dbField] = value; break;
        }
        queryConditions.push(condition);
      }
    }

    if (queryConditions.length === 0) return [];

    const finalQuery = { $or: queryConditions };

    console.log('--- MongoDB Query: ---');
    console.log(JSON.stringify(finalQuery, null, 2));
    console.log('----------------------');

    const matches = await businessesCollection.find(finalQuery).limit(10).toArray();

    console.log(`Found ${matches.length} potential matches from DB.`);

    const enrichedMatchesPromises = matches.map(async (business) => {
        // 1. Get linked payments count
        const paymentsCollection = db.collection('payments');
        const linkedPaymentsCount = await paymentsCollection.countDocuments({ business_id: business.business_id });

        // 2. Get the most recent mail date from the campaign list
        let lastMailDate: Date | null = null;
        if (business.campaign_list?.length > 0) {
            const mailDates = business.campaign_list
                .map(c => c.mailed_on ? new Date(c.mailed_on) : null)
                .filter((d): d is Date => d instanceof Date && !isNaN(d.getTime()));

            if (mailDates.length > 0) {
                lastMailDate = new Date(Math.max(...mailDates.map(d => d.getTime())));
            }
        }

        // 3. Score the match
        let score = 0;
        let reasons: string[] = [];
        for (const key of Object.keys(paymentData) as Array<keyof UnlinkedPayment>) {
            const mapping = fieldMapping[key];
            if (paymentData[key] && mapping) {
                const [dbField, , fieldScore] = mapping;
                const paymentValue = String(paymentData[key]!);
                let isMatch = false;

                if (dbField === 'campaign_list.pin_code') {
                    if (business.campaign_list?.some(c => c.pin_code === paymentValue)) isMatch = true;
                } else if (dbField.includes('.')) {
                    const [parent, child] = dbField.split('.') as (keyof Business)[];
                    const businessParent = business[parent] as any;
                    if (businessParent && businessParent[child] === paymentValue) isMatch = true;
                } else {
                    const businessValue = business[dbField as keyof Business];
                    if (businessValue && String(businessValue).toLowerCase() === paymentValue.toLowerCase()) isMatch = true;
                }

                if (isMatch) {
                    score += fieldScore;
                    reasons.push(key);
                }
            }
        }

        return {
          businessId: business._id.toHexString(),
          name: business.name || null,
          website: business.website || null,
          address: business.address?.full_address || null,
          email: business.contact?.email || null,
          public_id: business.public_id || null, // Added public_id
          matchScore: score,
          matchReason: `Matched on: ${reasons.join(', ')}`,
          linkedPaymentsCount: linkedPaymentsCount,
          lastMailDate: lastMailDate ? lastMailDate.toISOString() : null,
        };
    });

    const scoredMatches = await Promise.all(enrichedMatchesPromises);

    console.log('--- Match Scores (before filtering): ---');
    scoredMatches.forEach(m => console.log(`  - ${m.name}: ${m.matchScore}`));
    console.log('----------------------------------------');

    const potentialMatches = scoredMatches.filter(match => match.matchScore > 0);

    potentialMatches.sort((a, b) => b.matchScore - a.matchScore);
    return potentialMatches;
};

/**
 * POST /api/v1/reconcile-payment
 * Confirms a match, saves a new reconciled payment document, and updates Bubble.
 */
router.post('/reconcile-payment',
  [
    body('paymentId').isString().notEmpty(),
    body('businessId').isString().notEmpty(),
  ],
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { paymentId, businessId } = req.body;
    const { apiKey, appUrl } = config.bubble;

    if (!apiKey || !appUrl) {
      return res.status(500).json({ error: 'Bubble API configuration is missing on the server.' });
    }

    const bubbleGetApiUrl = `${appUrl}/api/1.1/obj/payments/${paymentId}`;
    try {
      const db = getDb();

      const bubbleResponse = await fetch(bubbleGetApiUrl, {
        headers: { 'Authorization': `Bearer ${apiKey}` }
      });
      if (!bubbleResponse.ok) throw new Error('Failed to fetch payment from Bubble.');
      const bubbleData = await bubbleResponse.json();
      const paymentData = bubbleData.response as UnlinkedPayment;

      const businessCollection = db.collection<Business>('business');
      const businessDoc = await businessCollection.findOne({ _id: new ObjectId(businessId) });
      if (!businessDoc) throw new Error('Business to reconcile not found in database.');

      const paymentsCollection = db.collection('payments');
      const newPaymentDoc = {
          payment_id: paymentData._id,
          business_id: businessDoc.business_id || null,
          campaign_id: paymentData['campaign-unique-id'] || null,
          brand_id: paymentData.brand || null,
          brand: businessDoc.address?.state_name || null,
          mailer_code: paymentData.pincode || null,
          payment_amount: paymentData.payment_amount || 0,
          payment_method: paymentData.payment_type || null,
          payment_date: paymentData['Date Received'] ? new Date(paymentData['Date Received']) : null,
          transaction_id: paymentData.ChargeID || null,
          status: 'completed',
          billing_details: {
              email: paymentData.Email || null,
              first_name: null,
              last_name: null,
              company_name: businessDoc.name || null,
              billing_address: {
                  street: paymentData['billing address'] || null,
                  city: paymentData['billing city'] || null,
                  state: paymentData['billing state'] || null,
                  zipCode: paymentData['billing zip'] || null,
                  country: "US",
              }
          },
          created_at: paymentData['Created Date'] ? new Date(paymentData['Created Date']) : null,
          updated_at: new Date(),
          public_id: paymentData['Public business id'] || null,
      };

      await paymentsCollection.insertOne(newPaymentDoc);
      console.log(`Successfully saved reconciled payment for business ${businessId}`);

      const bubblePatchApiUrl = `${appUrl}/api/1.1/obj/payments/${paymentId}`;
      const patchResponse = await fetch(bubblePatchApiUrl, {
          method: 'PATCH',
          headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
          },
          body: JSON.stringify({ reconciled: true }),
      });

      if (!patchResponse.ok) {
          console.error('Failed to PATCH Bubble payment:', await patchResponse.text());
      } else {
          console.log(`Successfully marked payment ${paymentId} as reconciled in Bubble.`);
      }

      res.status(200).json({ message: 'Payment successfully reconciled.' });

    } catch (error) {
        console.error('Error in /reconcile-payment route:', error);
        res.status(500).json({ error: 'An internal server error occurred during reconciliation.' });
    }
});


/**
 * POST /api/v1/match-by-id
 * Finds matches by fetching the payment object directly from Bubble's Data API.
 */
router.post('/match-by-id',
  [ body('paymentId').isString().notEmpty() ],
  async (req: Request, res: Response) => {
    const { paymentId } = req.body;
    const { apiKey, appUrl } = config.bubble;
    if (!apiKey || !appUrl) {
        return res.status(500).json({ error: 'Bubble API configuration is missing on the server.' });
    }
    const bubbleApiUrl = `${appUrl}/api/1.1/obj/payments/${paymentId}`;
    try {
        const bubbleResponse = await fetch(bubbleApiUrl, {
            headers: { 'Authorization': `Bearer ${apiKey}` }
        });
        if (!bubbleResponse.ok) throw new Error(await bubbleResponse.text());
        const data = await bubbleResponse.json();
        const paymentData = data.response as UnlinkedPayment;
        const potentialMatches = await findAndScoreMatches(paymentData);
        res.status(200).json({ potentialMatches });
    } catch (error) {
        console.error('Error in /match-by-id route:', error);
        res.status(500).json({ error: 'An internal server error occurred.' });
    }
});


/**
 * POST /api/v1/match-business
 * Finds potential business matches for a given set of fields.
 */
router.post(
  '/match-business',
  async (req: Request, res: Response) => {
    const paymentData: UnlinkedPayment = req.body;
    try {
      const potentialMatches = await findAndScoreMatches(paymentData);
      res.status(200).json({ potentialMatches });
    } catch (error)
    {
      console.error('Error in /match-business route:', error);
      res.status(500).json({ error: 'An internal server error occurred.' });
    }
  }
);

export default router;
