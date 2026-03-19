// Mock for the 'vscode' module used in unit tests.
// Only the APIs exercised by this extension are implemented.

const ViewColumn = {
  Active: 1,
  Beside: 2,
  One: 1,
};

const mockWebview = {
  html: '',
  postMessage: jest.fn(),
  onDidReceiveMessage: jest.fn(),
};

const mockPanel = {
  webview: mockWebview,
  reveal: jest.fn(),
  dispose: jest.fn(),
  onDidDispose: jest.fn(),
};

const window = {
  activeTextEditor: undefined as { viewColumn: number } | undefined,
  createWebviewPanel: jest.fn().mockReturnValue(mockPanel),
  showInformationMessage: jest.fn(),
};

const workspace = {
  getConfiguration: jest.fn().mockReturnValue({
    get: jest.fn().mockReturnValue(undefined),
  }),
};

const commands = {
  registerCommand: jest.fn(),
};

export {
  ViewColumn,
  window,
  workspace,
  commands,
  mockPanel,
  mockWebview,
};

export function resetMocks() {
  mockWebview.postMessage.mockClear();
  mockWebview.onDidReceiveMessage.mockClear();
  mockPanel.reveal.mockClear();
  mockPanel.dispose.mockClear();
  mockPanel.onDidDispose.mockClear();
  window.createWebviewPanel.mockClear();
  window.showInformationMessage.mockClear();
  workspace.getConfiguration.mockClear();
  commands.registerCommand.mockClear();
  window.activeTextEditor = undefined;
}
