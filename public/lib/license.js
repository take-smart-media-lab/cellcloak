/**
 * CellCloak Pro License Manager (Web / Same-Origin Cloudflare Pages Proxy)
 *
 * - Calls same-origin /api/license/{validate,activate,deactivate} to avoid browser CORS blocks
 *   and keep CSP connect-src strictly 'self'.
 * - Zero secret API tokens in client code.
 * - Fail-closed status === 'granted', expiration check, and CellCloak-specific benefit_id lock
 *   BEFORE calling /activate so keys from other products never consume slots or unlock Pro.
 * - Bounded offline grace window (30 days) with 7-day revalidation & clock-skew protection.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'cellcloak_license_v1';

  function getDefaultConfig() {
    if (typeof module !== 'undefined' && module.exports) {
      return require('./config.js');
    }
    return root.CellCloakConfig || {};
  }

  function createLicenseManager(overrides) {
    const opts = overrides || {};
    const config = Object.assign({}, getDefaultConfig(), opts.config || {});
    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null);

    function hasConfiguredBenefits() {
      if (!Array.isArray(config.ALLOWED_BENEFIT_IDS) || config.ALLOWED_BENEFIT_IDS.length === 0) {
        return false;
      }
      return config.ALLOWED_BENEFIT_IDS.every(
        (id) => typeof id === 'string' && id.trim().length > 0 && !id.startsWith('REPLACE_WITH_')
      );
    }

    function extractBenefitId(json) {
      if (!json || typeof json !== 'object') return '';
      return json.benefit_id || (json.license_key && json.license_key.benefit_id) || '';
    }

    function extractLimitActivations(json) {
      if (!json || typeof json !== 'object') return undefined;
      if (json.limit_activations !== undefined) return json.limit_activations;
      if (json.license_key && json.license_key.limit_activations !== undefined) {
        return json.license_key.limit_activations;
      }
      return undefined;
    }

    function extractErrorText(json) {
      if (!json || typeof json !== 'object') return '';
      const parts = [];
      if (typeof json.detail === 'string') {
        parts.push(json.detail);
      } else if (Array.isArray(json.detail)) {
        for (const item of json.detail) {
          if (item && typeof item.msg === 'string') parts.push(item.msg);
        }
      }
      if (typeof json.error === 'string') parts.push(json.error);
      return parts.join(' ').trim();
    }

    function evaluateLicensePayload(json) {
      if (!json || typeof json !== 'object') {
        return { ok: false, reason: 'INVALID_KEY' };
      }
      if (json.valid === false) {
        return { ok: false, reason: 'INVALID_KEY' };
      }

      const status = json.status || (json.license_key && json.license_key.status);
      if (status !== 'granted') {
        return { ok: false, reason: 'INVALID_KEY' };
      }

      const expiresAt = json.expires_at || (json.license_key && json.license_key.expires_at);
      if (expiresAt && Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) <= Date.now()) {
        return { ok: false, reason: 'EXPIRED' };
      }

      // Fail-closed benefit lock: CellCloak MUST require configured CellCloak benefit UUID(s)
      if (!hasConfiguredBenefits()) {
        return { ok: false, reason: 'NOT_CONFIGURED' };
      }
      const bid = extractBenefitId(json);
      if (!bid || !config.ALLOWED_BENEFIT_IDS.includes(bid)) {
        return { ok: false, reason: 'WRONG_PRODUCT' };
      }

      return { ok: true };
    }

    async function postProxy(endpoint, body) {
      if (!fetchFn) {
        throw new Error('FETCH_UNAVAILABLE');
      }
      const apiBase = (config.API_BASE || '/api/license').replace(/\/+$/, '');
      const res = await fetchFn(`${apiBase}/${endpoint}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      let json = null;
      if (res.status !== 204) {
        try {
          json = await res.json();
        } catch (_e) {
          json = null;
        }
      }
      return { res, json };
    }

    function saveLicenseState(state) {
      if (storage) {
        try {
          storage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (_e) {
          // Ignore storage quota errors
        }
      }
      return state;
    }

    function getLicenseState() {
      const empty = { active: false, key: '', activationId: '', checkedAt: 0 };
      if (!storage) return empty;
      try {
        const raw = storage.getItem(STORAGE_KEY);
        if (!raw) return empty;
        const saved = JSON.parse(raw);
        if (!saved || typeof saved !== 'object') return empty;
        // Auto-clear stale demo state in production
        if (saved.demo && !config.ALLOW_LOCAL_DEMO_PRO) {
          return saveLicenseState(empty);
        }
        // Fail closed synchronously if Benefit IDs are not configured
        if (saved.active && !hasConfiguredBenefits()) {
          return empty;
        }
        const key = typeof saved.key === 'string' ? saved.key.trim() : '';
        const activationId = typeof saved.activationId === 'string' ? saved.activationId.trim() : '';
        const checkedAt = typeof saved.checkedAt === 'number' && Number.isFinite(saved.checkedAt) ? saved.checkedAt : 0;
        const now = Date.now();
        const maxGraceMs = config.MAX_OFFLINE_GRACE_MS || 30 * 24 * 60 * 60 * 1000;
        const maxFutureSkewMs = 24 * 60 * 60 * 1000;

        if (saved.active && !saved.demo) {
          // Empty key or non-positive checkedAt is never valid (prevents forged localStorage bypass)
          if (!key || checkedAt <= 0) {
            return saveLicenseState(empty);
          }
          // Future-dated timestamp (> +24h): deny Pro synchronously and force online revalidation
          if (checkedAt > now + maxFutureSkewMs) {
            return {
              active: false,
              demo: false,
              key,
              activationId,
              checkedAt,
              needsRevalidation: true,
            };
          }
          // Fail closed synchronously if offline grace expired
          if (now - checkedAt > maxGraceMs) {
            return saveLicenseState(empty);
          }
        }
        return {
          active: Boolean(saved.active),
          demo: Boolean(saved.demo),
          key,
          activationId,
          checkedAt,
        };
      } catch (_e) {
        return empty;
      }
    }

    async function activateLicense(rawKey) {
      const key = String(rawKey || '').trim();
      if (!key) {
        return { ok: false, error: 'EMPTY_KEY' };
      }

      if (!config.ORGANIZATION_ID || !hasConfiguredBenefits()) {
        return { ok: false, error: 'NOT_CONFIGURED' };
      }

      try {
        // Step 1: Pre-validate key & benefit_id BEFORE consuming an activation slot
        const pre = await postProxy('validate', {
          key,
          organization_id: config.ORGANIZATION_ID,
        });

        if (pre.json && pre.json.error === 'NOT_CONFIGURED') {
          return { ok: false, error: 'NOT_CONFIGURED' };
        }
        if (pre.res.status >= 500 || pre.res.status === 429) {
          return { ok: false, error: 'NETWORK_ERROR' };
        }
        if (!pre.res.ok) {
          const errCode = pre.json && pre.json.error;
          if (errCode === 'WRONG_PRODUCT' || errCode === 'NOT_CONFIGURED' || errCode === 'EXPIRED') {
            return { ok: false, error: errCode };
          }
          return { ok: false, error: 'INVALID_KEY' };
        }

        const verdict = evaluateLicensePayload(pre.json);
        if (!verdict.ok) {
          return { ok: false, error: verdict.reason };
        }

        // If Polar benefit explicitly reports limit_activations === null or 0 (unlimited / no activation slots),
        // pre-validation already verified status === 'granted' and benefit_id.
        const limitActivations = extractLimitActivations(pre.json);
        if (limitActivations === null || limitActivations === 0) {
          const state = {
            active: true,
            demo: false,
            key,
            activationId: '',
            checkedAt: Date.now(),
          };
          saveLicenseState(state);
          return { ok: true, state };
        }

        // Step 2: Activate one of the device slots
        const act = await postProxy('activate', {
          key,
          organization_id: config.ORGANIZATION_ID,
          label: 'CellCloak Web Browser',
        });

        if (act.json && act.json.error === 'NOT_CONFIGURED') {
          return { ok: false, error: 'NOT_CONFIGURED' };
        }
        if (act.res.status >= 500 || act.res.status === 429) {
          return { ok: false, error: 'NETWORK_ERROR' };
        }

        if (act.res.ok && act.json && act.json.id) {
          const state = {
            active: true,
            demo: false,
            key,
            activationId: act.json.id,
            checkedAt: Date.now(),
          };
          saveLicenseState(state);
          return { ok: true, state };
        }

        const errLower = extractErrorText(act.json).toLowerCase();
        if (
          errLower.includes('limit') &&
          !errLower.includes('not configured') &&
          !errLower.includes('does not have')
        ) {
          return { ok: false, error: 'ACTIVATION_LIMIT_REACHED' };
        }

        // Strictly fail-closed: only treat as no-limit benefit on Polar's exact unconfigured-limit messages (never on 403)
        if (
          (act.res.status === 400 || act.res.status === 422) &&
          (errLower.includes('does not have an activation limit') ||
            errLower.includes('activation limit is not configured') ||
            errLower.includes('activation not configured'))
        ) {
          const state = {
            active: true,
            demo: false,
            key,
            activationId: '',
            checkedAt: Date.now(),
          };
          saveLicenseState(state);
          return { ok: true, state };
        }

        if (act.json && (act.json.error === 'WRONG_PRODUCT' || act.json.error === 'EXPIRED')) {
          return { ok: false, error: act.json.error };
        }

        return { ok: false, error: 'INVALID_KEY' };
      } catch (_err) {
        return { ok: false, error: 'NETWORK_ERROR' };
      }
    }

    async function deactivateLicense() {
      const current = getLicenseState();
      let remoteDeactivated = true;
      const activationId = current.activationId || '';
      if ((current.active || current.needsRevalidation) && !current.demo && current.key && activationId && config.ORGANIZATION_ID) {
        try {
          const { res } = await postProxy('deactivate', {
            key: current.key,
            organization_id: config.ORGANIZATION_ID,
            activation_id: activationId,
          });
          remoteDeactivated = res.ok || res.status === 204 || res.status === 404;
        } catch (_e) {
          remoteDeactivated = false;
        }
        // Do NOT delete local activationId when remote deactivation fails, so the user can retry without losing a 3-device slot
        if (!remoteDeactivated) {
          return { ok: false, state: current, remoteDeactivated: false, error: 'NETWORK_ERROR' };
        }
      }
      const empty = { active: false, key: '', activationId: '', checkedAt: 0 };
      saveLicenseState(empty);
      return { ok: true, state: empty, remoteDeactivated: true };
    }

    async function refreshLicenseIfStale() {
      const current = getLicenseState();
      if ((!current.active && !current.needsRevalidation) || current.demo || !current.key || !config.ORGANIZATION_ID) {
        return current;
      }

      const revalidateMs = config.REVALIDATE_MS || 7 * 24 * 60 * 60 * 1000;
      const maxGraceMs = config.MAX_OFFLINE_GRACE_MS || 30 * 24 * 60 * 60 * 1000;
      const elapsed = Date.now() - (current.checkedAt || 0);
      // Require elapsed >= 0 and not flagged for forced revalidation
      if (!current.needsRevalidation && elapsed >= 0 && elapsed < revalidateMs) return current;

      try {
        const payload = {
          key: current.key,
          organization_id: config.ORGANIZATION_ID,
        };
        if (current.activationId) {
          payload.activation_id = current.activationId;
        }

        const { res, json } = await postProxy('validate', payload);
        if (res.ok) {
          const verdict = evaluateLicensePayload(json);
          if (verdict.ok) {
            const refreshed = {
              active: true,
              demo: false,
              key: current.key,
              activationId: current.activationId,
              checkedAt: Date.now(),
            };
            saveLicenseState(refreshed);
            return refreshed;
          }
          const revoked = { active: false, key: '', activationId: '', checkedAt: Date.now() };
          saveLicenseState(revoked);
          return revoked;
        }

        const isHardRevocation =
          res.status === 400 ||
          res.status === 404 ||
          res.status === 422 ||
          (res.status === 403 && json && (json.error === 'WRONG_PRODUCT' || json.error === 'EXPIRED'));
        if (isHardRevocation) {
          const revoked = { active: false, key: '', activationId: '', checkedAt: Date.now() };
          saveLicenseState(revoked);
          return revoked;
        }
      } catch (_e) {
        // Fall through to bounded offline grace window
      }

      if (current.needsRevalidation || elapsed > maxGraceMs || elapsed < 0) {
        const expiredGrace = { active: false, key: '', activationId: '', checkedAt: 0 };
        saveLicenseState(expiredGrace);
        return expiredGrace;
      }

      return current;
    }

    return {
      config,
      hasConfiguredBenefits,
      evaluateLicensePayload,
      getLicenseState,
      activateLicense,
      deactivateLicense,
      refreshLicenseIfStale,
    };
  }

  const defaultInstance = createLicenseManager();
  const api = Object.assign({ createLicenseManager }, defaultInstance);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakLicense = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
