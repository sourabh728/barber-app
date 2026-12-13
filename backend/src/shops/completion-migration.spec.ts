import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

it('preserves historical holds and tracks completion transitions in PostgreSQL', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      [join(process.cwd(), 'test', 'completion-migration.cjs')],
      { stdio: 'pipe', timeout: 30_000 },
    ),
  ).not.toThrow();
}, 40_000);
