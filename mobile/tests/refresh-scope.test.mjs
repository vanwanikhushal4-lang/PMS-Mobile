import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRefreshRegistry } from '../src/state/refreshScope.ts';

test('refresh registry tracks active child handlers and unregisters cleanly', () => {
  const states = [];
  const coordinator = createRefreshRegistry((hasHandlers) => states.push(hasHandlers));
  assert.equal(coordinator.size(), 0);

  const removeFirst = coordinator.registry.register(() => {});
  const removeSecond = coordinator.registry.register(() => {});
  assert.equal(coordinator.size(), 2);

  removeFirst();
  assert.equal(coordinator.size(), 1);
  removeSecond();
  assert.equal(coordinator.size(), 0);
  assert.deepEqual(states, [true, true, true, false]);
});

test('runAll awaits every handler and settles even when one fails', async () => {
  const coordinator = createRefreshRegistry();
  const events = [];

  const unregister = coordinator.registry.register(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    events.push('child-1');
  });
  coordinator.registry.register(() => Promise.reject(new Error('network blip')));
  coordinator.registry.register(() => {
    throw new Error('sync failure');
  });

  await coordinator.runAll(async () => {
    events.push('screen-extra');
  });
  assert.deepEqual(events, ['screen-extra', 'child-1']);

  unregister();
  events.length = 0;
  await coordinator.runAll();
  assert.deepEqual(events, []);
});
