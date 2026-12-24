import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AssignShopQrCodeDto } from './dto/assign-shop-qr-code.dto';

it('validates the shop identifier for assignment', () => {
  expect(validateSync(plainToInstance(AssignShopQrCodeDto, { shopId: 'not-an-id' }))).not.toHaveLength(0);
  expect(validateSync(plainToInstance(AssignShopQrCodeDto, { shopId: 'e0f6c036-8811-4d7e-8ee8-ae0c3b676f12' }))).toHaveLength(0);
});

it('filters shops and requires confirmation before assigning an existing QR', async () => {
  const html = readFileSync(join(process.cwd(), 'public', 'admin', 'index.html'), 'utf8');
  const start = html.indexOf('function qrAssignmentShops()');
  const end = html.indexOf('function svgDataUri(', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const handlers: Record<string, (event: unknown) => Promise<void>> = {};
  const elements: Record<string, {
    value: string; innerHTML: string; textContent: string; disabled: boolean;
    classList: { add: jest.Mock }; addEventListener: jest.Mock;
    querySelectorAll: jest.Mock;
  }> = {};
  for (const id of ['qr-assign-search', 'qr-assign-cancel', 'qr-assign-results', 'qr-assign-panel', 'qr-assign-error']) {
    elements[id] = {
      value: '', innerHTML: '', textContent: '', disabled: false,
      classList: { add: jest.fn() }, querySelectorAll: jest.fn().mockReturnValue([]),
      addEventListener: jest.fn((type: string, handler: (event: unknown) => Promise<void>) => { handlers[`${id}:${type}`] = handler; }),
    };
  }
  elements['qr-assign-search'].value = 'generation';
  const code = { id: 'qr', name: 'shop1', claimed: false };
  const state = {
    barbers: [{ name: 'Owner', email: 'owner@example.test', shops: [{ id: 'shop', name: 'New Generation Saloon' }, { id: 'other', name: 'Other Shop' }] }],
    qrAssignCode: code, qrAssignBusy: false, qrCodes: [code],
  };
  const confirm = jest.fn((_message: string) => false);
  const api = jest.fn(async (_url: string, _options: { method: string; body: string }) => ({
    id: 'qr', name: 'shop1', claimed: true,
  }));
  const context = {
    state, $: (id: string) => elements[id], window: { confirm }, api,
    escapeHtml: (value: string) => value, renderQrCodes: jest.fn(),
    renderPayoutReviews: jest.fn(), showMessage: jest.fn(), encodeURIComponent,
  };
  runInNewContext(`${html.slice(start, end)}; renderQrAssignmentShops();`, context);
  expect(elements['qr-assign-results'].innerHTML).toContain('New Generation Saloon');
  expect(elements['qr-assign-results'].innerHTML).not.toContain('Other Shop');
  const event = { target: { closest: () => ({ disabled: false, dataset: { id: 'shop' } }) } };
  await handlers['qr-assign-results:click'](event);
  expect(api).not.toHaveBeenCalled();
  expect(confirm.mock.calls[0][0]).toContain('shop1');
  expect(confirm.mock.calls[0][0]).toContain('New Generation Saloon');
  confirm.mockReturnValue(true);
  await handlers['qr-assign-results:click'](event);
  expect(api.mock.calls[0][0]).toBe('/admin/qr-codes/qr/assign');
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ shopId: 'shop' });
});
