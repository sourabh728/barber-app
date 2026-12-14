import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

it('expires only unanswered requests and rejects late responses', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      [
        '-r',
        'reflect-metadata',
        '-r',
        'ts-node/register/transpile-only',
        join(process.cwd(), 'test', 'approval-expiry.cjs'),
      ],
      { stdio: 'pipe', timeout: 90_000 },
    ),
  ).not.toThrow();
}, 100_000);
