import {
  catalogMatchesServiceSelection,
  DEFAULT_SHOP_SERVICES,
} from './default-shop-services';

describe('catalogMatchesServiceSelection', () => {
  it('accepts a matching multi-service selection from the fallback catalog', () => {
    expect(
      catalogMatchesServiceSelection(
        DEFAULT_SHOP_SERVICES,
        'Haircut + Beard Trim',
        298,
      ),
    ).toBe(true);
  });

  it('rejects a client-submitted price that differs from the catalog total', () => {
    expect(
      catalogMatchesServiceSelection(
        DEFAULT_SHOP_SERVICES,
        'Haircut + Beard Trim',
        299,
      ),
    ).toBe(false);
  });

  it('handles a service name that itself contains the selection delimiter', () => {
    expect(
      catalogMatchesServiceSelection(
        DEFAULT_SHOP_SERVICES,
        'Haircut + Beard',
        249,
      ),
    ).toBe(true);
  });
});
