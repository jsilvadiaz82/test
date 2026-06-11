import * as vscode from 'vscode';
import Anthropic from '@anthropic-ai/sdk';
import { Skill } from './skills';

type Message = { role: 'user' | 'assistant'; content: string };

export class ChatPanel {
  public static currentPanel: ChatPanel | undefined;

  private readonly _panel: vscode.WebviewPanel;
  private readonly _context: vscode.ExtensionContext;
  private _disposables: vscode.Disposable[] = [];
  private _messages: Message[] = [];
  private _client: Anthropic | undefined;
  private _skill: Skill | undefined;

  public static createOrShow(context: vscode.ExtensionContext, skill?: Skill) {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (ChatPanel.currentPanel) {
      // If the requested skill differs from the active one, reset the panel
      if (ChatPanel.currentPanel._skill?.id !== skill?.id) {
        ChatPanel.currentPanel.dispose();
      } else {
        ChatPanel.currentPanel._panel.reveal(column);
        return;
      }
    }

    const title = skill ? skill.name : 'Claude Chat';
    const panel = vscode.window.createWebviewPanel(
      'claudeChat',
      title,
      column || vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    );

    ChatPanel.currentPanel = new ChatPanel(panel, context, skill);
  }

  private constructor(panel: vscode.WebviewPanel, context: vscode.ExtensionContext, skill?: Skill) {
    this._panel = panel;
    this._context = context;
    this._skill = skill;
    this._panel.webview.html = this._getHtml();

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._panel.webview.onDidReceiveMessage(
      async (message) => {
        switch (message.type) {
          case 'sendMessage':
            await this._handleUserMessage(message.text);
            break;
          case 'setApiKey':
            await this._context.secrets.store('anthropic-api-key', message.key);
            this._client = undefined;
            this._panel.webview.postMessage({ type: 'apiKeySet' });
            vscode.window.showInformationMessage('Claude Chat: API key saved.');
            break;
          case 'clearHistory':
            this._messages = [];
            break;
        }
      },
      null,
      this._disposables
    );
  }

  private async _getClient(): Promise<Anthropic | null> {
    if (this._client) {
      return this._client;
    }

    let apiKey: string | undefined =
      process.env.ANTHROPIC_API_KEY ||
      (await this._context.secrets.get('anthropic-api-key')) ||
      vscode.workspace.getConfiguration('claudeChat').get<string>('apiKey');

    if (!apiKey) {
      this._panel.webview.postMessage({ type: 'needApiKey' });
      return null;
    }

    this._client = new Anthropic({ apiKey });
    return this._client;
  }

