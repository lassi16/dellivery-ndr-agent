import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../server/app.ts';
import { config, parseUsers } from '../server/config.ts';

test('people in OPS_USERS sign in with their own password only', async () => {
  config.opsUsers.clear(); config.opsUsers.set('asha', { id: 'Asha', password: 'own-pass' });
  const app = await buildApp({} as any, null);
  const login = (name: string, password: string) => app.inject({ method: 'POST', url: '/api/ops/login', payload: { name, password } });
  const ok = await login(' asha', 'own-pass');
  assert.equal(ok.statusCode, 200); assert.equal(ok.json().name, 'Asha');
  assert.equal((await login('ASHA', config.opsPassword)).statusCode, 401);
  assert.equal((await login('ravi', 'own-pass')).statusCode, 401);
  assert.equal((await login('ravi', config.opsPassword)).statusCode, 200);
  await app.close();
});

test('a deployment skips easy passwords', () => {
  assert.deepEqual([...parseUsers('dev:dev, asha:long-enough-1', true).users.keys()], ['asha']);
  assert.deepEqual([...parseUsers('dev:dev,broken,:x', false).users.keys()], ['dev']);
});
