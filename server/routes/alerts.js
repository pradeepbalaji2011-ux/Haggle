/**
 * server/routes/alerts.js — Price Alerts API
 *
 * Allows authenticated users to view, set, and delete price alerts.
 */

import express from 'express';
import { requireAuth } from '../auth.js';
import { getPriceAlerts, setPriceAlert, removePriceAlert } from '../users.js';

import { normalizeAlertInput } from '../price-alerts-helper.js';

const router = express.Router();

// GET /api/alerts — retrieve user's price alerts
router.get('/', requireAuth, async (req, res) => {
  try {
    const alerts = await getPriceAlerts(req.userId);
    res.json({ success: true, alerts });
  } catch (err) {
    console.error('Error fetching price alerts:', err);
    res.status(500).json({ error: 'Failed to retrieve price alerts' });
  }
});

// POST /api/alerts or /api/alerts/add — set or update target price or % drop alert
const handleSetAlert = async (req, res) => {
  try {
    const alertData = req.body;
    const normalized = normalizeAlertInput(alertData);
    if (normalized.error) {
      return res.status(400).json({ error: normalized.error });
    }

    const safeAlertPayload = {
      productId: normalized.value.productId,
      name: normalized.value.name,
      currentPrice: normalized.value.currentPrice,
      targetPrice: normalized.value.targetPrice,
      baselinePrice: normalized.value.baselinePrice,
      dropPercent: normalized.value.dropPercent,
      alertMode: normalized.value.alertMode,
      store: normalized.value.store,
      image: normalized.value.image,
      buyUrl: normalized.value.buyUrl
    };

    const updated = await setPriceAlert(req.userId, safeAlertPayload);
    res.json({ success: true, alerts: updated });
  } catch (err) {
    console.error('Error setting price alert:', err);
    const isValidation = /valid|product id|drop percentage|target price/i.test(String(err.message || ''));
    res.status(isValidation ? 400 : 500).json({ error: isValidation ? err.message : 'Failed to set price alert' });
  }
};

router.post('/', requireAuth, handleSetAlert);
router.post('/add', requireAuth, handleSetAlert);

// DELETE /api/alerts/:id or /api/alerts/remove/:id — remove price alert
const handleRemoveAlert = async (req, res) => {
  try {
    const productId = String(req.params.id || '').trim();
    if (!productId || productId.length > 160) {
      return res.status(400).json({ error: 'Product ID is required' });
    }

    const updated = await removePriceAlert(req.userId, productId);
    res.json({ success: true, alerts: updated });
  } catch (err) {
    console.error('Error removing price alert:', err);
    res.status(500).json({ error: 'Failed to remove price alert' });
  }
};

router.delete('/:id', requireAuth, handleRemoveAlert);
router.delete('/remove/:id', requireAuth, handleRemoveAlert);

export default router;
