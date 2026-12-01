'use strict';
const { createApp, log, VERSION } = require('./app');

function blobReader(account) {
  if (!account) return null;
  const { DefaultAzureCredential } = require('@azure/identity');
  const { BlobServiceClient } = require('@azure/storage-blob');
  // AZURE_CLIENT_ID selects the user-assigned managed identity; no storage keys are used (SEC-3).
  const container = new BlobServiceClient(`https://${account}.blob.core.windows.net`, new DefaultAzureCredential())
    .getContainerClient('static');
  const cache = new Map();
  return async (name) => {
    const hit = cache.get(name);
    if (hit && hit.exp > Date.now()) return hit.file;
    try {
      const blob = container.getBlobClient(name);
      const props = await blob.getProperties();
      const file = { body: await blob.downloadToBuffer(), contentType: props.contentType || 'application/octet-stream' };
      cache.set(name, { file, exp: Date.now() + 10 * 60 * 1000 });
      return file;
    } catch (e) {
      if (e.statusCode === 404) return null;
      throw e;
    }
  };
}

function mapsSuggest(mapsClientId) {
  if (!mapsClientId) return null; // local runs and the DR site: plain text field
  const { DefaultAzureCredential } = require('@azure/identity');
  const { createAddressSuggest } = require('./maps');
  return createAddressSuggest({ mapsClientId, credential: new DefaultAzureCredential() });
}

const app = createApp({
  apiBaseUrl: process.env.API_BASE_URL || 'http://localhost:7071/api',
  sessionSecret: process.env.SESSION_SECRET,
  staticReader: blobReader(process.env.STATIC_ACCOUNT),
  addressSuggest: mapsSuggest(process.env.MAPS_CLIENT_ID),
});
const port = Number(process.env.PORT || 3000);
app.listen(port, () => log('info', 'storefront started', { port, version: VERSION })); // AUT-7: version in logs
