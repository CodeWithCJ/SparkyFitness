import { createCatalogApi } from './catalog';

// Download only: the server fetches the published tables itself, there is no
// file to upload.
export const matvaretabellenApi = createCatalogApi('matvaretabellen');
