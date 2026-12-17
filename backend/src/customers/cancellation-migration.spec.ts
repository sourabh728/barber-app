import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

it('preserves existing bookings and prevents duplicate cancellation settlements', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      [join(process.cwd(), 'test', 'cancellation-migration.cjs')],
      {
        stdio: 'pipe',
        timeout: 60_000,
      },
    ),
  ).not.toThrow();
}, 70_000);
