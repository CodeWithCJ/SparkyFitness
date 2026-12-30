import express from 'express';
import { z } from 'zod';
import {
  ORIGINAL_SPARKY_CHAT,
  renameSparkyChatBodySchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import {
  createSparkyChat,
  deleteSparkyChat,
  listSparkyChats,
  renameSparkyChat,
} from '../../models/chatRepository.js';

/**
 * The signed-in person's own Sparky chats in the account they are working in.
 * Messages are read and sent through /api/chat with the chat's ID.
 */
const router = express.Router();

// codeql[js/missing-rate-limiting] makeIpRateLimit below limits requests per address; CodeQL only recognizes express-rate-limit.
router.use(authenticate);
// Every profile has an "original" chat, so an app names the profile it shows:
// a switch elsewhere or an ended share must not delete another one's.
router.use(onBehalfOfMiddleware);
router.use(makeIpRateLimit('sparky-chats', 300, 60_000));

/** The original chat has no ID; the repository takes null for it. */
const chatParamSchema = z.union([
  z.literal(ORIGINAL_SPARKY_CHAT).transform(() => null),
  z.uuid(),
]);

/**
 * @swagger
 * /v2/chats:
 *   get:
 *     summary: List the signed-in person's Sparky chats in the active profile
 *     description: Last used first. A chat without messages is left out. The original chat has a null id.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "{ chats: [{ id, title, last_message_at }] }"
 */
router.get('/', async (req, res, next) => {
  try {
    res.json({
      chats: await listSparkyChats(req.authenticatedUserId, req.userId),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/chats:
 *   post:
 *     summary: Create a Sparky chat to send a first message to
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       201:
 *         description: "{ id } to send as chatId"
 */
router.post('/', async (req, res, next) => {
  try {
    const id = await createSparkyChat(req.authenticatedUserId, req.userId);
    res.status(201).json({ id });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/chats/{id}:
 *   patch:
 *     summary: Rename a Sparky chat
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         description: The chat's ID, or "original" for the original chat.
 *         schema:
 *           type: string
 *       - in: header
 *         name: x-on-behalf-of-user-id
 *         description: The profile the app is showing. Refused when it is no longer shared.
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title]
 *             properties:
 *               title:
 *                 type: string
 *                 maxLength: 100
 *     responses:
 *       204:
 *         description: Renamed.
 *       400:
 *         description: Invalid chat or title.
 *       403:
 *         description: The named profile is not shared with you.
 *       404:
 *         description: Chat not found.
 */
router.patch('/:id', async (req, res, next) => {
  const id = chatParamSchema.safeParse(req.params.id);
  const body = renameSparkyChatBodySchema.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: 'Invalid chat or title.' });
    return;
  }
  try {
    const renamed = await renameSparkyChat(
      req.authenticatedUserId,
      req.userId,
      id.data,
      body.data.title
    );
    if (!renamed) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/chats/{id}:
 *   delete:
 *     summary: Delete a Sparky chat and its messages
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         description: The chat's ID, or "original" for the original chat.
 *         schema:
 *           type: string
 *       - in: header
 *         name: x-on-behalf-of-user-id
 *         description: The profile the app is showing. Refused when it is no longer shared.
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       204:
 *         description: Deleted.
 *       400:
 *         description: Invalid chat.
 *       403:
 *         description: The named profile is not shared with you.
 *       404:
 *         description: Chat not found.
 */
router.delete('/:id', async (req, res, next) => {
  const id = chatParamSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'Invalid chat.' });
    return;
  }
  try {
    const deleted = await deleteSparkyChat(
      req.authenticatedUserId,
      req.userId,
      id.data
    );
    if (!deleted) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
});

export default router;
