// ==============================
// services/matching.service.ts
// ==============================

import { getDb } from '../database';
import { getMatchConfig, normalizeRootDomain, normalizeWebsite } from './config.service';
import { Business, PotentialMatch, ScoreBreakdownItem } from '../types';

// ANCHOR:UTILS -----------------

function getPaymentValue(
  paymentData: Record<string, any>,
  field: { paymentField: string }
) {
  // normalized_key: "Public business id" -> "public_business_id"
  const normalizedKey = field.paymentField.toLowerCase().replace(/ /g, '_');
  if (normalizedKey in paymentData && paymentData[normalizedKey] != null) return paymentData[normalizedKey];
  if (field.paymentField in paymentData && paymentData[field.paymentField] != null) return paymentData[field.paymentField];
  return undefined;
}

// ANCHOR:MAIN ------------------

/**
 * Finds potential business matches and scores them.
 * Retrieval:
 *   - Primary: public_id (explicit or derived from pincode)
 *   - Fallbacks: weak clues (email/website), then website full-host OR root
 * Scoring:
 *   - Uses config.fields/temporalRules/structuralPenalties
 *   - If a pincode was provided, prefer scoring against the exact campaign row
 *   - Otherwise brand-gate campaigns by source
 */
export const findAndScoreMatches = async (paymentData: any, source: string): Promise<PotentialMatch[]> => {
  // ANCHOR:PRECOMPUTE ---------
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

  // Pull frequently used payment inputs once
  const pidRaw = getPaymentValue(paymentData, { paymentField: 'Public business id' }) as string | undefined;
  const pinRaw = getPaymentValue(paymentData, { paymentField: 'pincode' }) as string | undefined;
  const emailRaw = getPaymentValue(paymentData, { paymentField: 'Email' }) as string | undefined;
  const websiteRaw = getPaymentValue(paymentData, { paymentField: 'Website' }) as string | undefined;

  // If no public_id, derive from pin
  let derivedPid: string | undefined;
  if (!pidRaw && pinRaw) {
    const parts = String(pinRaw).split('-');
    if (parts.length === 2) derivedPid = parts[1];
  }

  // ANCHOR:RETRIEVAL -----------

  // Build weak OR (email/website) for fallbacks
  const weakOr: any[] = [];
  if (emailRaw) weakOr.push({ 'contact.email': String(emailRaw) });
  if (websiteRaw) {
    // Preserve subdomains: full host, uppercased (assumes website_normalized stored upper)
    const fullUpper = normalizeWebsite(String(websiteRaw)).toUpperCase();
    weakOr.push({ website_normalized: fullUpper });
  }

  // Aggregation helper
  const runAgg = async (matchQuery: any) =>
    businessesCollection
      .aggregate(
        [
          { $match: matchQuery },
          { $limit: 50 },
          {
            $lookup: {
              from: 'payments',
              localField: 'business_id',
              foreignField: 'business_id',
              as: 'linkedPayments',
            },
          },
          { $addFields: { linkedPaymentsCount: { $size: '$linkedPayments' } } },
        ],
        { collation: { locale: 'en', strength: 2 } }
      )
      .toArray();

  let matches: any[] = [];

  // Pass 1: public_id (explicit or derived)
  const publicIdToUse = (pidRaw || derivedPid) ? String(pidRaw || derivedPid) : undefined;
  if (publicIdToUse) {
    const primaryQuery = { public_id: publicIdToUse };
    console.log('--- Service executing MongoDB Aggregation with $match (PRIMARY: public_id) ---');
    console.log(JSON.stringify(primaryQuery, null, 2));
    console.log('--------------------------------------------------------------------------------');
    matches = await runAgg(primaryQuery);
  }

  // Pass 2: weak-only OR (email/website)
  if (matches.length === 0 && weakOr.length > 0) {
    const weakOnly = { $or: weakOr };
    console.warn('[match] Primary public_id query returned 0; trying weak-only OR.');
    console.log('--- Service executing MongoDB Aggregation with $match (WEAK-ONLY) ---');
    console.log(JSON.stringify(weakOnly, null, 2));
    console.log('--------------------------------------------------------------------');
    matches = await runAgg(weakOnly);
  }

  // Pass 3: website dual-match (full host OR root) if still nothing and website present
  if (matches.length === 0 && websiteRaw) {
    const fullUpper = normalizeWebsite(String(websiteRaw)).toUpperCase();
    const rootUpper = normalizeRootDomain(String(websiteRaw)).toUpperCase();
    const dualWebsite = { $or: [{ website_normalized: fullUpper }, { website_normalized: rootUpper }] };
    console.warn('[match] Weak-only returned 0; trying website full-host OR root.');
    console.log('--- Service executing MongoDB Aggregation with $match (WEBSITE-DUAL) ---');
    console.log(JSON.stringify(dualWebsite, null, 2));
    console.log('-----------------------------------------------------------------------');
    matches = await runAgg(dualWebsite);
  }

  console.log(`Found ${matches.length} potential business matches from DB.`);

  // ANCHOR:SCORING --------------

  const potentialMatches: PotentialMatch[] = [];
  const paymentDate = paymentData['date received'] ? new Date(paymentData['date received']) : new Date();
  const paymentPinLower = pinRaw ? String(pinRaw).toLowerCase() : null;

  for (const business of matches) {
    const linkedPaymentsCount = business.linkedPaymentsCount;
    const campaigns = Array.isArray(business.campaign_list) ? business.campaign_list : [];

    // Pick campaign rows to score:
    // 1) If payment includes a pincode and it exists, score ONLY that exact row first (highest specificity).
    // 2) Otherwise, fall back to brand-gated rows by source.
    let campaignRows: any[] = [];
    if (paymentPinLower) {
      const exact = campaigns.find((c: any) => String(c.pin_code).toLowerCase() === paymentPinLower);
      if (exact) campaignRows = [exact];
    }

    if (campaignRows.length === 0) {
      campaignRows = campaigns.filter((c: any) => {
        if (source === 'domainNetworks') return c.brand === 'domainnetworks.com';
        if (source === 'bubble') return c.brand !== 'domainnetworks.com';
        return true; // 'direct'
      });
    }

    // Helper to push a direct match entry (no eligible campaign rows)
    const pushDirectMatch = () => {
      const scoreBreakdown: ScoreBreakdownItem[] = [];
      for (const rule of config.fields) {
        if (rule.dbField === 'campaign_list.pin_code') continue; // no campaign to compare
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
        scoreBreakdown.push({
          field: rule.paymentField,
          value: pv,
          weight: rule.weight,
          matched: isMatch,
        });
      }

      for (const penalty of config.structuralPenalties || []) {
        if (penalty.check === 'isNullOrEmpty') {
          const bval = (business as any)[penalty.dbField];
          if (!bval || (Array.isArray(bval) && bval.length === 0)) {
            scoreBreakdown.push({
              field: penalty.condition,
              value: 'missing',
              weight: penalty.weight,
              matched: true,
            });
          }
        }
      }

      const finalScore = scoreBreakdown.reduce((acc, item) => (item.matched ? acc + item.weight : acc), 0);

      potentialMatches.push({
        businessId: business._id.toHexString(),
        name: business.name || null,
        website: business.website || null,
        address: business.address?.full_address || null,
        email: business.contact?.email || null,
        public_id: business.public_id || null,
        matchScore: finalScore,
        matchReason: `Direct Match: ${scoreBreakdown
          .filter((r) => r.matched)
          .map((r) => `${r.field} (${r.weight})`)
          .join(', ')}`,
        linkedPaymentsCount,
        campaignPinCode: 'N/A - Direct',
        campaignMailDate: null,
        scoreBreakdown,
      });
    };

    if (campaignRows.length > 0) {
      for (const campaign of campaignRows) {
        const scoreBreakdown: ScoreBreakdownItem[] = [];

        // A) Field-based scoring (including pincode when a row is selected)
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

          scoreBreakdown.push({
            field: rule.paymentField,
            value: pv,
            weight: rule.weight,
            matched: isMatch,
          });
        }

        // B) Temporal scoring (based on the selected campaign row)
        if (campaign.mailed_on) {
          const mailDate = new Date(campaign.mailed_on);
          const diffDays = (paymentDate.getTime() - mailDate.getTime()) / (1000 * 3600 * 24);
          const rules = config.temporalRules;
          if (diffDays >= rules.recentMailing.windowDays.min && diffDays <= rules.recentMailing.windowDays.max) {
            scoreBreakdown.push({
              field: 'Recent Mailing',
              value: true,
              weight: rules.recentMailing.weight,
              matched: true,
            });
          } else if (diffDays < 0) {
            scoreBreakdown.push({
              field: 'Mailed After Payment',
              value: true,
              weight: rules.mailedAfterPayment.weight,
              matched: true,
            });
          } else if (rules.oldMailing?.weight && diffDays > rules.recentMailing.windowDays.max) {
            scoreBreakdown.push({
              field: 'Old Mailing',
              value: true,
              weight: rules.oldMailing.weight,
              matched: true,
            });
          }
        }

        // C) Structural penalties
        for (const penalty of config.structuralPenalties || []) {
          if (penalty.check === 'isNullOrEmpty') {
            const bval = (business as any)[penalty.dbField];
            if (!bval || (Array.isArray(bval) && bval.length === 0)) {
              scoreBreakdown.push({
                field: penalty.condition,
                value: 'missing',
                weight: penalty.weight,
                matched: true,
              });
            }
          }
        }

        const finalScore = scoreBreakdown.reduce((acc, item) => (item.matched ? acc + item.weight : acc), 0);

        potentialMatches.push({
          businessId: business._id.toHexString(),
          name: business.name || null,
          website: business.website || null,
          address: business.address?.full_address || null,
          email: business.contact?.email || null,
          public_id: business.public_id || null,
          matchScore: finalScore,
          matchReason: `Matched on: ${scoreBreakdown
            .filter((r) => r.matched)
            .map((r) => `${r.field} (${r.weight})`)
            .join(', ')}`,
          linkedPaymentsCount,
          campaignPinCode: campaign.pin_code,
          campaignMailDate: campaign.mailed_on ? new Date(campaign.mailed_on).toISOString() : null,
          scoreBreakdown,
        });
      }
    } else {
      // No exact pin row and brand gating yielded nothing → ensure a direct match output
      pushDirectMatch();
    }
  }

  // ANCHOR:RETURN ---------------

  console.log('--- Match Scores (before sorting): ---');
  potentialMatches.forEach((m) =>
    console.log(`  - ${m.name} (Campaign: ${m.campaignPinCode}): ${m.matchScore}`)
  );
  console.log('----------------------------------------');

  potentialMatches.sort((a, b) => b.matchScore - a.matchScore);
  return potentialMatches;
};

// ANCHOR:EOF --------------------
