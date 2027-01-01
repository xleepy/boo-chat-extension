import assert from 'node:assert/strict';
import { checkRenderedFixtureOutput } from './fixture-input.mjs';

export async function checkEditorSwitch({ send, evaluate }) {
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await checkRenderedFixtureOutput({ evaluate });
}

export async function checkReleasedChat({ send, evaluate }) {
  await checkRenderedFixtureOutput({ evaluate });
  await send('HeapProfiler.collectGarbage');
  const released = await evaluate('window.oldChat.deref() === undefined');
  assert.ok(released, 'Release the old chat once the settings observer has stopped');
}
