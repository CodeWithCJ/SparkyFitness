import { requireSelfActor } from '../middleware/requireSelfMiddleware.js';
import {
  getChatMcpServers,
  updateChatMcpServers,
} from '../services/chatMcpService.js';
import express, { type Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
// @ts-expect-error multer does not ship TypeScript declarations in this package.
import multer from 'multer';
import { pipeUIMessageStreamToResponse } from 'ai';

// A chat turn can go quiet for minutes while a slow tool or model runs (a meal
// estimate makes its own AI call). Reverse proxies drop a stream that sends
// nothing for 60 s or so, and the app then shows "stream was reset". An SSE
// comment every 15 s keeps the connection busy; clients skip comment lines.
export const CHAT_STREAM_KEEP_ALIVE_MS = 15_000;
import { authenticate } from '../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../middleware/onBehalfOfMiddleware.js';
import { getClientIp } from '../utils/clientIp.js';
import { describeError } from '../utils/errors.js';
import { log } from '../config/logging.js';
import { v5 as uuidv5 } from 'uuid';
import { z } from 'zod';
import {
  ChatTurnStreams,
  chatTurnFailure,
} from '../services/chatTurnStreams.js';
import {
  cancelChatTurn,
  getChatTurnStatus,
  isOwnChat,
  markChatTurnFailed,
} from '../models/chatRepository.js';
import chatService, {
  CHAT_REQUEST_TIMEOUT_MS,
  claimChatTurn,
} from '../services/chatService.js';
import type { FoodOptionsErrorCategory } from '../services/chatService.js';
import { transcribeVoiceAudio } from '../services/voiceTranscriptionService.js';
import globalSettingsRepository from '../models/globalSettingsRepository.js';
import { resolveIsAdmin } from '../utils/adminCheck.js';
import {
  CoachChatError,
  getCoachChatContext,
} from '../services/coachChatContextService.js';
import { createResponseAbortSignal } from '../utils/responseAbortSignal.js';
import {
  assertOutboundUrlShapeAndLiteralAllowed,
  resolveAiNetworkPolicy,
  OutboundUrlBlockedError,
} from '../utils/outboundUrlPolicy.js';
import {
  chatApprovalCapabilitySchema,
  updateChatWriteModeRequestSchema,
  updateChatMcpServersRequestSchema,
  testAiServiceConnectionRequestSchema,
  listOpenCodeGoModelsRequestSchema,
  normalizeChatToolCategories,
  AI_REQUEST_TIMEOUT_MAX_SECONDS,
  AI_REQUEST_TIMEOUT_MIN_SECONDS,
  aiServiceSettingsMutatorSchema,
  MAX_VOICE_UPLOAD_BYTES,
  voiceAudioMimeTypeSchema,
  voiceTranscriptionRequestSchema,
} from '@workspace/shared';
import {
  getChatWriteMode,
  saveChatWriteMode,
} from '../models/chatWriteModeRepository.js';
const router = express.Router();
/**
 * @swagger
 * /chat/mcp-servers:
 *   get:
 *     summary: List available outside tool servers and the owner's choices
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Server IDs, names and enabled states only.
 *       403:
 *         description: Only available for your own account.
 *       500:
 *         description: Server error.
 *   put:
 *     summary: Change one outside tool server choice for the owner
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [server_id, enabled, send_user_id]
 *             properties:
 *               server_id:
 *                 type: string
 *                 format: uuid
 *               enabled:
 *                 type: boolean
 *               send_user_id:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Server IDs, names and enabled states only.
 *       409:
 *         description: Server changed or disappeared; returns the current list as in GET.
 *       400:
 *         description: Invalid server choices.
 *       403:
 *         description: Only available for your own account.
 *       500:
 *         description: Server error.
 */
router.get(
  '/mcp-servers',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      res.json(await getChatMcpServers(req.userId));
    } catch (error) {
      next(error);
    }
  }
);
router.put(
  '/mcp-servers',
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    const parsed = updateChatMcpServersRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid server choices.' });
      return;
    }
    try {
      const result = await updateChatMcpServers(req.userId, parsed.data);
      res.status(result.status).json(result.data);
    } catch (error) {
      next(error);
    }
  }
);

const writeModeRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});

// An app that waits for an answer asks every second or two, and a household may
// share one address. Sending has its own limit, so that this never uses it up.
const conversationLimit = {
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req: Request) => ipKeyGenerator(getClientIp(req)),
  // The apps show `error` to the person.
  message: { error: 'Too many requests. Please try again later.' },
};
const readRateLimiter = rateLimit(conversationLimit);
const sendRateLimiter = rateLimit(conversationLimit);

