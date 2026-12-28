/** A diary entry chosen to go with a post. */
export interface SocialShareSource {
  kind: 'food' | 'meal' | 'session' | 'exercise' | 'day';
  id: string;
  label: string;
}
