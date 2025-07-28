const { getDb } = require('../database');
const { getMatchConfig, normalizeRootDomain, normalizeWebsite } = require('./config.service');

const findAndScoreMatches = async (paymentData: any) => {
  if (paymentData.pincode && !paymentData['Public business id']) {
    const parts = paymentData.pincode.split('-');
    if (parts.length === 2) {
      paymentData['Public business id'] = parts[1];
      console.log(`Derived Public business id '${parts[1]}' from pincode.`);
    }
  }

  const db = getDb();
  const businessesCollection = db.collection('business');
  const config = getMatchConfig();
  const queryConditions: any[] = [];

  // OPTIMIZATION 1: Build more efficient query conditions
  for (const field of config.fields) {
    const paymentValue = paymentData[field.paymentField];
    if (paymentValue) {
      const value = String(paymentValue);
      let condition: any = {};

      // Use direct match for fields with a case-insensitive index (collation)
      if (field.useCollation || field.queryType === 'exact') {
        condition[field.dbField] = value;

      // Query the pre-normalized website field directly
      } else if (field.queryType === 'regex-normalized' && field.dbField === 'website') {
        condition['website_normalized'] = normalizeRootDomain(value);

      } else if (field.queryType === 'regex') {
        condition[field.dbField] = { $regex: value, $options: 'i' };

      } else if (field.queryType === 'exact-in-array') {
         condition[field.dbField] = { $regex: `^${value}$`, $options: 'i' };
      }
      // Only add condition if it's not empty
      if (Object.keys(condition).length > 0) {
        queryConditions.push(condition);
      }
    }
  }

  if (queryConditions.length === 0) return [];
  const finalQuery = { $or: queryConditions };

  console.log('--- MongoDB Aggregation Pipeline ($match stage): ---');
  console.log(JSON.stringify(finalQuery, null, 2));
  console.log('--------------------------------------------------');

  // OPTIMIZATION 2: Use an aggregation pipeline to solve the N+1 problem
  const aggregationPipeline = [
    {
      // The $match stage uses indexes, just like find()
      $match: finalQuery
    },
    {
      // Limit early to reduce the workload for subsequent stages
      $limit: 50
    },
    {
      // $lookup performs a left outer join to the 'payments' collection
      $lookup: {
        from: 'payments',
        localField: 'business_id', // field from the 'business' collection
        foreignField: 'business_id', // field from the 'payments' collection
        as: 'linkedPayments' // output array field name
      }
    },
    {
      // Add a field for the count of linked payments
      $addFields: {
        linkedPaymentsCount: { $size: '$linkedPayments' }
      }
    }
  ];

  // Execute the aggregation pipeline with the case-insensitive collation
  const matches = await businessesCollection.aggregate(aggregationPipeline, {
    // This tells MongoDB to use the case-insensitive indexes where applicable
    collation: { locale: 'en', strength: 2 }
  }).toArray();

  console.log(`Found ${matches.length} potential business matches from DB.`);

  const potentialMatches: any[] = [];
  const paymentDate = paymentData['Date Received'] ? new Date(paymentData['Date Received']) : new Date();

  for (const business of matches) {
    // The count is now available directly on the business object from the aggregation
    const linkedPaymentsCount = business.linkedPaymentsCount;

    if (business.campaign_list && business.campaign_list.length > 0) {
      for (const campaign of business.campaign_list) {
        const scoreBreakdown: any[] = [];
        const configFields = config.fields;
        const temporalRules = config.temporalRules;
        const structuralPenalties = config.structuralPenalties || [];

        for (const rule of configFields) {
          const paymentValue = paymentData[rule.paymentField];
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
              if (businessParent && businessParent[child] && String(businessParent[child]).toLowerCase() === pvLower) isMatch = true;
            } else {
              const businessValue = (business as any)[rule.dbField];
              if (businessValue && String(businessValue).toLowerCase() === pvLower) isMatch = true;
            }
          }
          scoreBreakdown.push({ field: rule.paymentField, value: paymentValue, weight: rule.weight, matched: isMatch });
        }

        if (campaign.mailed_on) {
            const mailDate = new Date(campaign.mailed_on);
            const diffDays = (paymentDate.getTime() - mailDate.getTime()) / (1000 * 3600 * 24);
            if (diffDays >= temporalRules.recentMailing.windowDays.min && diffDays <= temporalRules.recentMailing.windowDays.max) {
                scoreBreakdown.push({ field: 'Recent Mailing', value: true, weight: temporalRules.recentMailing.weight, matched: true });
            } else if (diffDays < 0) {
                scoreBreakdown.push({ field: 'Mailed After Payment', value: true, weight: temporalRules.mailedAfterPayment.weight, matched: true });
            }
        }

        for (const penalty of structuralPenalties) {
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
      const scoreBreakdown: any[] = [];
      const configFields = config.fields;
      const structuralPenalties = config.structuralPenalties || [];

      for (const rule of configFields) {
        if (rule.dbField === 'campaign_list.pin_code') continue;
        const paymentValue = paymentData[rule.paymentField];
        let isMatch = false;
        if (paymentValue) {
            const pvLower = String(paymentValue).toLowerCase();
            if (rule.paymentField === 'Website' && business.website) {
                if (normalizeWebsite(pvLower) === normalizeWebsite(business.website)) isMatch = true;
            } else if (rule.dbField.includes('.')) {
                const [parent, child] = rule.dbField.split('.');
                const businessParent = (business as any)[parent];
                if (businessParent && businessParent[child] && String(businessParent[child]).toLowerCase() === pvLower) isMatch = true;
            } else {
                const businessValue = (business as any)[rule.dbField];
                if (businessValue && String(businessValue).toLowerCase() === pvLower) isMatch = true;
            }
        }
        scoreBreakdown.push({ field: rule.paymentField, value: paymentValue, weight: rule.weight, matched: isMatch });
      }

      for (const penalty of structuralPenalties) {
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

  console.log('--- Match Scores (before sorting): ---');
  potentialMatches.forEach(m => console.log(`  - ${m.name} (Campaign: ${m.campaignPinCode}): ${m.matchScore}`));
  console.log('----------------------------------------');

  potentialMatches.sort((a, b) => b.matchScore - a.matchScore);
  return potentialMatches;
};

module.exports = {
  findAndScoreMatches
};
