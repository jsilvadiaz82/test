import * as vscode from 'vscode';
import { ChatPanel } from './chatPanel';
import { PERSONAL_FINANCE_SKILL } from './skills';

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('claude-chat.openChat', () => {
      ChatPanel.createOrShow(context);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('claude-chat.personalFinanceAdvisor', () => {
      ChatPanel.createOrShow(context, PERSONAL_FINANCE_SKILL);
    })
  );
}

export function deactivate() {}
