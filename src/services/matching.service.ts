import { getDb } from '../database';
import { getMatchConfig, normalizeRootDomain, normalizeWebsite } from './config.service';
import { Business, PotentialMatch, ScoreBreakdownItem } from '../types';
function getPaymentValue(paymentData: Record<string, any>, field: { paymentField: string }) {
  // Normalize the paymentField to match your existing underscore-lowercase scheme
  const normalizedKey = field.paymentField.toLowerCase().replace(/ /g, '_');

  // Try normalized form first (works for most fields)
  if (normalizedKey in paymentData && paymentData[normalizedKey] != null) {
    return paymentData[normalizedKey];
  }

  // Fallback: try the exact field name as it appears in Bubble exports
  if (field.paymentField in paymentData && paymentData[field.paymentField] != null) {
    return paymentData[field.paymentField];
  }

  // Nothing found
  return undefined;
}
/**
 * Finds potential business matches for a given payment data object, including building
 * a query, running an aggregation, and scoring the results.
 * @param paymentData The payment data, normalized by the controller.
 * @param source The source of the payment ('bubble', 'domainNetworks', or 'direct').
 * @returns A promise that resolves to an array of potential matches, sorted by score.
 */
export const findAndScoreMatches = async (paymentData: any, source: string): Promise<PotentialMatch[]> => {
  // --- 1. Pre-computation and Setup ---
  if (paymentData.pincode && !paymentData['public business id']) {
    const parts = paymentData.pincode.split('-');
    if (parts.length === 2) {
      paymentData['public business id'] = parts[1];
      console.log(`Service derived Public business id '${parts[1]}' from pincode.`);
    }
  }

  const db = getDb();
  const businessesCollection = db.collection<Business>('business');
  const config = getMatchConfig();
  const queryConditions: any[] = [];

// --- 2. Build Query Conditions from Config ---
const pinConds: any[] = [];      // campaign_list.pin_code
const oldPinConds: any[] = [];   // old_pin_code
const publicIdConds: any[] = []; // public_id
const weakConds: any[] = [];     // email, website, etc.

for (const field of config.fields) {
  const raw = getPaymentValue(paymentData, field);
  // treat empty strings / null / undefined as "no value"
  if (raw === undefined || raw === null || raw === '') continue;

  // Source-specific skip/adjust (keep your prior intent)
  if (source === 'bubble' && field.dbField === 'old_pin_code') {
    continue; // Bubble: ignore old_pin_code
  }

  const value = String(raw);
  let condition: any = {};

  // Build a single-field condition based on queryType
  if (field.useCollation || field.queryType === 'exact') {
    // exact compare (collation applied at aggregate() call)
    condition[field.dbField] = value;
  } else if (field.queryType === 'regex-normalized' && field.dbField === 'website') {
    // you store normalized website in website_normalized
    condition['website_normalized'] = normalizeRootDomain(value);
  } else if (field.queryType === 'regex') {
    condition[field.dbField] = { $regex: value, $options: 'i' };
  } else if (field.queryType === 'exact-in-array') {
    // anchor the whole value, case-insensitive
    condition[field.dbField] = { $regex: `^${value}$`, $options: 'i' };
  }

  if (Object.keys(condition).length === 0) continue;

  // Bucket the condition
  if (field.dbField === 'campaign_list.pin_code') {
    pinConds.push(condition);
  } else if (field.dbField === 'old_pin_code') {
    oldPinConds.push(condition);
  } else if (field.dbField === 'public_id') {
    publicIdConds.push(condition);
  } else {
    weakConds.push(condition);
  }
}

if (pinConds.length === 0 && oldPinConds.length === 0 && publicIdConds.length === 0 && weakConds.length === 0) {
  return [];
}

// Compose finalQuery:
// - If any strong keys exist, require all present strong groups (AND).
// - Optionally AND an OR of weak clues to further narrow (but not widen).
const strongAnd: any[] = [];
if (pinConds.length) strongAnd.push({ $or: pinConds });
if (oldPinConds.length) strongAnd.push({ $or: oldPinConds });
if (publicIdConds.length) strongAnd.push({ $or: publicIdConds });

let finalQuery: any;
if (strongAnd.length) {
  const strongClause = strongAnd.length === 1 ? strongAnd[0] : { $and: strongAnd };
  finalQuery = weakConds.length ? { $and: [strongClause, { $or: weakConds }] } : strongClause;
} else {
  // No strong keys → fallback to weak OR (email/website/etc.)
  finalQuery = { $or: weakConds };
}

console.log('--- Service executing MongoDB Aggregation with $match: ---');
console.log(JSON.stringify(finalQuery, null, 2));
console.log('---------------------------------------------------------');

  // --- 3. Execute Aggregation Pipeline ---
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
    {
      $addFields: {
        linkedPaymentsCount: { $size: '$linkedPayments' }
      }
    }
  ];

  const matches: any[] = await businessesCollection.aggregate(aggregationPipeline, {
    collation: { locale: 'en', strength: 2 }
  }).toArray();

  console.log(`Found ${matches.length} potential business matches from DB.`);

  // --- 4. Score Each Match ---
  const potentialMatches: PotentialMatch[] = [];
  const paymentDate = paymentData['date received'] ? new Date(paymentData['date received']) : new Date();

  for (const business of matches) {
    const linkedPaymentsCount = business.linkedPaymentsCount;

    if (business.campaign_list && business.campaign_list.length > 0) {
      // Logic for businesses with campaigns
      for (const campaign of business.campaign_list) {
        // --- NEW: Filter campaigns by brand based on the payment source ---
        if (source === 'domainNetworks') {
          // For DomainNetworks source, only consider campaigns with the 'domainnetworks.com' brand.
          if (campaign.brand !== 'domainnetworks.com') {
            continue; // Skip to the next campaign
          }
        } else if (source === 'bubble') {
          // For Bubble source, exclude campaigns with the 'domainnetworks.com' brand.
          if (campaign.brand === 'domainnetworks.com') {
            continue; // Skip to the next campaign
          }
        }
        // For 'direct' source, no brand filtering is applied.
        // --- End of new logic ---

        const scoreBreakdown: ScoreBreakdownItem[] = [];

        // A. Field-based scoring
        for (const rule of config.fields) {
          const paymentFieldKey = rule.paymentField.toLowerCase().replace(/ /g, '_');
          const paymentValue = paymentData[paymentFieldKey];
          let isMatch = false;

          if (paymentValue) {
            const pvLower = String(paymentValue).toLowerCase();
            if (rule.paymentField === 'Website' && business.website) {
              if (normalizeWebsite(pvLower) === normalizeWebsite(business.website)) isMatch = true;
            } else if (rule.dbField === 'campaign_list.pin_code') {
              isMatch = campaign.pin_code.toLowerCase() === pvLower;
            } else if (rule.dbField.includes('.')) {
              const [parent, child] = rule.dbField.split('.');
              const businessParent = (business as any)[parent];
              if (businessParent?.[child] && String(businessParent[child]).toLowerCase() === pvLower) isMatch = true;
            } else {
              const businessValue = (business as any)[rule.dbField];
              if (businessValue && String(businessValue).toLowerCase() === pvLower) isMatch = true;
            }
          }
          scoreBreakdown.push({ field: rule.paymentField, value: paymentValue, weight: rule.weight, matched: isMatch });
        }

        // B. Temporal scoring
        if (campaign.mailed_on) {
          const mailDate = new Date(campaign.mailed_on);
          const diffDays = (paymentDate.getTime() - mailDate.getTime()) / (1000 * 3600 * 24);
          const rules = config.temporalRules;
          if (diffDays >= rules.recentMailing.windowDays.min && diffDays <= rules.recentMailing.windowDays.max) {
            scoreBreakdown.push({ field: 'Recent Mailing', value: true, weight: rules.recentMailing.weight, matched: true });
          } else if (diffDays < 0) {
            scoreBreakdown.push({ field: 'Mailed After Payment', value: true, weight: rules.mailedAfterPayment.weight, matched: true });
          } else if (diffDays > rules.recentMailing.windowDays.max) {
            if (rules.oldMailing?.weight) {
              scoreBreakdown.push({ field: 'Old Mailing', value: true, weight: rules.oldMailing.weight, matched: true });
            }
          }
        }

        // C. Structural penalty scoring
        for (const penalty of config.structuralPenalties || []) {
          if (penalty.check === 'isNullOrEmpty') {
            const businessValue = (business as any)[penalty.dbField];
            if (!businessValue || (Array.isArray(businessValue) && businessValue.length === 0)) {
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
          linkedPaymentsCount: linkedPaymentsCount,
          campaignPinCode: campaign.pin_code,
          campaignMailDate: campaign.mailed_on ? new Date(campaign.mailed_on).toISOString() : null,
          scoreBreakdown: scoreBreakdown,
        });
      }
    } else {
      // Logic for businesses without campaigns (direct matches)
      const scoreBreakdown: ScoreBreakdownItem[] = [];

      for (const rule of config.fields) {
        if (rule.dbField === 'campaign_list.pin_code') continue;
        const paymentFieldKey = rule.paymentField.toLowerCase().replace(/ /g, '_');
        const paymentValue = paymentData[paymentFieldKey];
        let isMatch = false;
        if (paymentValue) {
          const pvLower = String(paymentValue).toLowerCase();
          if (rule.paymentField === 'Website' && business.website) {
            if (normalizeWebsite(pvLower) === normalizeWebsite(business.website)) isMatch = true;
          } else if (rule.dbField.includes('.')) {
            const [parent, child] = rule.dbField.split('.');
            const businessParent = (business as any)[parent];
            if (businessParent?.[child] && String(businessParent[child]).toLowerCase() === pvLower) isMatch = true;
          } else {
            const businessValue = (business as any)[rule.dbField];
            if (businessValue && String(businessValue).toLowerCase() === pvLower) isMatch = true;
          }
        }
        scoreBreakdown.push({ field: rule.paymentField, value: paymentValue, weight: rule.weight, matched: isMatch });
      }

      for (const penalty of config.structuralPenalties || []) {
        if (penalty.check === 'isNullOrEmpty') {
          const businessValue = (business as any)[penalty.dbField];
          if (!businessValue || (Array.isArray(businessValue) && businessValue.length === 0)) {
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
        linkedPaymentsCount: linkedPaymentsCount,
        campaignPinCode: "N/A - Direct",
        campaignMailDate: null,
        scoreBreakdown: scoreBreakdown,
      });
    }
  }

  // --- 5. Sort and Return ---
  console.log('--- Match Scores (before sorting): ---');
  potentialMatches.forEach(m => console.log(`  - ${m.name} (Campaign: ${m.campaignPinCode}): ${m.matchScore}`));
  console.log('----------------------------------------');

  potentialMatches.sort((a, b) => b.matchScore - a.matchScore);
  return potentialMatches;
};
