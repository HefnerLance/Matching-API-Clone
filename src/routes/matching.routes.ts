// =================================================================
// ==== 7. FILE: src/routes/matching.routes.ts =====================
// =================================================================
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import fetch from 'node-fetch';
import { getDb } from '../database';
import config from '../config';
import { UnlinkedPayment, Business, PotentialMatch, ScoreBreakdownItem, AuditDocument } from '../types';
import { ObjectId } from 'mongodb';

const router = Router();

// --- Configuration for Dynamic Field Matching ---
const fieldMapping: { [key in keyof UnlinkedPayment]?: [string, 'regex' | 'exact' | 'regex-normalized' | 'regex-digits' | 'exact-in-array', number] } = {
    'Website': ['website', 'regex-normalized', 40],
    'Email': ['contact.email', 'exact', 50],
    'pincode': ['campaign_list.pin_code', 'exact-in-array', 100],
    'Public business id': ['public_id', 'exact', 80],
};

const normalizeWebsite = (url: string): string => {
    if (!url) return '';
    return url.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');
};

const normalizeRootDomain = (url: string): string => {
    if (!url) return '';
    const normalized = normalizeWebsite(url);
    return normalized.replace(/\.(com|net|org|io|us|co|info|biz)$/, '');
};


const findAndScoreMatches = async (paymentData: UnlinkedPayment): Promise<PotentialMatch[]> => {
    if (paymentData.pincode && !paymentData['Public business id']) {
        const parts = paymentData.pincode.split('-');
        if (parts.length === 2) {
            paymentData['Public business id'] = parts[1];
            console.log(`Derived Public business id '${parts[1]}' from pincode.`);
        }
    }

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
                case 'exact':
                case 'exact-in-array':
                    condition[dbField] = { $regex: `^${value}$`, $options: 'i' };
                    break;
                case 'regex':
                    condition[dbField] = { $regex: value, $options: 'i' };
                    break;
                case 'regex-normalized':
                    condition[dbField] = { $regex: normalizeRootDomain(value), $options: 'i' };
                    break;
                case 'regex-digits':
                    condition[dbField] = { $regex: value.replace(/\D/g, '') };
                    break;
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

    console.log(`Found ${matches.length} potential business matches from DB.`);

    let campaignLevelMatches: PotentialMatch[] = [];

    const paymentDate = paymentData['Date Received'] ? new Date(paymentData['Date Received']) : new Date();

    for (const business of matches) {
        const linkedPaymentsCount = await db.collection('payments').countDocuments({ business_id: business.business_id });

        if (business.campaign_list && business.campaign_list.length > 0) {
            const allCampaignMailDates = business.campaign_list
                .map(c => c.mailed_on ? new Date(c.mailed_on).getTime() : null)
                .filter((d): d is number => d !== null);

            const isEarlyPayment = allCampaignMailDates.length > 0 && paymentDate.getTime() < Math.min(...allCampaignMailDates);

            for (const campaign of business.campaign_list) {

                let scoreBreakdown: ScoreBreakdownItem[] = [];

                for (const key of Object.keys(fieldMapping) as Array<keyof UnlinkedPayment>) {
                    const mapping = fieldMapping[key];
                    if (mapping) {
                        const [dbField, queryType, fieldScore] = mapping;
                        const paymentValue = paymentData[key];
                        let isMatch = false;
                        let matchWeight = fieldScore;
                        let matchField: string = key;

                        if (paymentValue) {
                            const pvLower = String(paymentValue).toLowerCase();
                            if (key === 'Website' && business.website) {
                                const normalizedPaymentWebsite = normalizeWebsite(pvLower);
                                const normalizedBusinessWebsite = normalizeWebsite(business.website);
                                if (normalizedPaymentWebsite === normalizedBusinessWebsite) {
                                    isMatch = true;
                                    matchField = 'Website (Full)';
                                } else if (normalizeRootDomain(pvLower) === normalizeRootDomain(business.website)) {
                                    isMatch = true;
                                    matchField = 'Website (Partial)';
                                    matchWeight = 20;
                                }
                            } else if (dbField === 'campaign_list.pin_code' && campaign.pin_code.toLowerCase() === pvLower) {
                                isMatch = true;
                            } else if (dbField.includes('.')) {
                                const [parent, child] = dbField.split('.') as (keyof Business)[];
                                const businessParent = business[parent] as any;
                                if (businessParent && businessParent[child] && String(businessParent[child]).toLowerCase() === pvLower) isMatch = true;
                            } else {
                                const businessValue = business[dbField as keyof Business];
                                if (businessValue && String(businessValue).toLowerCase() === pvLower) isMatch = true;
                            }
                        }

                        scoreBreakdown.push({ field: matchField, value: paymentValue, weight: matchWeight, matched: isMatch });
                    }
                }

                if (campaign.mailed_on) {
                    const mailDate = new Date(campaign.mailed_on);
                    const diffDays = (paymentDate.getTime() - mailDate.getTime()) / (1000 * 3600 * 24);
                    if (diffDays >= 0 && diffDays <= 60) scoreBreakdown.push({ field: 'Recent Mailing', value: true, weight: 50, matched: true });
                    else if (diffDays < 0) scoreBreakdown.push({ field: 'Mailed After Payment', value: true, weight: -100, matched: true });
                } else if (isEarlyPayment) {
                    scoreBreakdown.push({ field: 'Assumed Legacy', value: true, weight: 25, matched: true });
                }

                const finalScore = scoreBreakdown.reduce((acc, item) => item.matched ? acc + item.weight : acc, 0);

                campaignLevelMatches.push({
                    businessId: business._id.toHexString(),
                    name: business.name || null,
                    website: business.website || null,
                    address: business.address?.full_address || null,
                    email: business.contact?.email || null,
                    public_id: business.public_id || null,
                    matchScore: finalScore,
                    matchReason: `Matched on: ${scoreBreakdown.filter(r => r.matched).map(r => `${r.field} (${r.weight})`).join(', ')}`,
                    linkedPaymentsCount: linkedPaymentsCount,
                    campaignPinCode: campaign.pin_code,
                    campaignMailDate: campaign.mailed_on ? new Date(campaign.mailed_on).toISOString() : null,
                    scoreBreakdown: scoreBreakdown,
                });
            }
        } else {
            // Handle businesses with no campaign_list.
            let scoreBreakdown: ScoreBreakdownItem[] = [];
            for (const key of Object.keys(fieldMapping) as Array<keyof UnlinkedPayment>) {
                 const mapping = fieldMapping[key];
                 if (paymentData[key] && mapping) {
                     const [dbField, , fieldScore] = mapping;
                     const paymentValue = String(paymentData[key]!);

                     if (dbField !== 'campaign_list.pin_code') {
                         let isMatch = false;
                         const pvLower = paymentValue.toLowerCase();
                         if (dbField.includes('.')) {
                             const [parent, child] = dbField.split('.') as (keyof Business)[];
                             const businessParent = business[parent] as any;
                             if (businessParent && businessParent[child] && String(businessParent[child]).toLowerCase() === pvLower) isMatch = true;
                         } else {
                             const businessValue = business[dbField as keyof Business];
                             if (businessValue && String(businessValue).toLowerCase() === pvLower) isMatch = true;
                         }

                         scoreBreakdown.push({ field: key, value: paymentValue, weight: fieldScore, matched: isMatch });
                     }
                 }
            }

            // NEW: Add a penalty for having no campaign history
            scoreBreakdown.push({ field: 'No Campaign History', value: true, weight: -80, matched: true });

            const finalScore = scoreBreakdown.reduce((acc, item) => item.matched ? acc + item.weight : acc, 0);

            if (finalScore > 0) {
                 campaignLevelMatches.push({
                    businessId: business._id.toHexString(),
                    name: business.name || null,
                    website: business.website || null,
                    address: business.address?.full_address || null,
                    email: business.contact?.email || null,
                    public_id: business.public_id || null,
                    matchScore: finalScore,
                    matchReason: `Direct Match on: ${scoreBreakdown.filter(r => r.matched).map(r => `${r.field} (${r.weight})`).join(', ')}`,
                    linkedPaymentsCount: linkedPaymentsCount,
                    campaignPinCode: "N/A - Direct Match",
                    campaignMailDate: null,
                    scoreBreakdown: scoreBreakdown,
                });
            }
        }
    }

    console.log('--- Match Scores (before filtering): ---');
    campaignLevelMatches.forEach(m => console.log(`  - ${m.name} (Campaign: ${m.campaignPinCode}): ${m.matchScore}`));
    console.log('----------------------------------------');

    // Do not filter out negative scores, just sort them to the bottom
    campaignLevelMatches.sort((a, b) => b.matchScore - a.matchScore);
    return campaignLevelMatches;
};

