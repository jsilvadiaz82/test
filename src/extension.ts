import * as vscode from 'vscode';
import { ChatPanel } from './chatPanel';

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('claude-chat.openChat', () => {
      ChatPanel.createOrShow(context);
    })
  );
}

export function deactivate() {}
