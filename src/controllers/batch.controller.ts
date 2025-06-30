const { validationResult } = require('express-validator');
const matchingService = require('../services/matching.service');
const bubbleService = require('../services/bubble.service');

const HIGH_SCORE_THRESHOLD = 175; // Using the recommended threshold

const handleBatchReconcile = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { paymentIds } = req.body;
  const results = {
    reconciled: [],
    failed: [],
  };

  for (const paymentId of paymentIds) {
    try {
      const paymentData = await bubbleService.fetchPaymentById(paymentId);
      if (!paymentData) {
        results.failed.push({ paymentId, reason: 'Payment not found in Bubble.' });
        continue;
      }

      const potentialMatches = await matchingService.findAndScoreMatches(paymentData);

      if (potentialMatches.length > 0 && potentialMatches[0].matchScore >= HIGH_SCORE_THRESHOLD) {
        await bubbleService.reconcilePayment({
          paymentId,
          businessId: potentialMatches[0].businessId,
          pincode: paymentData.pincode,
        });
        results.reconciled.push({ paymentId, matchScore: potentialMatches[0].matchScore });
      } else {
        results.failed.push({ paymentId, reason: 'No match found or score too low.' });
      }
    } catch (error) {
      results.failed.push({ paymentId, reason: error.message });
    }
  }

  res.status(200).json(results);
};

module.exports = {
  handleBatchReconcile,
};