/**
 * POST /api/v1/reconcile-payment
 * Confirms a match, saves a new reconciled payment document, and updates Bubble.
 */
router.post('/reconcile-payment',
    [
        body('paymentId').isString().notEmpty(),
        body('businessId').isString().notEmpty(),
        body('pincode').isString().notEmpty(),
    ],
    async (req: Request, res: Response) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { paymentId, businessId, pincode } = req.body;

        if (!ObjectId.isValid(businessId)) {
            return res.status(400).json({ error: `Invalid businessId format: ${businessId}` });
        }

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

            const campaign = businessDoc.campaign_list?.find(c => c.pin_code === pincode);
            const campaignId = campaign ? campaign.pin_code.split('-')[0] : paymentData['campaign-unique-id'];

            const paymentsCollection = db.collection('payments');
            const newPaymentDoc = {
                payment_id: paymentData._id,
                business_id: businessDoc.business_id || null,
                campaign_id: campaignId || null,
                brand_id: paymentData.brand || null,
                brand: businessDoc.address?.state_name || null,
                mailer_code: pincode,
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

            const businessUpdateOps: any = { $set: { active: true, paid_listing: true } };
            if (paymentData.Email && !businessDoc.contact?.email) {
                businessUpdateOps.$set['contact.email'] = paymentData.Email;
                console.log(`Updating business ${businessId} with email from payment: ${paymentData.Email}`);
            }
            await businessCollection.updateOne({ _id: new ObjectId(businessId) }, businessUpdateOps);
            console.log(`Successfully updated flags for business ${businessId}`);

            const auditCollection = db.collection('audit_staging');
            const auditUpdateResult = await auditCollection.updateOne(
                { _id: new ObjectId(businessId) },
                { $set: { paid_listing: true, status: 'completed' } }
            );

            if (auditUpdateResult.modifiedCount > 0) {
                console.log(`Successfully updated audit document for business ${businessId}`);
            }

            const bubbleUpdatePayload: any = { reconciled: true };
            const updatedFields: string[] = [];

            const addUpdate = (field: keyof UnlinkedPayment, dbValue: any) => {
                if (dbValue && paymentData[field] !== dbValue) {
                    bubbleUpdatePayload[field] = dbValue;
                    updatedFields.push(String(field));
                }
            };

            if (!paymentData.Email && businessDoc.contact?.email) {
                addUpdate('Email', businessDoc.contact.email);
            }
            addUpdate('pincode', pincode);
            addUpdate('Public business id', businessDoc.public_id);
            addUpdate('Website', businessDoc.website);
            if (!paymentData['billing address'] && businessDoc.address.full_address) {
                 addUpdate('billing address', businessDoc.address.full_address);
            }

            console.log("Payload being sent to Bubble:", JSON.stringify(bubbleUpdatePayload, null, 2));

            const bubblePatchApiUrl = `${appUrl}/api/1.1/obj/payments/${paymentId}`;
            const patchResponse = await fetch(bubblePatchApiUrl, {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(bubbleUpdatePayload),
            });

            if (!patchResponse.ok) {
                console.error('Failed to PATCH Bubble payment:', await patchResponse.text());
            } else {
                console.log(`Successfully marked payment ${paymentId} as reconciled in Bubble and updated fields.`);
            }

            res.status(200).json({
                message: 'Payment successfully reconciled.',
                updatedFields: updatedFields
            });

        } catch (error) {
            console.error('Error in /reconcile-payment route:', error);
            res.status(500).json({ error: 'An internal server error occurred during reconciliation.' });
        }
    });

