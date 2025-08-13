import { getDb } from '../database';
import { getMatchConfig, normalizeRootDomain, normalizeWebsite } from './config.service';
import { Business, PotentialMatch, ScoreBreakdownItem } from '../types';

function getPaymentValue(paymentData: Record<string, any>, field: { paymentField: string }) {
  // normalized_key: "Public business id" -> "public_business_id"
  const normalizedKey = field.paymentField.toLowerCase().replace(/ /g, '_');
  if (normalizedKey in paymentData && paymentData[normalizedKey] != null) return paymentData[normalizedKey];
  if (field.paymentField in paymentData && paymentData[field.paymentField] != null) return paymentData[field.paymentField];
  return undefined;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const findAndScoreMatches = async (paymentData: any, source: string): Promise<PotentialMatch[]> => {
  // --- 1) Precompute ---
  if (paymentData.pincode && !paymentData['public business id']) {
    const parts = String(paymentData.pincode).split('-');
    if (parts.length === 2) {
      paymentData['public business id'] = parts[1];
      console.log(`Service derived Public business id '${parts[1]}' from pincode.`);
    }
  }

  const db = getDb();
  const businessesCollection = db.collection<Business>('business');
  const config = getMatchConfig();

  // --- 2) Build query conditions (strong vs weak) ---
  const pinConds: any[] = [];      // campaign_list.pin_code
  const oldPinConds: any[] = [];   // old_pin_code
  const publicIdConds: any[] = []; // public_id
  const weakConds: any[] = [];     // email, website, etc.

  for (const field of config.fields) {
    const paymentValue = getPaymentValue(paymentData, field);
    if (paymentValue == null || paymentValue === '') continue;

    // Source-specific: skip old_pin_code for Bubble
    if (source === 'bubble' && field.dbField === 'old_pin_code') continue;

    const value = String(paymentValue);
    let condition: any = {};

    // Special-case: PIN uses direct equality (fast, uses index)
    if (field.dbField === 'campaign_list.pin_code') {
      condition['campaign_list.pin_code'] = value; // exact equality
    }
    // Special-case: website_normalized forced to UPPERCASE input
    else if (field.queryType === 'regex-normalized' && field.dbField === 'website') {
      const normalizedUpper = normalizeRootDomain(value).toUpperCase();
      condition['website_normalized'] = normalizedUpper;
    }
    // Exact (or collation-backed equality)
    else if (field.useCollation || field.queryType === 'exact') {
      condition[field.dbField] = value;
    }
    // Generic regex (case-insensitive)
    else if (field.queryType === 'regex') {
      condition[field.dbField] = { $regex: value, $options: 'i' };
    }
    // Exact-in-array (keep anchored regex for non-pin cases if any arise)
    else if (field.queryType === 'exact-in-array') {
      condition[field.dbField] = { $regex: `^${escapeRegex(value)}$`, $options: 'i' };
    }

    if (!Object.keys(condition).length) continue;

    // Bucket by strength
    if (field.dbField === 'campaign_list.pin_code')       pinConds.push(condition);
    else if (field.dbField === 'old_pin_code')            oldPinConds.push(condition);
    else if (field.dbField === 'public_id')               publicIdConds.push(condition);
    else                                                  weakConds.push(condition);
  }

  if (!pinConds.length && !oldPinConds.length && !publicIdConds.length && !weakConds.length) {
    return [];
  }

  // Compose finalQuery:
  // - Require all present strong keys (AND of OR-buckets)
  // - Weak clues only narrow within that set
  let finalQuery: any;
  const strongAndParts: any[] = [];
  if (pinConds.length)      strongAndParts.push({ $or: pinConds });
  if (oldPinConds.length)   strongAndParts.push({ $or: oldPinConds });
  if (publicIdConds.length) strongAndParts.push({ $or: publicIdConds });

  if (strongAndParts.length) {
    finalQuery = strongAndParts.length === 1 ? strongAndParts[0] : { $and: strongAndParts };
    if (weakConds.length) {
      finalQuery = { $and: [ finalQuery, { $or: weakConds } ] };
    }
  } else {
    // No strong keys → fallback to OR of weak clues
    finalQuery = { $or: weakConds };
  }

  console.log('--- Service executing MongoDB Aggregation with $match: ---');
  console.log(JSON.stringify(finalQuery, null, 2));
  console.log('---------------------------------------------------------');

  // --- 3) Aggregation ---
  const aggregationPipeline = [
    { $match: finalQuery },
    { $limit: 50 },
    {
      $lookup: {
        from: 'payments',
        localField: 'business_id',
        foreignField: 'business_id',
        as: 'linkedPayments'
      }
    },
    { $addFields: { linkedPaymentsCount: { $size: '$linkedPayments' } } }
  ];

  const matches: any[] = await businessesCollection
    .aggregate(aggregationPipeline, { collation: { locale: 'en', strength: 2 } })
    .toArray();

  console.log(`Found ${matches.length} potential business matches from DB.`);

  // --- 4) Scoring (unchanged, with brand filter by source) ---
  const potentialMatches: PotentialMatch[] = [];
  const paymentDate = paymentData['date received'] ? new Date(paymentData['date received']) : new Date();

  for (const business of matches) {
    const linkedPaymentsCount = business.linkedPaymentsCount;

    if (business.campaign_list && business.campaign_list.length > 0) {
      for (const campaign of business.campaign_list) {
        // brand gating by source
        if (source === 'domainNetworks' && campaign.brand !== 'domainnetworks.com') continue;
        if (source === 'bubble' && campaign.brand === 'domainnetworks.com') continue;

        const scoreBreakdown: ScoreBreakdownItem[] = [];

        // A) Field-based scoring
        for (const rule of config.fields) {
          const pv = getPaymentValue(paymentData, rule);
          let isMatch = false;

          if (pv != null && pv !== '') {
            const pvLower = String(pv).toLowerCase();
            if (rule.paymentField === 'Website' && business.website) {
              if (normalizeWebsite(pvLower) === normalizeWebsite(business.website)) isMatch = true;
            } else if (rule.dbField === 'campaign_list.pin_code') {
              isMatch = String(campaign.pin_code).toLowerCase() === pvLower;
            } else if (rule.dbField.includes('.')) {
              const [parent, child] = rule.dbField.split('.');
              const parentObj = (business as any)[parent];
              if (parentObj?.[child] && String(parentObj[child]).toLowerCase() === pvLower) isMatch = true;
            } else {
              const bval = (business as any)[rule.dbField];
              if (bval && String(bval).toLowerCase() === pvLower) isMatch = true;
            }
          }

          scoreBreakdown.push({ field: rule.paymentField, value: pv, weight: rule.weight, matched: isMatch });
        }

        // B) Temporal scoring
        if (campaign.mailed_on) {
          const mailDate = new Date(campaign.mailed_on);
          const diffDays = (paymentDate.getTime() - mailDate.getTime()) / (1000 * 3600 * 24);
          const rules = config.temporalRules;
          if (diffDays >= rules.recentMailing.windowDays.min && diffDays <= rules.recentMailing.windowDays.max) {
            scoreBreakdown.push({ field: 'Recent Mailing', value: true, weight: rules.recentMailing.weight, matched: true });
          } else if (diffDays < 0) {
            scoreBreakdown.push({ field: 'Mailed After Payment', value: true, weight: rules.mailedAfterPayment.weight, matched: true });
          } else if (rules.oldMailing?.weight && diffDays > rules.recentMailing.windowDays.max) {
            scoreBreakdown.push({ field: 'Old Mailing', value: true, weight: rules.oldMailing.weight, matched: true });
          }
        }

        // C) Structural penalties
        for (const penalty of config.structuralPenalties || []) {
          if (penalty.check === 'isNullOrEmpty') {
            const bval = (business as any)[penalty.dbField];
            if (!bval || (Array.isArray(bval) && bval.length === 0)) {
              scoreBreakdown.push({ field: penalty.condition, value: 'missing', weight: penalty.weight, matched: true });
            }
          }
        }

        const finalScore = scoreBreakdown.reduce((acc, item) => item.matched ? acc + item.weight : acc, 0);

        potentialMatches.push({
          businessId: business._id.toHexString(),
          name: business.name || null,
          website: business.website || null,
          address: business.address?.full_address || null,
          email: business.contact?.email || null,
          public_id: business.public_id || null,
          matchScore: finalScore,
          matchReason: `Matched on: ${scoreBreakdown.filter(r => r.matched).map(r => `${r.field} (${r.weight})`).join(', ')}`,
          linkedPaymentsCount,
          campaignPinCode: campaign.pin_code,
          campaignMailDate: campaign.mailed_on ? new Date(campaign.mailed_on).toISOString() : null,
          scoreBreakdown
        });
      }
    } else {
      // Direct matches (no campaigns)
      const scoreBreakdown: ScoreBreakdownItem[] = [];

      for (const rule of config.fields) {
        if (rule.dbField === 'campaign_list.pin_code') continue;
        const pv = getPaymentValue(paymentData, rule);
        let isMatch = false;
        if (pv != null && pv !== '') {
          const pvLower = String(pv).toLowerCase();
          if (rule.paymentField === 'Website' && business.website) {
            if (normalizeWebsite(pvLower) === normalizeWebsite(business.website)) isMatch = true;
          } else if (rule.dbField.includes('.')) {
            const [parent, child] = rule.dbField.split('.');
            const parentObj = (business as any)[parent];
            if (parentObj?.[child] && String(parentObj[child]).toLowerCase() === pvLower) isMatch = true;
          } else {
            const bval = (business as any)[rule.dbField];
            if (bval && String(bval).toLowerCase() === pvLower) isMatch = true;
          }
        }
        scoreBreakdown.push({ field: rule.paymentField, value: pv, weight: rule.weight, matched: isMatch });
      }

      for (const penalty of config.structuralPenalties || []) {
        if (penalty.check === 'isNullOrEmpty') {
          const bval = (business as any)[penalty.dbField];
          if (!bval || (Array.isArray(bval) && bval.length === 0)) {
            scoreBreakdown.push({ field: penalty.condition, value: 'missing', weight: penalty.weight, matched: true });
          }
        }
      }

      const finalScore = scoreBreakdown.reduce((acc, item) => item.matched ? acc + item.weight : acc, 0);
      potentialMatches.push({
        businessId: business._id.toHexString(),
        name: business.name || null,
        website: business.website || null,
        address: business.address?.full_address || null,
        email: business.contact?.email || null,
        public_id: business.public_id || null,
        matchScore: finalScore,
        matchReason: `Direct Match: ${scoreBreakdown.filter(r => r.matched).map(r => `${r.field} (${r.weight})`).join(', ')}`,
        linkedPaymentsCount,
        campaignPinCode: 'N/A - Direct',
        campaignMailDate: null,
        scoreBreakdown
      });
    }
  }

  // --- 5) Sort & return ---
  console.log('--- Match Scores (before sorting): ---');
  potentialMatches.forEach(m => console.log(`  - ${m.name} (Campaign: ${m.campaignPinCode}): ${m.matchScore}`));
  console.log('----------------------------------------');

  potentialMatches.sort((a, b) => b.matchScore - a.matchScore);
  return potentialMatches;
};