/**
 * @swagger
 * /chat/write-mode:
 *   get:
 *     summary: How Sparky chat may change the signed-in person's data
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "mode is always_allow (no asking), ask_for_edit_delete (ask before replacing or deleting), always_ask (before every change) or read_only."
 *       403:
 *         description: Only available for your own account.
 *   put:
 *     summary: Change how Sparky chat may change data
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [mode]
 *             properties:
 *               mode:
 *                 type: string
 *                 enum: [always_allow, ask_for_edit_delete, always_ask, read_only]
 *     responses:
 *       200:
 *         description: The saved mode.
 *       400:
 *         description: Invalid mode.
 *       403:
 *         description: Only available for your own account.
 */
router.get(
  '/write-mode',
  writeModeRateLimiter,
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    try {
      res.json({ mode: await getChatWriteMode(req.userId) });
    } catch (error) {
      next(error);
    }
  }
);
router.put(
  '/write-mode',
  writeModeRateLimiter,
  authenticate,
  requireSelfActor,
  async (req, res, next) => {
    const parsed = updateChatWriteModeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid mode.' });
      return;
    }
    try {
      await saveChatWriteMode(req.userId, parsed.data.mode);
      res.json({ mode: parsed.data.mode });
    } catch (error) {
      next(error);
    }
  }
);

const voiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_VOICE_UPLOAD_BYTES,
    files: 1,
    fields: 2,
    // Busboy emits partsLimit when reaching this count, including the final boundary.
    parts: 4,
    fieldSize: 1024,
  },
}).single('audio');

const receiveVoiceUpload: express.RequestHandler = (req, res, next) => {
  voiceUpload(req, res, (error: unknown) => {
    if (!error) return next();
    const tooLarge =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : 400).json({
      error: tooLarge
        ? 'Audio must be no larger than 10 MB.'
        : 'Invalid audio upload.',
    });
  });
};

/**
 * @swagger
 * /chat/transcribe:
 *   post:
 *     summary: Transcribe a short voice recording (maximum 10 MB)
 *     description: Audio stays in memory and is sent only to the selected voice provider. No chat message or diary entry is created.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [audio, service_config_id]
 *             properties:
 *               audio:
 *                 type: string
 *                 format: binary
 *               service_config_id:
 *                 type: string
 *                 format: uuid
 *               mime_type:
 *                 type: string
 *                 enum: [audio/mp4, audio/m4a, audio/aac, audio/mpeg, audio/wav, audio/webm, audio/ogg]
 *     responses:
 *       200:
 *         description: Transcribed text and model name
 *       400:
 *         description: Invalid upload or voice configuration
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Outbound network policy denied the request
 *       404:
 *         description: AI configuration is unavailable to the authenticated user
 *       413:
 *         description: Audio exceeds 10 MB
 *       502:
 *         description: Transcription provider failed or returned invalid output
 *       504:
 *         description: Transcription timed out
 */
router.post(
  '/transcribe',
  authenticate,
  receiveVoiceUpload,
  async (req, res, next) => {
    const uploadedFile = (
      req as typeof req & { file?: { buffer: Buffer; mimetype: string } }
    ).file;
    const parsed = voiceTranscriptionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'A valid service_config_id and audio MIME type are required.',
      });
    }
    if (!uploadedFile?.buffer.length) {
      return res.status(400).json({ error: 'An audio file is required.' });
    }
    const mimeType = voiceAudioMimeTypeSchema.safeParse(
      parsed.data.mime_type ?? uploadedFile.mimetype
    );
    if (!mimeType.success) {
      return res.status(400).json({ error: 'Unsupported audio format.' });
    }

    const { signal, cleanup } = createResponseAbortSignal(res);
    try {
      const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
      const result = await transcribeVoiceAudio({
        audio: uploadedFile.buffer,
        mimeType: mimeType.data,
        serviceConfigId: parsed.data.service_config_id,
        // AI credentials belong to the actor, never to a switched family member.
        userId: req.authenticatedUserId,
        isAdmin,
        signal,
      });
      return res.status(200).json(result);
    } catch (error) {
      next(error);
    } finally {
      cleanup();
    }
  }
);

/**
 * @swagger
 * /chat:
 *   post:
 *     summary: Process a chat message or save AI service settings
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     role:
 *                       type: string
 *                       enum: [user, assistant, system]
 *                     content:
 *                       type: string
 *               service_config_id:
 *                 type: string
 *                 format: uuid
 *               chatId:
 *                 type: string
 *                 format: uuid
 *                 description: The chat to save to; leave out for the original chat.
 *               action:
 *                 type: string
 *                 enum: [save_ai_service_settings]
 *               service_data:
 *                 type: object
 *     responses:
 *       200:
 *         description: Successful response from the AI service or confirmation of settings save.
 *       400:
 *         description: Bad request.
 *       404:
 *         description: Not found.
 *       500:
 *         description: Server error.
 */