/**
 * POST /api/v1/flag-for-audit
 * Creates or updates a document in the audit_staging collection.
 */
router.post('/flag-for-audit',
    [
        body('businessId').isString().notEmpty(),
        body('flag').isString().notEmpty(),
        body('actorId').isString().notEmpty(),
    ],
    async (req: Request, res: Response) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { businessId, flag, actorId } = req.body;

        if (!ObjectId.isValid(businessId)) {
            return res.status(400).json({ error: `Invalid businessId format: ${businessId}` });
        }

        try {
            const db = getDb();
            const businessCollection = db.collection<Business>('business');
            const auditCollection = db.collection<AuditDocument>('audit_staging');

            const existingAuditDoc = await auditCollection.findOne({ _id: new ObjectId(businessId) });

            if (existingAuditDoc) {
                // If it exists, update it
                const now = new Date();
                await auditCollection.updateOne(
                    { _id: new ObjectId(businessId) },
                    {
                        $addToSet: { flags: flag },
                        $push: { actor_history: { actor_id: actorId, at: now } },
                        $set: {
                            last_audited_at: now,
                            status: "pending_review",
                            paid_listing: true
                        }
                    }
                );
                console.log(`Updated existing audit record for business ${businessId}`);
                const updatedDoc = await auditCollection.findOne({ _id: new ObjectId(businessId) });
                res.status(200).json({
                    message: "Business was already flagged. Audit record has been updated.",
                    auditId: existingAuditDoc._id,
                    flags: updatedDoc?.flags
                });

            } else {
                // If it doesn't exist, create a new one
                const businessDoc = await businessCollection.findOne({ _id: new ObjectId(businessId) });
                if (!businessDoc) {
                    return res.status(404).json({ error: 'Business not found.' });
                }

                const now = new Date();
                const newAuditDoc: AuditDocument = {
                    ...businessDoc,
                    flagged_at: now,
                    flags: [flag],
                    source: "flag-engine",
                    last_audited_at: now,
                    actor_history: [{ actor_id: actorId, at: now }],
                    actor_id: actorId,
                    status: "pending_review",
                    paid_listing: true,
                };

                await auditCollection.insertOne(newAuditDoc as any);
                console.log(`Business ${businessId} flagged for audit with reason: ${flag}`);
                res.status(201).json({ message: 'Business successfully flagged for audit.', auditId: newAuditDoc._id });
            }

        } catch (error) {
            console.error('Error in /flag-for-audit route:', error);
            res.status(500).json({ error: 'An internal server error occurred during audit flagging.' });
        }
    });


/**
 * POST /api/v1/match-by-id
 * Finds matches by fetching the payment object directly from Bubble's Data API.
 */
router.post('/match-by-id',
    [body('paymentId').isString().notEmpty()],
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
