/**
 * public/js/alerts.js — Client Price Alerts Manager
 *
 * Persists target price alerts to server when logged in, or localStorage for guest shoppers.
 */

import { AuthState } from './auth.js';
import { fetchAlerts, addPriceAlert, removePriceAlert } from './api.js';

const GUEST_ALERTS_KEY = 'haggle_guest_alerts';

export const PriceAlerts = {
  async getAlerts() {
    const token = AuthState.getToken();
    if (token) {
      try {
        const data = await fetchAlerts(token);
        return data.alerts || [];
      } catch (err) {
        console.warn('Failed to load server alerts, falling back to local:', err);
      }
    }

    try {
      const local = localStorage.getItem(GUEST_ALERTS_KEY);
      return local ? JSON.parse(local) : [];
    } catch {
      return [];
    }
  },

  async setAlert(alertData) {
    if (!alertData) return false;
    const token = AuthState.getToken();

    if (token) {
      try {
        await addPriceAlert(token, alertData);
        window.dispatchEvent(new CustomEvent('alerts-changed'));
        return true;
      } catch (err) {
        console.error('Failed to set alert on server:', err);
        throw err;
      }
    }

    // Guest mode
    const alerts = await this.getAlerts();
    const prodId = String(alertData.productId || alertData.id);
    const currentPrice = alertData.currentPrice != null && Number.isFinite(Number(alertData.currentPrice))
      ? Math.round(Number(alertData.currentPrice))
      : null;
    const rawPct = alertData.dropPercent != null && alertData.dropPercent !== '' ? Number(alertData.dropPercent) : NaN;
    const dropPercent = Number.isFinite(rawPct) && rawPct >= 1 && rawPct <= 75 ? Math.round(rawPct) : null;
    const alertMode = (dropPercent !== null && alertData.alertMode !== 'target') ? 'percent' : 'target';
    const baselinePrice = alertData.baselinePrice != null && Number.isFinite(Number(alertData.baselinePrice))
      ? Math.round(Number(alertData.baselinePrice))
      : currentPrice;
    let targetPrice = Number(alertData.targetPrice);
    if ((!Number.isFinite(targetPrice) || targetPrice <= 0) && dropPercent !== null && baselinePrice) {
      targetPrice = Math.max(1, Math.round(baselinePrice * (1 - dropPercent / 100)));
    }

    const entry = {
      id: prodId,
      productId: prodId,
      name: alertData.name || alertData.title || 'Product',
      currentPrice,
      targetPrice: Math.round(targetPrice),
      baselinePrice,
      dropPercent: alertMode === 'percent' ? dropPercent : null,
      alertMode,
      store: alertData.store || 'Retailer',
      image: alertData.image || '',
      buyUrl: alertData.buyUrl || '',
      createdAt: new Date().toISOString()
    };

    const existingIdx = alerts.findIndex(a => String(a.id || a.productId) === prodId);
    if (existingIdx !== -1) {
      alerts[existingIdx] = entry;
    } else {
      alerts.unshift(entry);
    }

    localStorage.setItem(GUEST_ALERTS_KEY, JSON.stringify(alerts));
    window.dispatchEvent(new CustomEvent('alerts-changed'));
    return true;
  },

  async removeAlert(productId) {
    if (!productId) return false;
    const token = AuthState.getToken();

    if (token) {
      try {
        await removePriceAlert(token, productId);
        window.dispatchEvent(new CustomEvent('alerts-changed'));
        return true;
      } catch (err) {
        console.error('Failed to remove alert from server:', err);
      }
    }

    let alerts = await this.getAlerts();
    alerts = alerts.filter(a => String(a.id || a.productId) !== String(productId));
    localStorage.setItem(GUEST_ALERTS_KEY, JSON.stringify(alerts));
    window.dispatchEvent(new CustomEvent('alerts-changed'));
    return true;
  },

  async hasAlert(productId) {
    if (!productId) return false;
    const alerts = await this.getAlerts();
    return alerts.some(a => String(a.id || a.productId) === String(productId));
  },

  /**
   * Merges any guest localStorage price alerts into the authenticated user's
   * account alerts on Sign In / Create Account without overwriting saved alerts.
   */
  async syncGuestToServer() {
    const token = AuthState.getToken();
    if (!token) return;
    let guestAlerts = [];
    try {
      const local = localStorage.getItem(GUEST_ALERTS_KEY);
      guestAlerts = local ? JSON.parse(local) : [];
      if (!Array.isArray(guestAlerts) || guestAlerts.length === 0) return;
    } catch {
      return;
    }

    try {
      const data = await fetchAlerts(token);
      const serverIds = new Set((data?.alerts || []).map(a => String(a.id || a.productId)));
      let syncedAny = false;
      const remaining = [];
      for (const alert of guestAlerts) {
        const pid = String(alert.productId || alert.id || '');
        const target = Number(alert.targetPrice);
        if (!pid || !Number.isFinite(target) || target <= 0 || serverIds.has(pid)) continue;
        try {
          await addPriceAlert(token, alert);
          syncedAny = true;
        } catch {
          remaining.push(alert);
        }
      }
      if (remaining.length > 0) {
        localStorage.setItem(GUEST_ALERTS_KEY, JSON.stringify(remaining));
      } else {
        localStorage.removeItem(GUEST_ALERTS_KEY);
      }
      if (syncedAny) {
        window.dispatchEvent(new CustomEvent('alerts-changed'));
      }
    } catch (err) {
      console.warn('Could not sync guest price alerts to server:', err);
    }
  }
};
