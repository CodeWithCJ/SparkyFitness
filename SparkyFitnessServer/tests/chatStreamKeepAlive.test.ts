import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
// @ts-expect-error supertest has no declarations in this package.
import request from 'supertest';
import { pipeUIMessageStreamToResponse } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import chatRoutes, { CHAT_STREAM_KEEP_ALIVE_MS } from '../routes/chatRoutes.js';
import { getChatTurnStatus } from '../models/chatRepository.js';
import chatService, { claimChatTurn } from '../services/chatService.js';
import { log } from '../config/logging.js';

// A chat turn can be silent for minutes while a slow tool runs (a meal
// estimate makes its own AI call); proxies drop a silent stream, so every
// chat stream must be written with the SDK's SSE keep-alive.

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    pipeUIMessageStreamToResponse: vi.fn(actual.pipeUIMessageStreamToResponse),
  };
});
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'owner';
    req.authenticatedUserId = 'owner';
    next();
  },
}));
vi.mock('../services/chatService.js', () => ({
  default: { processChatMessageStream: vi.fn() },
  claimChatTurn: vi.fn(),
  CHAT_REQUEST_TIMEOUT_MS: 300_000,
}));
vi.mock('../models/chatRepository.js', () => ({
  getChatTurnStatus: vi.fn(),
  cancelChatTurn: vi.fn(),
  markChatTurnFailed: vi.fn(),
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: vi.fn(async () => false),
}));
vi.mock('../services/voiceTranscriptionService.js', () => ({
  transcribeVoiceAudio: vi.fn(),
}));
vi.mock('../models/globalSettingsRepository.js', () => ({ default: {} }));
vi.mock('../models/externalProviderRepository.js', () => ({
  getChatMcpServerChoices: vi.fn(),
}));
vi.mock('../models/chatMcpPreferenceRepository.js', () => ({
  getChatMcpServerIds: vi.fn(),
  saveChatMcpServerChoice: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const app = express();
app.use(express.json());
app.use('/api/chat', chatRoutes);
app.use((_error: unknown, _req: Request, res: Response, _next: NextFunction) =>
  res.status(500).json({ error: 'Server error' })
);

const finishedStream = () =>
  new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'finish', finishReason: 'stop' });
      controller.close();
    },
  });

describe('chat stream keep-alive', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(chatService.processChatMessageStream).mockImplementation(
      async () => ({ stream: finishedStream() })
    );
  });

  it('sends a keep-alive at least every 15 s', () => {
    expect(CHAT_STREAM_KEEP_ALIVE_MS).toBeGreaterThan(0);
    expect(CHAT_STREAM_KEEP_ALIVE_MS).toBeLessThanOrEqual(15_000);
  });

  it('writes a plain chat stream with the keep-alive', async () => {
    const res = await request(app)
      .post('/api/chat/stream')
      .send({
        service_config_id: 'svc',
        messages: [{ role: 'user', content: 'half a chicken breast' }],
      });
    expect(res.status).toBe(200);
    expect(pipeUIMessageStreamToResponse).toHaveBeenCalledWith(
      expect.objectContaining({ keepAliveMs: CHAT_STREAM_KEEP_ALIVE_MS })
    );
  });

  // Unhandled, it stops the server: a chat can be deleted while it answers.
  it('logs an answer that could not be saved', async () => {
    const failed = new Error('chat deleted');
    vi.mocked(chatService.processChatMessageStream).mockResolvedValue({
      stream: new ReadableStream({
        pull(controller) {
          controller.error(failed);
        },
      }),
    });
    await request(app)
      .post('/api/chat/stream')
      .send({
        service_config_id: 'svc',
        messages: [{ role: 'user', content: 'half a chicken breast' }],
      });
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        'error',
        expect.any(String),
        'chat deleted'
      )
    );
  });

  it('writes a resumable turn with the keep-alive', async () => {
    vi.mocked(claimChatTurn).mockResolvedValue(true);
    vi.mocked(getChatTurnStatus).mockResolvedValue('pending');
    const res = await request(app)
      .post('/api/chat/stream')
      .send({
        turnId: '00000000-0000-4000-8000-0000000000aa',
        service_config_id: 'svc',
        messages: [{ role: 'user', content: 'half a chicken breast' }],
      });
    expect(res.status).toBe(200);
    expect(pipeUIMessageStreamToResponse).toHaveBeenCalledWith(
      expect.objectContaining({ keepAliveMs: CHAT_STREAM_KEEP_ALIVE_MS })
    );
  });
});
