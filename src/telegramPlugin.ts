import * as vscode from 'vscode';
import Anthropic from '@anthropic-ai/sdk';
import TelegramBot, { Message as TelegramMessage } from 'node-telegram-bot-api';

type Message = { role: 'user' | 'assistant'; content: string };

export class TelegramPlugin {
  private _bot: TelegramBot | undefined;
  private _client: Anthropic | undefined;
  private _statusBarItem: vscode.StatusBarItem;
  private _conversations: Map<number, Message[]> = new Map();

  constructor(private readonly _context: vscode.ExtensionContext) {
    this._statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this._context.subscriptions.push(this._statusBarItem);
  }

  async start(): Promise<void> {
    if (this._bot) {
      vscode.window.showInformationMessage('Claude Telegram Bot is already running.');
      return;
    }

    const token = await this._getTelegramToken();
    if (!token) {
      return;
    }

    const anthropicKey = await this._getAnthropicKey();
    if (!anthropicKey) {
      return;
    }

    this._client = new Anthropic({ apiKey: anthropicKey });

    try {
      this._bot = new TelegramBot(token, { polling: true });
      this._registerHandlers();
      this._updateStatusBar(true);
      vscode.window.showInformationMessage('Claude Telegram Bot started successfully.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(`Failed to start Telegram bot: ${msg}`);
      this._bot = undefined;
    }
  }

  stop(): void {
    if (!this._bot) {
      vscode.window.showInformationMessage('Claude Telegram Bot is not running.');
      return;
    }

    this._bot.stopPolling();
    this._bot = undefined;
    this._conversations.clear();
    this._updateStatusBar(false);
    vscode.window.showInformationMessage('Claude Telegram Bot stopped.');
  }

  dispose(): void {
    this.stop();
    this._statusBarItem.dispose();
  }

  private _registerHandlers(): void {
    if (!this._bot) {
      return;
    }

    this._bot.onText(/\/start/, (msg: TelegramMessage) => {
      this._bot!.sendMessage(
        msg.chat.id,
        'Hello! I\'m Claude, an AI assistant. Send me a message and I\'ll respond. Use /clear to reset our conversation.'
      );
    });

    this._bot.onText(/\/clear/, (msg: TelegramMessage) => {
      this._conversations.delete(msg.chat.id);
      this._bot!.sendMessage(msg.chat.id, 'Conversation cleared.');
    });

    this._bot.on('message', async (msg: TelegramMessage) => {
      if (!msg.text || msg.text.startsWith('/')) {
        return;
      }

      const chatId = msg.chat.id;

      if (!this._conversations.has(chatId)) {
        this._conversations.set(chatId, []);
      }
      const history = this._conversations.get(chatId)!;
      history.push({ role: 'user', content: msg.text });

      try {
        await this._bot!.sendChatAction(chatId, 'typing');

        const model =
          vscode.workspace.getConfiguration('claudeChat').get<string>('model') ||
          'claude-opus-4-6';

        const response = await this._client!.messages.create({
          model,
          max_tokens: 4096,
          messages: history,
        });

        const replyText =
          response.content[0].type === 'text' ? response.content[0].text : '';

        history.push({ role: 'assistant', content: replyText });
        await this._bot!.sendMessage(chatId, replyText);
      } catch (error) {
        history.pop();
        const msg2 = error instanceof Error ? error.message : String(error);
        await this._bot!.sendMessage(chatId, `Error: ${msg2}`);
      }
    });

    this._bot.on('polling_error', (error: Error) => {
      const msg = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(`Telegram polling error: ${msg}`);
    });
  }

  private async _getTelegramToken(): Promise<string | undefined> {
    let token: string | undefined =
      process.env.TELEGRAM_BOT_TOKEN ||
      (await this._context.secrets.get('telegram-bot-token')) ||
      vscode.workspace.getConfiguration('claudeChat').get<string>('telegramBotToken');

    if (!token) {
      token = await vscode.window.showInputBox({
        prompt: 'Enter your Telegram Bot token (from @BotFather)',
        password: true,
        placeHolder: '123456:ABC-DEF...',
      });

      if (token) {
        await this._context.secrets.store('telegram-bot-token', token);
      }
    }

    return token || undefined;
  }

  private async _getAnthropicKey(): Promise<string | undefined> {
    const key: string | undefined =
      process.env.ANTHROPIC_API_KEY ||
      (await this._context.secrets.get('anthropic-api-key')) ||
      vscode.workspace.getConfiguration('claudeChat').get<string>('apiKey');

    if (!key) {
      vscode.window.showErrorMessage(
        'No Anthropic API key found. Open Claude Chat and set your API key first.'
      );
    }

    return key || undefined;
  }

  private _updateStatusBar(running: boolean): void {
    if (running) {
      this._statusBarItem.text = '$(broadcast) Telegram Bot: ON';
      this._statusBarItem.tooltip = 'Claude Telegram Bot is running. Click to stop.';
      this._statusBarItem.command = 'claude-chat.stopTelegramBot';
      this._statusBarItem.show();
    } else {
      this._statusBarItem.hide();
    }
  }
}
