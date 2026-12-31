// Sync orchestration tests provide their own fake preference keys. Integration
// tests in shared/writebackAccount.test.ts exercise the real profile boundary.
export const healthImportAccount = jest.fn(async () => ({
  serverConfig: {
    id: 'server-1',
    url: 'https://sparky.example',
    apiKey: 'key-1',
  },
  key: (name: string) => name || 'wb:test:',
  importKey: (name: string) => name || 'wb:test:',
  current: () => true,
  check: () => {},
}));

export const writebackAccount = async () => ({
  key: (name: string) => 'wb:test:' + name,
  importKey: (name: string) => 'wb:test:' + name,
  current: () => true,
});
