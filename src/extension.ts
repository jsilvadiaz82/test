import * as vscode from 'vscode';
import { ChatPanel } from './chatPanel';
import { TelegramPlugin } from './telegramPlugin';

export function activate(context: vscode.ExtensionContext) {
  const telegramPlugin = new TelegramPlugin(context);
  context.subscriptions.push({ dispose: () => telegramPlugin.dispose() });

  context.subscriptions.push(
    vscode.commands.registerCommand('claude-chat.openChat', () => {
      ChatPanel.createOrShow(context);
    }),
    vscode.commands.registerCommand('claude-chat.startTelegramBot', () => {
      telegramPlugin.start();
    }),
    vscode.commands.registerCommand('claude-chat.stopTelegramBot', () => {
      telegramPlugin.stop();
    })
  );
}

export function deactivate() {}
