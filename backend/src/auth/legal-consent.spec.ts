import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

it('records role-specific consent for new users and exempts existing users', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      [
        '-r',
        'reflect-metadata',
        '-r',
        'ts-node/register/transpile-only',
        join(process.cwd(), 'test', 'legal-consent.cjs'),
      ],
      { stdio: 'pipe', timeout: 60_000 },
    ),
  ).not.toThrow();
}, 70_000);
