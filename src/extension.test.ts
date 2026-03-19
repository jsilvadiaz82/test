import * as vscode from 'vscode';
import { activate, deactivate } from './extension';
import { resetMocks } from './__mocks__/vscode';

jest.mock('vscode');
jest.mock('./chatPanel');

import { ChatPanel } from './chatPanel';

const mockContext = {
  subscriptions: [] as vscode.Disposable[],
  secrets: { get: jest.fn(), store: jest.fn() },
} as unknown as vscode.ExtensionContext;

beforeEach(() => {
  resetMocks();
  mockContext.subscriptions.length = 0;
  (vscode.commands.registerCommand as jest.Mock).mockReturnValue({ dispose: jest.fn() });
});

describe('activate', () => {
  it('registers the claude-chat.openChat command', () => {
    activate(mockContext);
    expect(vscode.commands.registerCommand).toHaveBeenCalledWith(
      'claude-chat.openChat',
      expect.any(Function)
    );
  });

  it('adds the registered command to context.subscriptions', () => {
    const fakeDisposable = { dispose: jest.fn() };
    (vscode.commands.registerCommand as jest.Mock).mockReturnValueOnce(fakeDisposable);
    activate(mockContext);
    expect(mockContext.subscriptions).toContain(fakeDisposable);
  });

  it('calls ChatPanel.createOrShow when the command is invoked', () => {
    (vscode.commands.registerCommand as jest.Mock).mockImplementationOnce(
      (_cmd: string, handler: () => void) => {
        handler(); // invoke immediately to test the callback
        return { dispose: jest.fn() };
      }
    );
    activate(mockContext);
    expect(ChatPanel.createOrShow).toHaveBeenCalledWith(mockContext);
  });
});

describe('deactivate', () => {
  it('exists and can be called without throwing', () => {
    expect(() => deactivate()).not.toThrow();
  });
});
