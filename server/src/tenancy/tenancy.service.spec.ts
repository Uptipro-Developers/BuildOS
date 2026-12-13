import { TenancyService } from './tenancy.service';

describe('TenancyService request context', () => {
  const service = new TenancyService({} as any);

  it('uses the legacy settings key outside an authenticated company request', () => {
    expect(service.settingsKey()).toBe('admin-settings');
  });

  it('uses a company-specific settings key inside a tenant request', () => {
    const key = service.runWithCompany('company_discrete', () => service.settingsKey());
    expect(key).toBe('admin-settings:company_discrete');
  });

  it('keeps concurrent company contexts isolated', async () => {
    const [first, second] = await Promise.all([
      service.runWithCompany('company_a', async () => {
        await Promise.resolve();
        return service.settingsKey();
      }),
      service.runWithCompany('company_b', async () => {
        await Promise.resolve();
        return service.settingsKey();
      }),
    ]);

    expect(first).toBe('admin-settings:company_a');
    expect(second).toBe('admin-settings:company_b');
    expect(service.settingsKey()).toBe('admin-settings');
  });
});
