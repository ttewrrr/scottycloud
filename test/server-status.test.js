const test = require('node:test');
const assert = require('node:assert/strict');

const { parseProcessCommandLine, isJavaServerRunning } = require('../server.js');

test('parseProcessCommandLine matches a Minecraft server jar path', () => {
  const lines = [
    'C:\\Program Files\\Java\\jdk-21\\bin\\java.exe -Xms1G -Xmx2G -jar server.jar nogui',
    'C:\\Program Files\\Java\\jdk-21\\bin\\java.exe -Xms1G -Xmx2G -jar some-other.jar nogui',
  ];

  const matched = lines.filter((line) => parseProcessCommandLine(line, 'server.jar'));
  assert.equal(matched.length, 1);
});

test('isJavaServerRunning detects an external Minecraft server process', () => {
  const sample = [
    'C:\\Program Files\\Java\\jdk-21\\bin\\java.exe -Xms1G -Xmx2G -jar server.jar nogui',
  ];

  assert.equal(isJavaServerRunning(sample, 'server.jar'), true);
  assert.equal(isJavaServerRunning(['C:\\Program Files\\Java\\jdk-21\\bin\\java.exe -Xms1G -Xmx2G -jar other.jar nogui'], 'server.jar'), false);
});
