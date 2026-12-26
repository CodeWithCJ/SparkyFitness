/** An expected refusal, answered with its status and a code clients can read. */
export class SocialError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'SocialError';
  }
}

export const notFound = (what: string) =>
  new SocialError(404, 'SOCIAL_NOT_FOUND', `${what} not found`);
