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
    // Special-case: website_normalized forced to UPPERCASE input (preserve subdomains)
    else if (field.queryType === 'regex-normalized' && field.dbField === 'website') {
      const hostUpper = normalizeWebsite(value).toUpperCase(); // keep full host (e.g., NEWTON.MS.US)
      condition['website_normalized'] = hostUpper;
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

  // Force-add a strong public_id condition when pincode is present (defensive)
  if (paymentData.pincode) {
    const parts = String(paymentData.pincode).split('-');
    if (parts.length === 2) {
      publicIdConds.push({ public_id: parts[1] });
    }
  }

  if (!pinConds.length && !oldPinConds.length && !publicIdConds.length && !weakConds.length) {
    return [];
  }

  // --- 2.1) Compose initial (strong) query ---
  const strongAndParts: any[] = [];
  if (pinConds.length)      strongAndParts.push({ $or: pinConds });
  if (oldPinConds.length)   strongAndParts.push({ $or: oldPinConds });
  if (publicIdConds.length) strongAndParts.push({ $or: publicIdConds });

  let initialQuery: any;
  if (strongAndParts.length) {
    initialQuery = strongAndParts.length === 1 ? strongAndParts[0] : { $and: strongAndParts };
    if (weakConds.length) initialQuery = { $and: [ initialQuery, { $or: weakConds } ] };
  } else {
    initialQuery = weakConds.length ? { $or: weakConds } : null;
  }

  if (!initialQuery) return [];

  const runAgg = async (matchQuery: any) => businessesCollection
    .aggregate([
      { $match: matchQuery },
      { $limit: 50 },
      { $lookup: { from: 'payments', localField: 'business_id', foreignField: 'business_id', as: 'linkedPayments' } },
      { $addFields: { linkedPaymentsCount: { $size: '$linkedPayments' } } }
    ], { collation: { locale: 'en', strength: 2 } })
    .toArray();

  console.log('--- Service executing MongoDB Aggregation with $match (INITIAL): ---');
  console.log(JSON.stringify(initialQuery, null, 2));
  console.log('------------------------------------------------------------------');

  let matches: any[] = await runAgg(initialQuery);

  // --- 2.2) Fallback: if pin provided but no matches, drop pin and retry ---
  if (matches.length === 0 && pinConds.length > 0) {
    let fallbackQuery: any = null;

    const strongWithoutPin: any[] = [];
    if (oldPinConds.length)   strongWithoutPin.push({ $or: oldPinConds });
    if (publicIdConds.length) strongWithoutPin.push({ $or: publicIdConds });

    if (strongWithoutPin.length) {
      fallbackQuery = strongWithoutPin.length === 1 ? strongWithoutPin[0] : { $and: strongWithoutPin };
      if (weakConds.length) fallbackQuery = { $and: [ fallbackQuery, { $or: weakConds } ] };
    } else if (weakConds.length) {
      fallbackQuery = { $or: weakConds };
    }

    if (fallbackQuery) {
      console.warn('[match] Initial query with pincode returned 0; falling back without pincode.');
      console.log('--- Service executing MongoDB Aggregation with $match (FALLBACK): ---');
      console.log(JSON.stringify(fallbackQuery, null, 2));
      console.log('---------------------------------------------------------------------');
      matches = await runAgg(fallbackQuery);
    }
  }

  console.log(`Found ${matches.length} potential business matches from DB.`);

  // --- 4) Scoring (with brand filter by source, plus direct fallback when no eligible campaigns) ---
  const potentialMatches: PotentialMatch[] = [];
  const paymentDate = paymentData['date received'] ? new Date(paymentData['date received']) : new Date();

  for (const business of matches) {
    const linkedPaymentsCount = business.linkedPaymentsCount;
    const campaigns = Array.isArray(business.campaign_list) ? business.campaign_list : [];

    // Apply brand gating
    const eligibleCampaigns = campaigns.filter((c: any) => {
      if (source === 'domainNetworks') return c.brand === 'domainnetworks.com';
      if (source === 'bubble')         return c.brand !== 'domainnetworks.com';
      return true; // 'direct' source
    });

    const pushDirectMatch = () => {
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
    };

    if (eligibleCampaigns.length > 0) {
      for (const campaign of eligibleCampaigns) {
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
      // No eligible campaigns after brand gating → ensure we still emit a direct match
      pushDirectMatch();
    }
  }

  // --- 5) Sort & return ---
  console.log('--- Match Scores (before sorting): ---');
  potentialMatches.forEach(m => console.log(`  - ${m.name} (Campaign: ${m.campaignPinCode}): ${m.matchScore}`));
  console.log('----------------------------------------');

  potentialMatches.sort((a, b) => b.matchScore - a.matchScore);
  return potentialMatches;
};
