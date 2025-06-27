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

  for (const field of config.fields) {
    const paymentValue = paymentData[field.paymentField];
    if (paymentValue) {
      const value = String(paymentValue);
      let condition: any = {};
      switch (field.queryType) {
        case 'exact':
        case 'exact-in-array':
          condition[field.dbField] = { $regex: `^${value}$`, $options: 'i' };
          break;
        case 'regex':
          condition[field.dbField] = { $regex: value, $options: 'i' };
          break;
        case 'regex-normalized':
          condition[field.dbField] = { $regex: normalizeRootDomain(value), $options: 'i' };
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

  const matches = await businessesCollection.find(finalQuery).limit(50).toArray();

  console.log(`Found ${matches.length} potential business matches from DB.`);

  const potentialMatches: any[] = [];
  const paymentDate = paymentData['Date Received'] ? new Date(paymentData['Date Received']) : new Date();

  for (const business of matches) {
    const linkedPaymentsCount = await db.collection('payments').countDocuments({ business_id: business.business_id });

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
