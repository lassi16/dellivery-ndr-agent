process.env.LOG_SILENT = '1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveRun } from '../server/sim/run.ts';

test('a live run with a failing TMS finishes every chat and repeats no update', async () => {
  const run = await LiveRun.start(20, true, 0.1);
  let v = await run.view();
  for (let i = 0; i < 600 && v.running; i++) { await new Promise((r) => setTimeout(r, 100)); v = await run.view(); }
  assert.equal(v.running, false);
  assert.deepEqual(v.parcels.filter((p) => ['failed', 'talking', 'saving'].includes(p.at)), []);
  assert.equal(v.writes.repeated, 0);
  assert.ok(v.writes.broken > 0, 'the TMS did fail during the run');
  const s = await run.sides();
  assert.equal(s.disputed, 4); // The script has 4 disputes in every 20 customers.
  await run.stop();
});
test('a run can be stopped half way', async () => {
  const run = await LiveRun.start(20, true, 1);
  await new Promise((r) => setTimeout(r, 1500));
  await run.stop();
});
