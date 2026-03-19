/**
 * Unit tests for ChatPanel.
 *
 * Strategy
 * --------
 * The vscode module is replaced by our hand-rolled mock so tests run in plain
 * Node.js without a real VS Code host.  The Anthropic SDK is replaced with a
 * jest mock so no real HTTP requests are made.
 *
 * To reach private methods we cast ChatPanel instances to `any`.
 */

import * as vscode from 'vscode';
import { mockPanel, mockWebview, resetMocks } from './__mocks__/vscode';

jest.mock('vscode');

// ── Anthropic SDK mock ──────────────────────────────────────────────────────
const mockStream = {
  [Symbol.asyncIterator]: jest.fn(),
};
const mockMessagesStream = jest.fn().mockReturnValue(mockStream);
const MockAnthropic = jest.fn().mockImplementation(() => ({
  messages: { stream: mockMessagesStream },
}));
jest.mock('@anthropic-ai/sdk', () => ({ __esModule: true, default: MockAnthropic }));

// ── Import after mocks are set up ───────────────────────────────────────────
import { ChatPanel } from './chatPanel';

// ── Helpers ─────────────────────────────────────────────────────────────────
function makeContext(overrides: Partial<{
  apiKey: string | undefined;
  secretKey: string | undefined;
}> = {}) {
  return {
    subscriptions: [],
    secrets: {
      get: jest.fn().mockResolvedValue(overrides.secretKey ?? undefined),
      store: jest.fn().mockResolvedValue(undefined),
    },
  } as unknown as vscode.ExtensionContext;
}

/** Extract the onDidReceiveMessage handler registered in the constructor. */
function getMessageHandler(panel: unknown): (msg: Record<string, unknown>) => Promise<void> {
  const calls = (mockWebview.onDidReceiveMessage as jest.Mock).mock.calls;
  return calls[calls.length - 1][0];
}

/** Extract the onDidDispose handler. */
function getDisposeHandler(): () => void {
  const calls = (mockPanel.onDidDispose as jest.Mock).mock.calls;
  return calls[calls.length - 1][0];
}

