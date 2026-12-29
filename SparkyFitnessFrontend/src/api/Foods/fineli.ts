import { createCatalogApi } from './catalog';

// Upload only: fineli.fi refuses automated downloads, so the server never
// fetches the file itself.
export const fineliApi = createCatalogApi('fineli');