router.post('/', authenticate, async (req, res, next) => {
  const { messages, service_config_id, action, service_data } = req.body;
  // Optional runtime tool-category selection from the client; normalized to
  // known slugs (unknown/empty -> undefined so the service falls back to the
  // per-service profile default rather than loading zero tools).
  const toolCategories = normalizeChatToolCategories(req.body?.toolCategories);
  const coachId = coachIdFrom(req.body?.coachId);
  if (!coachId.success) {
    return res.status(400).json({ error: 'Invalid coach.' });
  }
  try {
    if (action === 'save_ai_service_settings') {
      // Check if user AI config is allowed
      const isAllowed = await globalSettingsRepository.isUserAiConfigAllowed();
      if (!isAllowed) {
        return res.status(403).json({
          error:
            'Per-user AI service configuration is disabled. Please use the global AI service settings configured by your administrator.',
        });
      }
      // Only allow user-specific settings (not public)
      if (service_data && service_data.is_public) {
        return res.status(403).json({
          error:
            'Only administrators can create or modify global AI service settings.',
        });
      }
      // Validate required fields before hitting the database
      if (!service_data) {
        return res.status(400).json({ error: 'service_data is required.' });
      }
      if (
        !aiServiceSettingsMutatorSchema.shape.reasoning_effort.safeParse(
          service_data.reasoning_effort
        ).success
      ) {
        return res.status(400).json({ error: 'Invalid reasoning effort.' });
      }
      if (
        service_data.request_timeout_seconds !== undefined &&
        !aiServiceSettingsMutatorSchema.shape.request_timeout_seconds.safeParse(
          service_data.request_timeout_seconds
        ).success
      ) {
        return res.status(400).json({
          error: `Request timeout must be a whole number of seconds from ${AI_REQUEST_TIMEOUT_MIN_SECONDS} to ${AI_REQUEST_TIMEOUT_MAX_SECONDS}.`,
        });
      }
      // service_type and service_name are only required when creating a new record (no id)
      if (!service_data.id) {
        if (!service_data.service_type) {
          return res
            .status(400)
            .json({ error: 'service_data.service_type is required.' });
        }
        if (!service_data.service_name) {
          return res
            .status(400)
            .json({ error: 'service_data.service_name is required.' });
        }
      }
      // SSRF guard: a non-admin must not be able to point the server's outbound
      // AI request at a private/internal address (localhost, RFC1918, link-local,
      // cloud metadata). The admin is the trusted operator, so their own
      // self-hosted URLs (e.g. local Ollama) are allowed; an operator who wants
      // regular users to reach a shared private AI service opts in explicitly,
      // either with the admin `allow_private_network_ai` toggle or
      // ALLOW_PRIVATE_NETWORK_AI=true.
      if (service_data.custom_url) {
        const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
        const networkPolicy = await resolveAiNetworkPolicy(
          { source: 'user' },
          isAdmin
        );
        try {
          assertOutboundUrlShapeAndLiteralAllowed(
            service_data.custom_url,
            networkPolicy
          );
        } catch (error) {
          // Policy denials (private/internal address) are 403; a URL fetch could
          // never use (malformed, wrong scheme, credentials) is a plain 400.
          return res
            .status(error instanceof OutboundUrlBlockedError ? 403 : 400)
            .json({
              error:
                error instanceof Error
                  ? error.message
                  : 'Custom AI service URLs must be public http(s) endpoints. Private or internal addresses are not allowed.',
            });
        }
      }
      const result = await chatService.handleAiServiceSettings(
        action,
        service_data,

        req.userId
      );
      return res.status(200).json(result);
    }
    const chat = await chatIdFor(req, res, req.body?.chatId, coachId.data);
    if (!chat) return;
    const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
    const {
      content,
      action: actionType,
      executedTools,
    } = await chatService.processChatMessage(
      messages,
      service_config_id,
      req.userId,
      req.authenticatedUserId,
      isAdmin,
      toolCategories,
      typeof req.body?.conversationId === 'string'
        ? req.body.conversationId
        : undefined,
      coachId.data,
      chat.chatId
    );
    return res.status(200).json({ content, action: actionType, executedTools });
  } catch (error) {
    if (error instanceof CoachChatError) {
      return res.status(400).json({ error: error.message });
    }
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('Invalid messages format') ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('No valid content')
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(400).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('AI service configuration ID is missing')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('AI service setting not found') ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('API key missing')
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('Image analysis is not supported') ||
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('Unsupported service type')
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(400).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('AI service API call error')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      const statusCodeMatch = error.message.match(
        /AI service API call error: (\d+) -/
      );
      const statusCode = statusCodeMatch
        ? parseInt(statusCodeMatch[1], 10)
        : 500;
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(statusCode).json({ error: error.message });
    }
    next(error);
  }
});
// The coach whose thread a request is about; absent for the main Sparky chat.
// Messages hold the ID as text, in lower case.
const coachIdSchema = z.uuid().toLowerCase().optional();
const coachIdFrom = (value: unknown) => coachIdSchema.safeParse(value);

