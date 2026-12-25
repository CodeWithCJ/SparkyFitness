/** A diary entry chosen to go with a post. */
export interface SocialShareSource {
  kind: 'food' | 'meal' | 'session' | 'exercise';
  id: string;
  label: string;
}
