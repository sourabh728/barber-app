import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

it('renews, expires and revokes persistent sessions', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      ['-r', 'reflect-metadata', '-r', 'ts-node/register/transpile-only', join(process.cwd(), 'test', 'auth-sessions.cjs')],
      { stdio: 'pipe', timeout: 60_000 },
    ),
  ).not.toThrow();
}, 70_000);