// The chat a request names; absent for the original chat. Answers the request
// itself and returns null when the chat cannot be used.
const chatIdSchema = z.uuid().toLowerCase().optional();
async function chatIdFor(
  req: express.Request,
  res: express.Response,
  value: unknown,
  coachId?: string
): Promise<{ chatId?: string } | null> {
  const parsed = chatIdSchema.safeParse(value);
  if (!parsed.success || (parsed.data && coachId)) {
    res.status(400).json({ error: 'Invalid chat.' });
    return null;
  }
  const chatId = parsed.data;
  if (
    chatId &&
    !(await isOwnChat(chatId, req.authenticatedUserId, req.userId))
  ) {
    res.status(404).json({ error: 'Chat not found.' });
    return null;
  }
  return { chatId };
}

const chatTurns = new ChatTurnStreams();
const turnParams = z.object({ turnId: z.uuid() });
// The converter reads both SDK parts and legacy array-form content.
const turnMessageParts = z.array(
  z.looseObject({
    type: z.string(),
    text: z.string().nullish(),
    content: z.string().nullish(),
    image: z.string().nullish(),
    image_url: z.looseObject({ url: z.string().nullish() }).nullish(),
    url: z.string().nullish(),
    mimeType: z.string().nullish(),
    mediaType: z.string().nullish(),
    state: z.string().nullish(),
    errorText: z.string().nullish(),
    approval: z
      .looseObject({
        id: z.string().optional(),
        approved: z.boolean().optional(),
        reason: z.string().nullish(),
      })
      .nullish(),
  })
);
const turnRequest = turnParams
  .extend({
    service_config_id: z.string().min(1),
    approvals: z.boolean().optional(),
    messages: z.array(
      z.object({
        role: z.string(),
        id: z.string().optional(),
        parts: turnMessageParts.optional(),
        content: z.union([z.string(), turnMessageParts]).nullish(),
      })
    ),
  })
  .refine(({ messages, approvals }) => {
    const last = messages.at(-1);
    return (
      last?.role === 'user' ||
      (approvals &&
        last?.role === 'assistant' &&
        z.uuid().safeParse(last.id).success &&
        last.parts?.some((part) => part.state === 'approval-responded'))
    );
  });

function turnRowId(actor: string, account: string, turnId: string) {
  return uuidv5(JSON.stringify([actor, account]), turnId);
}

async function sendChatTurn(
  res: express.Response,
  key: string,
  actor: string,
  replay: Awaited<ReturnType<ChatTurnStreams['open']>>
) {
  let durable: Awaited<ReturnType<typeof getChatTurnStatus>>;
  try {
    durable = await getChatTurnStatus(key, actor, CHAT_REQUEST_TIMEOUT_MS);
  } finally {
    // A remote Stop can win while open() is waiting for producer setup.
    // Release the unused subscription on terminal status or a failed lookup.
    if (
      replay instanceof ReadableStream &&
      durable !== 'pending' &&
      durable !== 'gone'
    ) {
      await replay.cancel().catch(() => {});
    }
  }
  if (
    replay instanceof ReadableStream &&
    (durable === 'pending' || durable === 'gone')
  ) {
    // A completed checkpoint ('gone') can still have a local replay.
    res.set('X-Accel-Buffering', 'no');
    return pipeUIMessageStreamToResponse({
      response: res,
      stream: replay,
      keepAliveMs: CHAT_STREAM_KEEP_ALIVE_MS,
    });
  }
  // A slow claim may still be pending when local setup has timed out.
  const status =
    (!durable || durable === 'pending') &&
    replay &&
    typeof replay === 'object' &&
    'error' in replay
      ? replay
      : durable;
  if (!status && replay === 'capacity') {
    return res
      .set('Retry-After', '2')
      .status(429)
      .json({ error: 'Too many active chat turns.' });
  }
  if (status === 'cancelled') return res.status(410).json({ cancelled: true });
  if (status && typeof status === 'object' && 'error' in status) {
    return res.status(422).json({ error: status.error });
  }
  if (status === 'pending') {
    // The second header tells this from the 503 of a proxy or a maintenance page.
    return res
      .set({ 'Retry-After': '2', 'X-Turn-State': 'pending' })
      .sendStatus(503);
  }
  if (status === 'gone') return res.sendStatus(410);
  return res.sendStatus(404);
}