// ── Setup / Teardown ─────────────────────────────────────────────────────────
beforeEach(() => {
  resetMocks();
  MockAnthropic.mockClear();
  mockMessagesStream.mockClear();
  ChatPanel.currentPanel = undefined;
  // Restore workspace config to return undefined by default
  (vscode.workspace.getConfiguration as jest.Mock).mockReturnValue({
    get: jest.fn().mockReturnValue(undefined),
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// createOrShow
// ═══════════════════════════════════════════════════════════════════════════
describe('ChatPanel.createOrShow', () => {
  it('creates a new webview panel when no panel exists', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);

    expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(1);
    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      'claudeChat',
      'Claude Chat',
      expect.anything(),
      { enableScripts: true, retainContextWhenHidden: true }
    );
    expect(ChatPanel.currentPanel).toBeDefined();
  });

  it('reveals the existing panel instead of creating a new one', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx); // first call – creates
    ChatPanel.createOrShow(ctx); // second call – should reveal

    expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(1);
    expect(mockPanel.reveal).toHaveBeenCalledTimes(1);
  });

  it('uses ViewColumn.Beside when there is no active text editor', () => {
    (vscode.window as any).activeTextEditor = undefined;
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);

    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      vscode.ViewColumn.Beside,
      expect.anything()
    );
  });

  it('uses the active editor column when one is open', () => {
    (vscode.window as any).activeTextEditor = { viewColumn: 1 };
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);

    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      1,
      expect.anything()
    );
  });

  it('sets the webview HTML on creation', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    expect(mockWebview.html).toMatch(/<!DOCTYPE html>/i);
    expect(mockWebview.html).toMatch(/Claude Chat/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// dispose
// ═══════════════════════════════════════════════════════════════════════════
describe('ChatPanel.dispose', () => {
  it('clears currentPanel and disposes the webview panel', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);

    expect(ChatPanel.currentPanel).toBeDefined();
    ChatPanel.currentPanel!.dispose();

    expect(ChatPanel.currentPanel).toBeUndefined();
    expect(mockPanel.dispose).toHaveBeenCalledTimes(1);
  });

  it('is called automatically when the webview fires onDidDispose', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);

    const disposeHandler = getDisposeHandler();
    disposeHandler(); // simulate VS Code closing the panel

    expect(ChatPanel.currentPanel).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// _getClient (API key resolution)
// ═══════════════════════════════════════════════════════════════════════════
describe('ChatPanel._getClient', () => {
  it('posts needApiKey and returns null when no key is available', async () => {
    const ctx = makeContext({ secretKey: undefined });
    delete process.env.ANTHROPIC_API_KEY;

    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;
    const client = await panel._getClient();

    expect(client).toBeNull();
    expect(mockWebview.postMessage).toHaveBeenCalledWith({ type: 'needApiKey' });
  });

  it('creates an Anthropic client from ANTHROPIC_API_KEY env var', async () => {
    process.env.ANTHROPIC_API_KEY = 'env-key-123';
    const ctx = makeContext();

    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;
    const client = await panel._getClient();

    expect(client).not.toBeNull();
    expect(MockAnthropic).toHaveBeenCalledWith({ apiKey: 'env-key-123' });
    delete process.env.ANTHROPIC_API_KEY;
  });

  it('creates an Anthropic client from the secrets store', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const ctx = makeContext({ secretKey: 'secret-key-456' });

    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;
    const client = await panel._getClient();

    expect(client).not.toBeNull();
    expect(MockAnthropic).toHaveBeenCalledWith({ apiKey: 'secret-key-456' });
  });

  it('creates an Anthropic client from VS Code workspace configuration', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const ctx = makeContext({ secretKey: undefined });
    (vscode.workspace.getConfiguration as jest.Mock).mockReturnValue({
      get: jest.fn().mockImplementation((key: string) =>
        key === 'apiKey' ? 'config-key-789' : undefined
      ),
    });

    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;
    const client = await panel._getClient();

    expect(client).not.toBeNull();
    expect(MockAnthropic).toHaveBeenCalledWith({ apiKey: 'config-key-789' });
  });

  it('caches the client across multiple calls', async () => {
    process.env.ANTHROPIC_API_KEY = 'cached-key';
    const ctx = makeContext();

    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._getClient();
    await panel._getClient();

    expect(MockAnthropic).toHaveBeenCalledTimes(1);
    delete process.env.ANTHROPIC_API_KEY;
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Webview message handling
// ═══════════════════════════════════════════════════════════════════════════
describe('webview message: setApiKey', () => {
  it('stores the key in secrets and clears the cached client', async () => {
    process.env.ANTHROPIC_API_KEY = 'initial-key';
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);

    // Prime the client cache
    const panel = ChatPanel.currentPanel as any;
    await panel._getClient();
    expect(panel._client).not.toBeNull();

    // Fire setApiKey message
    const handler = getMessageHandler(panel);
    await handler({ type: 'setApiKey', key: 'new-key' });

    expect(ctx.secrets.store).toHaveBeenCalledWith('anthropic-api-key', 'new-key');
    expect(panel._client).toBeUndefined();
    expect(mockWebview.postMessage).toHaveBeenCalledWith({ type: 'apiKeySet' });
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
      'Claude Chat: API key saved.'
    );
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe('webview message: clearHistory', () => {
  it('resets the internal message history to empty', async () => {
    process.env.ANTHROPIC_API_KEY = 'key';

    // Provide a minimal stream that yields nothing so _handleUserMessage completes
    mockStream[Symbol.asyncIterator].mockReturnValue({ next: jest.fn().mockResolvedValue({ done: true }) });

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    // Seed a message
    await panel._handleUserMessage('Hello');
    expect(panel._messages.length).toBeGreaterThan(0);

    const handler = getMessageHandler(panel);
    await handler({ type: 'clearHistory' });

    expect(panel._messages).toHaveLength(0);
    delete process.env.ANTHROPIC_API_KEY;
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// _handleUserMessage
// ═══════════════════════════════════════════════════════════════════════════
describe('ChatPanel._handleUserMessage', () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
  });

  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  function makeAsyncIter(events: unknown[]) {
    let i = 0;
    return {
      [Symbol.asyncIterator]() {
        return {
          next: jest.fn().mockImplementation(() =>
            i < events.length
              ? Promise.resolve({ value: events[i++], done: false })
              : Promise.resolve({ value: undefined, done: true })
          ),
        };
      },
    };
  }

  it('returns early when no client can be obtained', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const ctx = makeContext({ secretKey: undefined });
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    mockWebview.postMessage.mockClear();
    await panel._handleUserMessage('test');

    // Only 'needApiKey' should have been posted — no userMessage / streamStart
    const types = (mockWebview.postMessage as jest.Mock).mock.calls.map((c: any[]) => c[0].type);
    expect(types).toContain('needApiKey');
    expect(types).not.toContain('userMessage');
  });

  it('appends user message to history and posts userMessage + streamStart', async () => {
    mockStream[Symbol.asyncIterator] = jest.fn().mockReturnValue(makeAsyncIter([])[Symbol.asyncIterator]());
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('Hello!');

    expect(panel._messages[0]).toEqual({ role: 'user', content: 'Hello!' });
    const types = (mockWebview.postMessage as jest.Mock).mock.calls.map((c: any[]) => c[0].type);
    expect(types).toContain('userMessage');
    expect(types).toContain('streamStart');
  });

  it('sends streamed text deltas to the webview and builds the full response', async () => {
    const events = [
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: ' world' } },
    ];
    mockMessagesStream.mockReturnValueOnce(makeAsyncIter(events));

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('Hi');

    const deltaCalls = (mockWebview.postMessage as jest.Mock).mock.calls.filter(
      (c: any[]) => c[0].type === 'streamDelta'
    );
    expect(deltaCalls).toHaveLength(2);
    expect(deltaCalls[0][0]).toEqual({ type: 'streamDelta', text: 'Hello' });
    expect(deltaCalls[1][0]).toEqual({ type: 'streamDelta', text: ' world' });

    // Full response should be stored in history
    const lastMsg = panel._messages[panel._messages.length - 1];
    expect(lastMsg).toEqual({ role: 'assistant', content: 'Hello world' });
  });

  it('posts streamEnd after a successful stream', async () => {
    mockMessagesStream.mockReturnValueOnce(makeAsyncIter([]));

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('Ping');

    const types = (mockWebview.postMessage as jest.Mock).mock.calls.map((c: any[]) => c[0].type);
    expect(types).toContain('streamEnd');
  });

  it('ignores non-text_delta content block events', async () => {
    const events = [
      { type: 'content_block_start', content_block: { type: 'text', text: '' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    ];
    mockMessagesStream.mockReturnValueOnce(makeAsyncIter(events));

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('test');

    const deltaCalls = (mockWebview.postMessage as jest.Mock).mock.calls.filter(
      (c: any[]) => c[0].type === 'streamDelta'
    );
    expect(deltaCalls).toHaveLength(0);
  });

  it('posts an error message and removes the user message on API failure', async () => {
    const boom = new Error('rate_limit_error');
    mockMessagesStream.mockReturnValueOnce({
      [Symbol.asyncIterator]() {
        return { next: jest.fn().mockRejectedValue(boom) };
      },
    });

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('Explode');

    const errorCall = (mockWebview.postMessage as jest.Mock).mock.calls.find(
      (c: any[]) => c[0].type === 'error'
    );
    expect(errorCall).toBeDefined();
    expect(errorCall![0].message).toBe('rate_limit_error');

    // User message should be rolled back from history
    expect(panel._messages.some((m: any) => m.content === 'Explode')).toBe(false);
  });

  it('uses the configured model from workspace settings', async () => {
    mockMessagesStream.mockReturnValueOnce(makeAsyncIter([]));
    (vscode.workspace.getConfiguration as jest.Mock).mockReturnValue({
      get: jest.fn().mockImplementation((key: string) =>
        key === 'model' ? 'claude-haiku-4-5-20251001' : undefined
      ),
    });

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('test');

    expect(mockMessagesStream).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'claude-haiku-4-5-20251001' })
    );
  });

  it('falls back to claude-opus-4-6 when no model is configured', async () => {
    mockMessagesStream.mockReturnValueOnce(makeAsyncIter([]));

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('test');

    expect(mockMessagesStream).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'claude-opus-4-6' })
    );
  });

  it('passes the full conversation history to the API', async () => {
    mockMessagesStream.mockReturnValue(makeAsyncIter([]));

    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const panel = ChatPanel.currentPanel as any;

    await panel._handleUserMessage('First message');
    // Manually seed an assistant reply to simulate multi-turn
    panel._messages.push({ role: 'assistant', content: 'First reply' });
    await panel._handleUserMessage('Second message');

    const lastCall = mockMessagesStream.mock.calls[mockMessagesStream.mock.calls.length - 1][0];
    expect(lastCall.messages.length).toBeGreaterThanOrEqual(3);
    expect(lastCall.messages[0]).toEqual({ role: 'user', content: 'First message' });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// _getHtml
// ═══════════════════════════════════════════════════════════════════════════
describe('ChatPanel._getHtml', () => {
  it('returns a string containing the essential UI elements', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const html: string = (ChatPanel.currentPanel as any)._getHtml();

    expect(html).toMatch(/<textarea[^>]*id="message-input"/);
    expect(html).toMatch(/<button[^>]*id="send-btn"/);
    expect(html).toMatch(/<button[^>]*id="clear-btn"/);
    expect(html).toMatch(/<div[^>]*id="api-key-banner"/);
    expect(html).toMatch(/<div[^>]*id="messages"/);
  });

  it('includes the acquireVsCodeApi call for webview communication', () => {
    const ctx = makeContext();
    ChatPanel.createOrShow(ctx);
    const html: string = (ChatPanel.currentPanel as any)._getHtml();

    expect(html).toContain('acquireVsCodeApi()');
  });
});
