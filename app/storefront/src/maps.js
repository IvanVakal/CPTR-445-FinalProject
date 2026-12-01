'use strict';
// Address suggestions for the checkout form (CR-011), from Azure Maps Geocode Autocomplete.
// The storefront calls Azure Maps with its managed identity; the browser only talks to /address/suggest,
// so no key or token is ever sent to the client. Results are cached to keep the transaction count low.
const URL_BASE = 'https://atlas.microsoft.com/geocode:autocomplete';
const API_VERSION = '2026-01-01';

function formatFeature(f) {
  const p = (f && f.properties) || {};
  const a = p.address || {};
  if (a.formattedAddress) return a.formattedAddress;
  if (p.formattedAddress) return p.formattedAddress;
  const parts = [a.addressLine, a.locality, [a.adminDistricts && a.adminDistricts[0] && (a.adminDistricts[0].shortName || a.adminDistricts[0].name), a.postalCode].filter(Boolean).join(' ')];
  return parts.filter(Boolean).join(', ');
}

function createAddressSuggest({ mapsClientId, credential, fetchImpl = fetch, country = 'US', max = 5 }) {
  const cache = new Map(); // normalized query -> { exp, list }
  return async function suggest(query) {
    const q = String(query).trim().replace(/\s+/g, ' ');
    const key = q.toLowerCase();
    const hit = cache.get(key);
    if (hit && hit.exp > Date.now()) return hit.list;
    const { token } = await credential.getToken('https://atlas.microsoft.com/.default');
    const params = new URLSearchParams({ 'api-version': API_VERSION, query: q, top: String(max), countryRegion: country, resultTypeGroups: 'Address' });
    const r = await fetchImpl(`${URL_BASE}?${params}`, {
      headers: { Authorization: `Bearer ${token}`, 'x-ms-client-id': mapsClientId },
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) {
      const err = new Error(`Azure Maps returned ${r.status}`);
      err.status = r.status;
      throw err;
    }
    const body = await r.json();
    const list = [...new Set((body.features || []).map(formatFeature).filter(Boolean))].slice(0, max);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, { exp: Date.now() + 10 * 60 * 1000, list });
    return list;
  };
}

module.exports = { createAddressSuggest, formatFeature };
