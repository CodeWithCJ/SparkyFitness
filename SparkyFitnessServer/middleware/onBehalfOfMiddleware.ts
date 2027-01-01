import { canActForUser } from '../utils/actForUser.js';
import { noteAccountAccess } from '../services/accountEventService.js';
import { log } from '../config/logging.js';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const onBehalfOfMiddleware = async (req: any, res: any, next: any) => {
  // IDs are compared as text, and the database returns them in lower case.
  const onBehalfOfUserId = req.headers['x-on-behalf-of-user-id']?.toLowerCase();
  const authUserId = req.authenticatedUserId || req.userId;

  if (onBehalfOfUserId && authUserId) {
    // An explicit header for the authenticated user pins the request to that
    // owner even when the active-profile cookie points at another profile
    // (for example after a switch in another tab).
    if (authUserId === onBehalfOfUserId) {
      req.originalUserId = authUserId;
      req.userId = authUserId;
      return next();
    }
    try {
      const hasAccess = await canActForUser(onBehalfOfUserId, authUserId);
      if (hasAccess) {
        req.originalUserId = authUserId; // Store the actual authenticated user's ID
        req.userId = onBehalfOfUserId; // Set the userId to the one being acted on behalf of
        noteAccountAccess(onBehalfOfUserId, authUserId);
        log(
          'info',
          `User ${req.originalUserId} is acting on behalf of user ${req.userId}`
        );
      } else {
        log(
          'warn',
          `Unauthorized attempt: User ${authUserId} tried to act on behalf of user ${onBehalfOfUserId} without permission.`
        );
        return res.status(403).json({
          error:
            'Forbidden: You do not have permission to act on behalf of this user.',
        });
      }
    } catch (error) {
      log(
        'error',
        `Error in onBehalfOfMiddleware for user ${authUserId} acting on behalf of ${onBehalfOfUserId}:`,
        error
      );
      return res
        .status(500)
        .json({ error: 'Internal server error during profile switch.' });
    }
  }
  next();
};
export default onBehalfOfMiddleware;