  private async _handleUserMessage(text: string) {
    const client = await this._getClient();
    if (!client) {
      return;
    }

    this._messages.push({ role: 'user', content: text });
    this._panel.webview.postMessage({ type: 'userMessage', text });
    this._panel.webview.postMessage({ type: 'streamStart' });

    const model =
      vscode.workspace.getConfiguration('claudeChat').get<string>('model') ||
      'claude-opus-4-6';

    try {
      let fullResponse = '';

      const requestParams: Anthropic.Messages.MessageStreamParams = {
        model,
        max_tokens: 4096,
        messages: this._messages,
      };

      if (this._skill?.systemPrompt) {
        requestParams.system = this._skill.systemPrompt;
      }

      const stream = client.messages.stream(requestParams);

      for await (const event of stream) {
        if (
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          fullResponse += event.delta.text;
          this._panel.webview.postMessage({
            type: 'streamDelta',
            text: event.delta.text,
          });
        }
      }

      this._messages.push({ role: 'assistant', content: fullResponse });
      this._panel.webview.postMessage({ type: 'streamEnd' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this._panel.webview.postMessage({ type: 'error', message: msg });
      this._messages.pop();
    }
  }

  private _getHtml(): string {
    const skill = this._skill;
    const skillBadge = skill
      ? `<div id="skill-badge">${escapeHtml(skill.name)}</div>`
      : '';
    const quickPromptsHtml = skill?.quickPrompts.length
      ? `<div id="quick-prompts">
          <span class="qp-label">Quick prompts:</span>
          ${skill.quickPrompts
            .map(
              (qp) =>
                `<button class="qp-btn" data-prompt="${escapeHtml(qp)}">${escapeHtml(qp)}</button>`
            )
            .join('')}
        </div>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${skill ? escapeHtml(skill.name) : 'Claude Chat'}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
    }

    /* ── API Key Prompt ── */
    #api-key-banner {
      display: none;
      padding: 12px 16px;
      background: var(--vscode-editorWidget-background);
      border-bottom: 1px solid var(--vscode-editorWidget-border);
      gap: 8px;
    }
    #api-key-banner.visible { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    #api-key-banner span { flex: 1; min-width: 180px; font-size: 0.9em; }
    #api-key-input {
      flex: 2;
      min-width: 200px;
      padding: 5px 8px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, #555);
      border-radius: 3px;
      font-family: inherit;
      font-size: inherit;
    }
    #save-key-btn {
      padding: 5px 12px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      border-radius: 3px;
      cursor: pointer;
      white-space: nowrap;
    }
    #save-key-btn:hover { background: var(--vscode-button-hoverBackground); }

    /* ── Skill badge ── */
    #skill-badge {
      padding: 4px 14px;
      background: var(--vscode-badge-background, #0e639c);
      color: var(--vscode-badge-foreground, #fff);
      font-size: 0.78em;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-align: center;
    }

    /* ── Quick Prompts ── */
    #quick-prompts {
      padding: 8px 12px;
      border-bottom: 1px solid var(--vscode-editorWidget-border, #444);
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .qp-label {
      font-size: 0.78em;
      color: var(--vscode-descriptionForeground);
      margin-right: 2px;
      white-space: nowrap;
    }
    .qp-btn {
      font-size: 0.78em;
      padding: 3px 9px;
      background: var(--vscode-editorWidget-background);
      color: var(--vscode-foreground);
      border: 1px solid var(--vscode-editorWidget-border, #555);
      border-radius: 12px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.15s;
    }
    .qp-btn:hover { background: var(--vscode-list-hoverBackground); }

    /* ── Messages ── */
    #messages {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .message {
      max-width: 88%;
      padding: 10px 14px;
      border-radius: 10px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .user-msg {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      align-self: flex-end;
      border-bottom-right-radius: 3px;
    }
    .assistant-msg {
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-editorWidget-border, #444);
      align-self: flex-start;
      border-bottom-left-radius: 3px;
    }
    .error-msg {
      background: var(--vscode-inputValidation-errorBackground, #5a1d1d);
      border: 1px solid var(--vscode-inputValidation-errorBorder, #be1100);
      color: var(--vscode-inputValidation-errorForeground, #f48771);
      align-self: center;
      font-size: 0.9em;
      max-width: 95%;
    }

    /* blinking cursor while streaming */
    .cursor {
      display: inline-block;
      width: 2px;
      height: 0.85em;
      background: currentColor;
      opacity: 0.7;
      animation: blink 0.9s step-end infinite;
      vertical-align: text-bottom;
      margin-left: 1px;
    }
    @keyframes blink { 50% { opacity: 0; } }

    /* ── Input Area ── */
    #input-area {
      padding: 10px 14px;
      border-top: 1px solid var(--vscode-editorWidget-border, #444);
      display: flex;
      gap: 8px;
      align-items: flex-end;
    }
    #message-input {
      flex: 1;
      padding: 8px 10px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, #555);
      border-radius: 5px;
      resize: none;
      font-family: inherit;
      font-size: inherit;
      line-height: 1.45;
      min-height: 38px;
      max-height: 130px;
      overflow-y: auto;
    }
    #message-input:focus { outline: 1px solid var(--vscode-focusBorder); border-color: var(--vscode-focusBorder); }
    #send-btn {
      padding: 8px 18px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      border-radius: 5px;
      cursor: pointer;
      font-size: inherit;
      font-family: inherit;
      white-space: nowrap;
    }
    #send-btn:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
    #send-btn:disabled { opacity: 0.45; cursor: not-allowed; }

    /* ── Toolbar ── */
    #toolbar {
      display: flex;
      justify-content: flex-end;
      padding: 4px 14px;
      border-bottom: 1px solid var(--vscode-editorWidget-border, #444);
    }
    #clear-btn {
      font-size: 0.82em;
      background: none;
      border: none;
      color: var(--vscode-descriptionForeground);
      cursor: pointer;
      padding: 2px 6px;
      border-radius: 3px;
    }
    #clear-btn:hover { background: var(--vscode-toolbar-hoverBackground); }
  </style>
</head>
<body>
  <div id="api-key-banner">
    <span>Enter your Anthropic API key to start:</span>
    <input type="password" id="api-key-input" placeholder="sk-ant-..." autocomplete="off" />
    <button id="save-key-btn">Save &amp; Connect</button>
  </div>

  ${skillBadge}

  <div id="toolbar">
    <button id="clear-btn" title="Clear conversation">Clear chat</button>
  </div>

  ${quickPromptsHtml}

  <div id="messages"></div>

  <div id="input-area">
    <textarea id="message-input" placeholder="Message Claude… (Enter to send, Shift+Enter for newline)" rows="1"></textarea>
    <button id="send-btn">Send</button>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    const messagesEl = document.getElementById('messages');
    const inputEl = document.getElementById('message-input');
    const sendBtn = document.getElementById('send-btn');
    const banner = document.getElementById('api-key-banner');
    const apiKeyInput = document.getElementById('api-key-input');
    const saveKeyBtn = document.getElementById('save-key-btn');
    const clearBtn = document.getElementById('clear-btn');

    let currentAssistantEl = null;
    let isStreaming = false;

    // ── quick prompt buttons ──
    document.querySelectorAll('.qp-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (isStreaming) return;
        inputEl.value = btn.dataset.prompt;
        autoResize();
        inputEl.focus();
      });
    });

    // ── auto-resize textarea ──
    function autoResize() {
      inputEl.style.height = 'auto';
      inputEl.style.height = Math.min(inputEl.scrollHeight, 130) + 'px';
    }
    inputEl.addEventListener('input', autoResize);

    // ── keyboard shortcuts ──
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    apiKeyInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveApiKey();
    });

    sendBtn.addEventListener('click', sendMessage);
    saveKeyBtn.addEventListener('click', saveApiKey);

    clearBtn.addEventListener('click', () => {
      messagesEl.innerHTML = '';
      vscode.postMessage({ type: 'clearHistory' });
    });

    function saveApiKey() {
      const key = apiKeyInput.value.trim();
      if (!key) return;
      vscode.postMessage({ type: 'setApiKey', key });
      apiKeyInput.value = '';
    }

    function sendMessage() {
      const text = inputEl.value.trim();
      if (!text || isStreaming) return;
      vscode.postMessage({ type: 'sendMessage', text });
      inputEl.value = '';
      inputEl.style.height = 'auto';
    }

    function appendMessage(text, className) {
      const el = document.createElement('div');
      el.className = 'message ' + className;
      el.textContent = text;
      messagesEl.appendChild(el);
      scrollToBottom();
      return el;
    }

    function scrollToBottom() {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    // ── messages from extension ──
    window.addEventListener('message', (event) => {
      const msg = event.data;
      switch (msg.type) {
        case 'needApiKey':
          banner.classList.add('visible');
          apiKeyInput.focus();
          break;

        case 'apiKeySet':
          banner.classList.remove('visible');
          inputEl.focus();
          break;

        case 'userMessage':
          appendMessage(msg.text, 'user-msg');
          break;

        case 'streamStart':
          isStreaming = true;
          sendBtn.disabled = true;
          currentAssistantEl = document.createElement('div');
          currentAssistantEl.className = 'message assistant-msg';
          const cursor = document.createElement('span');
          cursor.className = 'cursor';
          currentAssistantEl.appendChild(cursor);
          messagesEl.appendChild(currentAssistantEl);
          scrollToBottom();
          break;

        case 'streamDelta':
          if (currentAssistantEl) {
            const cur = currentAssistantEl.querySelector('.cursor');
            if (cur) {
              currentAssistantEl.insertBefore(document.createTextNode(msg.text), cur);
            }
            scrollToBottom();
          }
          break;

        case 'streamEnd':
          if (currentAssistantEl) {
            const cur = currentAssistantEl.querySelector('.cursor');
            if (cur) cur.remove();
            currentAssistantEl = null;
          }
          isStreaming = false;
          sendBtn.disabled = false;
          inputEl.focus();
          break;

        case 'error':
          if (currentAssistantEl) {
            currentAssistantEl.remove();
            currentAssistantEl = null;
          }
          appendMessage('Error: ' + msg.message, 'error-msg');
          isStreaming = false;
          sendBtn.disabled = false;
          break;
      }
    });

    inputEl.focus();
  </script>
</body>
</html>`;
  }

  public dispose() {
    ChatPanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const d = this._disposables.pop();
      if (d) {
        d.dispose();
      }
    }
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