// These take the profile the thread belongs to from the app, if it names one:
// after a switch in another tab the session's own would be the wrong one.
router.get(
  '/turns/:turnId/stream',
  readRateLimiter,
  authenticate,
  onBehalfOfMiddleware,
  async (req, res) => {
    const parsed = turnParams.safeParse(req.params);
    if (!parsed.success) return res.sendStatus(400);
    const { turnId } = parsed.data;
    const key = turnRowId(req.authenticatedUserId, req.userId, turnId);
    const replay = await chatTurns.open(key, req.authenticatedUserId);
    return sendChatTurn(res, key, req.authenticatedUserId, replay);
  }
);

router.post(
  '/turns/:turnId/stop',
  sendRateLimiter,
  authenticate,
  onBehalfOfMiddleware,
  async (req, res) => {
    const parsed = turnParams.safeParse(req.params);
    if (!parsed.success) return res.sendStatus(400);
    const actor = req.authenticatedUserId;
    const { turnId } = parsed.data;
    const key = turnRowId(actor, req.userId, turnId);
    await cancelChatTurn(key, actor, req.userId, turnId);
    chatTurns.stop(key);
    return res.sendStatus(204);
  }
);

/**
 * @swagger
 * /chat/stream:
 *   post:
 *     summary: Send a chat message and stream the answer
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [messages, service_config_id]
 *             properties:
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *               service_config_id:
 *                 type: string
 *                 format: uuid
 *               chatId:
 *                 type: string
 *                 format: uuid
 *                 description: The chat to save to; leave out for the original chat. Not with coachId.
 *               coachId:
 *                 type: string
 *                 format: uuid
 *               conversationId:
 *                 type: string
 *               turnId:
 *                 type: string
 *                 format: uuid
 *                 description: Lets the answer be picked up again after a dropped connection. The last message must then be the prompt or an answered approval.
 *               approvals:
 *                 type: boolean
 *                 description: Whether the app can show approval cards.
 *               toolCategories:
 *                 type: array
 *                 description: Limits the tools to these categories; leave out to let the server choose.
 *                 items:
 *                   type: string
 *                   enum: [food, exercise, checkin, goals, reports, coaching, vision, profile, medications]
 *     responses:
 *       200:
 *         description: The answer, as an event stream.
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 *       400:
 *         description: Invalid chat, coach, approval setting or turn.
 *       404:
 *         description: Chat or turn not found.
 *       410:
 *         description: The turn was stopped, or its answer is already saved.
 *       422:
 *         description: The turn failed.
 *       429:
 *         description: Too many active turns; try again after Retry-After.
 *       500:
 *         description: Server error.
 *       503:
 *         description: With X-Turn-State pending, the turn is still running; try again after Retry-After.
 */
