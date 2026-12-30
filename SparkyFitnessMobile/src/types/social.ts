/** A diary entry chosen to go with a post. */
export interface SocialShareSource {
  kind: 'food' | 'meal' | 'session' | 'exercise' | 'day' | 'award';
  /** For an award `<badge>:<tier>`, or `level`. */
  id: string;
  label: string;
}
