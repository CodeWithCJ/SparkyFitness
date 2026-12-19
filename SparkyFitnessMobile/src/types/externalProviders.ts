export interface ExternalProvider {
  id: string;
  provider_name: string;
  provider_type: string;
  is_active: boolean;
  categories?: string[];
  supports_barcode?: boolean;
  /** Connected: it holds an access token. Garmin and a few others need none. */
  has_token?: boolean;
  /** When the provider last synced; only sent for the caller's own providers. */
  last_sync_at?: string | null;
}