router.post(
  '/stream',
  sendRateLimiter,
  authenticate,
  onBehalfOfMiddleware,
  async (req, res, next) => {
    const { messages, service_config_id, turnId } = req.body;
    const toolCategories = normalizeChatToolCategories(
      req.body?.toolCategories
    );
    const capability = chatApprovalCapabilitySchema.safeParse(req.body);
    if (!capability.success)
      return res.status(400).json({ error: 'Invalid approval capability.' });
    const coachId = coachIdFrom(req.body?.coachId);
    if (!coachId.success) {
      return res.status(400).json({ error: 'Invalid coach.' });
    }
    const conversationId =
      typeof req.body.conversationId === 'string'
        ? req.body.conversationId
        : undefined;
    if (turnId !== undefined && !turnRequest.safeParse(req.body).success) {
      return res.status(400).json({
        error:
          'A resumable turn requires a UUID, a prompt or approval response, and a service configuration.',
      });
    }
    try {
      // Refuse a chat or coach that is not the person's before a turn is claimed.
      const chat = await chatIdFor(req, res, req.body.chatId, coachId.data);
      if (!chat) return;
      if (coachId.data) {
        await getCoachChatContext(
          req.userId,
          req.authenticatedUserId,
          coachId.data
        );
      }
      const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
      const generate = (signal?: AbortSignal, key?: string) =>
        chatService.processChatMessageStream(
          messages,
          service_config_id,
          req.userId,
          req.authenticatedUserId,
          isAdmin,
          toolCategories,
          conversationId,
          capability.data.approvals,
          turnId,
          signal,
          key,
          coachId.data,
          chat.chatId
        );
      if (turnId) {
        const key = turnRowId(req.authenticatedUserId, req.userId, turnId);
        let claimed = false;
        const fail = async (message: string) => {
          if (!claimed) return;
          if (await markChatTurnFailed(key, req.authenticatedUserId, message))
            return { error: message };
          // A guarded write can lose to Stop or to the approval settlement.
          const state = await getChatTurnStatus(
            key,
            req.authenticatedUserId,
            CHAT_REQUEST_TIMEOUT_MS
          );
          return state === 'cancelled' || typeof state === 'object'
            ? state
            : undefined;
        };
        const replay = await chatTurns.open(key, req.authenticatedUserId, {
          timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
          fail,
          start: async (signal, deadline) => {
            claimed = await claimChatTurn(
              key,
              turnId,
              messages.at(-1),
              req.authenticatedUserId,
              req.userId,
              conversationId,
              deadline,
              coachId.data,
              chat.chatId
            );
            if (!claimed) return null;
            if (signal.aborted) {
              // A slow database claim may return after the deadline.
              await fail(chatTurnFailure(signal));
              return null;
            }
            const { stream } = await generate(signal, key);
            if (signal.aborted) {
              await stream.cancel(signal.reason);
              return null;
            }
            return stream;
          },
        });
        return sendChatTurn(res, key, req.authenticatedUserId, replay);
      }
      const { stream } = await generate();
      // Unhandled, a failed save (the chat was deleted) would stop the server.
      pipeUIMessageStreamToResponse({
        response: res,
        stream,
        keepAliveMs: CHAT_STREAM_KEEP_ALIVE_MS,
      }).catch((error: unknown) =>
        log('error', 'Could not finish a chat answer:', describeError(error))
      );
    } catch (error) {
      if (error instanceof CoachChatError) {
        return res.status(400).json({ error: error.message });
      }
      // The chat was deleted after chatIdFor checked it.
      if (
        (error as { constraint?: unknown } | null)?.constraint ===
        'sparky_chat_history_chat_fkey'
      ) {
        return res.status(404).json({ error: 'Chat not found.' });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/clear-old-history:
 *   post:
 *     summary: Clear old chat history for the authenticated user
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Confirmation of successful clearing.
 *       500:
 *         description: Server error.
 */
router.post('/clear-old-history', authenticate, async (req, res, next) => {
  try {
    const result = await chatService.clearOldChatHistory(
      req.authenticatedUserId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /chat/ai-service-settings:
 *   get:
 *     summary: Retrieve AI service settings for the authenticated user
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: List of AI service settings.
 *       403:
 *         description: Forbidden.
 *       500:
 *         description: Server error.
 */
router.get('/ai-service-settings', authenticate, async (req, res, next) => {
  try {
    const settings = await chatService.getAiServiceSettings(
      req.userId,

      req.userId
    );
    // If user AI config is disabled, only return global settings
    const isAllowed = await globalSettingsRepository.isUserAiConfigAllowed();
    if (!isAllowed) {
      const publicOnly = settings.filter((s) => s.is_public);
      return res.status(200).json(publicOnly);
    }
    res.status(200).json(settings);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /chat/ai-service-settings/active:
 *   get:
 *     summary: Retrieve the active AI service setting for the authenticated user
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Active AI service setting.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Not found.
 *       500:
 *         description: Server error.
 */
router.get(
  '/ai-service-settings/active',
  authenticate,
  async (req, res, next) => {
    try {
      const setting = await chatService.getActiveAiServiceSetting(
        req.userId,

        req.userId
      );
      res.status(200).json(setting);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message === 'No active AI service setting found for this user.'
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/ai-service-settings/test:
 *   post:
 *     summary: Test an AI service connection with a minimal live completion
 *     description: >
 *       Runs a minimal completion against the supplied provider config without
 *       persisting anything. Returns HTTP 200 for both pass (`ok: true`) and
 *       provider failure (`ok: false`, with a `category`), so the client can show
 *       a friendly, category-specific message instead of a generic API error.
 *       On edit, a blank `api_key` falls back to the stored encrypted key.
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [service_type]
 *             properties:
 *               id:
 *                 type: string
 *                 format: uuid
 *               service_type:
 *                 type: string
 *               api_key:
 *                 type: string
 *               custom_url:
 *                 type: string
 *               model_name:
 *                 type: string
 *     responses:
 *       200:
 *         description: Test result (pass or provider failure).
 *       400:
 *         description: Bad request (malformed body or missing required model).
 *       403:
 *         description: Forbidden (per-user AI config disabled, or non-admin testing a global service).
 *       500:
 *         description: Server error.
 */
router.post(
  '/ai-service-settings/test',
  authenticate,
  async (req, res, next) => {
    const parsed = testAiServiceConnectionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'Invalid test connection request.' });
    }
    try {
      // Gate #1 (per-user-AI-config): a test fires an outbound provider call, so
      // it must respect the same admin policy as the save path — non-admins are
      // rejected unless per-user AI config is enabled. Admins always pass.
      const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
      if (
        !isAdmin &&
        !(await globalSettingsRepository.isUserAiConfigAllowed())
      ) {
        return res.status(403).json({
          error:
            'Per-user AI service configuration is disabled. Please use the global AI service settings configured by your administrator.',
        });
      }
      // Gates #2 (global-key) and #3 (provider-mismatch) live in the service.
      const result = await chatService.testAiServiceConnection(
        parsed.data,
        req.userId,
        isAdmin
      );
      return res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @swagger
 * /chat/ai-service-settings/opencode-go/models:
 *   post:
 *     summary: List models available to an OpenCode Go API key
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               id:
 *                 type: string
 *                 format: uuid
 *               api_key:
 *                 type: string
 *     responses:
 *       200:
 *         description: OpenCode Go model IDs.
 *       400:
 *         description: Invalid request or missing API key.
 *       403:
 *         description: Per-user AI configuration is disabled or a global key is protected.
 *       502:
 *         description: OpenCode Go models endpoint failed.
 */
router.post(
  '/ai-service-settings/opencode-go/models',
  authenticate,
  async (req, res, next) => {
    const parsed = listOpenCodeGoModelsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'Invalid OpenCode Go model request.' });
    }
    try {
      const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
      if (
        !isAdmin &&
        !(await globalSettingsRepository.isUserAiConfigAllowed())
      ) {
        return res.status(403).json({
          error:
            'Per-user AI service configuration is disabled. Please contact your administrator.',
        });
      }
      const result = await chatService.listOpenCodeGoModels(
        parsed.data,
        req.userId,
        isAdmin
      );
      return res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/ai-service-settings/{id}:
 *   delete:
 *     summary: Delete an AI service setting
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *     responses:
 *       200:
 *         description: Confirmation of successful deletion.
 *       400:
 *         description: Bad request.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Not found.
 *       500:
 *         description: Server error.
 */
router.delete(
  '/ai-service-settings/:id',
  authenticate,
  async (req, res, next) => {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'AI Service ID is required.' });
    }
    try {
      // Check if user AI config is allowed
      const isAllowed = await globalSettingsRepository.isUserAiConfigAllowed();
      if (!isAllowed) {
        return res.status(403).json({
          error:
            'Per-user AI service configuration is disabled. Please use the global AI service settings configured by your administrator.',
        });
      }
      // Verify the setting is user-specific (not global) before deletion
      const settings = await chatService.getAiServiceSettings(
        req.userId,

        req.userId
      );
      const setting = settings.find((s) => s.id === id);
      if (setting && setting.is_public) {
        return res.status(403).json({
          error: 'Only administrators can delete global AI service settings.',
        });
      }

      const result = await chatService.deleteAiServiceSetting(req.userId, id);
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'AI service setting not found.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/sparky-chat-history:
 *   get:
 *     summary: Retrieve the authenticated user's Sparky chat history in the active profile
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: chatId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The chat to read; leave out for the original chat.
 *     responses:
 *       200:
 *         description: Chat history.
 *       400:
 *         description: Invalid chat or coach.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Chat not found.
 *       500:
 *         description: Server error.
 */
router.get(
  '/sparky-chat-history',
  readRateLimiter,
  authenticate,
  onBehalfOfMiddleware,
  async (req, res, next) => {
    try {
      // The signed-in person's conversation in the account they are working in.
      const coachId = coachIdFrom(req.query.coachId);
      if (!coachId.success) {
        return res.status(400).json({ error: 'Invalid coach.' });
      }
      if (coachId.data && req.userId !== req.authenticatedUserId) {
        return res
          .status(403)
          .json({ error: 'Coaches are only for the account owner.' });
      }
      const chat = await chatIdFor(req, res, req.query.chatId, coachId.data);
      if (!chat) return;
      const history = await chatService.getSparkyChatHistory(
        req.authenticatedUserId,
        req.userId,
        coachId.data ?? null,
        chat.chatId
      );
      res.status(200).json(history);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/sparky-chat-history/entry/{id}:
 *   get:
 *     summary: Retrieve a single Sparky chat history entry
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Chat history entry.
 *       400:
 *         description: Bad request.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Not found.
 *       500:
 *         description: Server error.
 */
router.get(
  '/sparky-chat-history/entry/:id',
  authenticate,
  async (req, res, next) => {
    const { id } = req.params;
    if (!id) {
      return res
        .status(400)
        .json({ error: 'Chat History Entry ID is required.' });
    }
    try {
      const entry = await chatService.getSparkyChatHistoryEntry(
        req.authenticatedUserId,
        id
      );
      res.status(200).json(entry);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'Chat history entry not found.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/sparky-chat-history/{id}:
 *   put:
 *     summary: Update a Sparky chat history entry
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Updated chat history entry.
 *       400:
 *         description: Bad request.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Not found.
 *       500:
 *         description: Server error.
 */
router.put('/sparky-chat-history/:id', authenticate, async (req, res, next) => {
  const { id } = req.params;
  const updateData = req.body;
  if (!id) {
    return res
      .status(400)
      .json({ error: 'Chat History Entry ID is required.' });
  }
  try {
    const updatedEntry = await chatService.updateSparkyChatHistoryEntry(
      req.authenticatedUserId,
      id,
      updateData
    );
    res.status(200).json(updatedEntry);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    if (
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error.message.startsWith('Chat history entry not found')
    ) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /chat/sparky-chat-history/{id}:
 *   delete:
 *     summary: Delete a Sparky chat history entry
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Confirmation of successful deletion.
 *       400:
 *         description: Bad request.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: Not found.
 *       500:
 *         description: Server error.
 */
router.delete(
  '/sparky-chat-history/:id',
  authenticate,
  async (req, res, next) => {
    const { id } = req.params;
    if (!id) {
      return res
        .status(400)
        .json({ error: 'Chat History Entry ID is required.' });
    }
    try {
      const result = await chatService.deleteSparkyChatHistoryEntry(
        req.authenticatedUserId,
        id
      );
      res.status(200).json(result);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      if (
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message.startsWith('Chat history entry not found')
      ) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /chat/clear-all-history:
 *   post:
 *     summary: Clear the authenticated user's Sparky chat history in the active profile
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Confirmation of successful clearing.
 *       403:
 *         description: Forbidden.
 *       500:
 *         description: Server error.
 */
router.post('/clear-all-history', authenticate, async (req, res, next) => {
  try {
    const result = await chatService.clearAllSparkyChatHistory(
      req.authenticatedUserId,
      req.userId
    );
    res.status(200).json(result);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /chat/save-history:
 *   post:
 *     summary: Save a Sparky chat history entry
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               content:
 *                 type: string
 *               messageType:
 *                 type: string
 *               metadata:
 *                 type: object
 *     responses:
 *       201:
 *         description: Confirmation of successful saving.
 *       400:
 *         description: Bad request.
 *       403:
 *         description: Forbidden.
 *       500:
 *         description: Server error.
 */
router.post('/save-history', authenticate, async (req, res, next) => {
  const { content, messageType, metadata } = req.body;
  if (!content || !messageType) {
    return res
      .status(400)
      .json({ error: 'Content and message type are required.' });
  }
  try {
    const result = await chatService.saveSparkyChatHistory(
      req.authenticatedUserId,
      {
        user_id: req.authenticatedUserId,
        content,
        messageType,
        metadata,
      },
      req.userId
    );
    res.status(201).json(result);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /chat/food-options:
 *   post:
 *     summary: Generate food options for a given food name and unit
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               foodName:
 *                 type: string
 *               unit:
 *                 type: string
 *               service_config_id:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       200:
 *         description: Raw AI JSON text containing the generated food options, returned as a string in `content`.
 *       400:
 *         description: Missing service_config_id.
 *       404:
 *         description: No AI service configured, or its API key / custom URL is missing.
 *       422:
 *         description: AI response unusable (refused, truncated, empty, invalid JSON, or unsupported provider).
 *       500:
 *         description: Server error.
 *       502:
 *         description: Upstream AI service error.
 *       504:
 *         description: AI service timed out.
 */
// Unlike scan-label (422), api_key_missing/custom_url_missing/no_ai_configured
// map to 404 here to preserve this endpoint's legacy semantics.
const FOOD_OPTIONS_ERROR_HTTP_STATUS: Record<FoodOptionsErrorCategory, number> =
  {
    no_ai_configured: 404,
    api_key_missing: 404,
    custom_url_missing: 404,
    private_network_forbidden: 403,
    unsupported_provider: 422,
    unsupported_media: 422, // unreachable (no images sent); required for exhaustiveness
    image_too_large: 422, // unreachable (no images sent); required for exhaustiveness
    refused: 422,
    truncated: 422,
    no_content: 422,
    parse_error: 422,
    upstream_error: 502,
    timeout: 504,
  };

router.post('/food-options', authenticate, async (req, res, next) => {
  const { foodName, unit, service_config_id } = req.body;
  if (!service_config_id) {
    return res
      .status(400)
      .json({ error: 'AI service configuration ID is required.' });
  }
  try {
    const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
    const result = await chatService.processFoodOptionsRequest(
      foodName,
      unit,

      req.userId,
      service_config_id,
      isAdmin
    );
    if (!result.success) {
      const status = FOOD_OPTIONS_ERROR_HTTP_STATUS[result.category] ?? 500;
      return res.status(status).json({ error: result.error });
    }
    return res.status(200).json({ content: result.content });
  } catch (error) {
    next(error);
  }
});
export default router;
