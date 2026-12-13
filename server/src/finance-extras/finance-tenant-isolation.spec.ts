import { FinanceExtrasService } from './finance-extras.service';

describe('FinanceExtrasService tenant isolation', () => {
  const companyId = 'company_a';
  const prisma: any = {
    transaction: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(({ data }: any) => Promise.resolve({ id: 'tx-1', ...data })),
    },
    chartAccount: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(({ data }: any) => Promise.resolve({ id: 'account-1', ...data })),
    },
    bankAccount: { findMany: jest.fn().mockResolvedValue([]) },
    taxConfig: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const tenancy: any = {
    currentCompanyId: () => companyId,
    settingsKey: (key: string) => `${key}:${companyId}`,
  };
  const service = new FinanceExtrasService(prisma, {} as any, {} as any, tenancy);

  beforeEach(() => jest.clearAllMocks());

  it('filters finance configuration and ledger lists by company', async () => {
    await service.findAllTransactions();
    await service.findAllAccounts();
    await service.findAllBankAccounts();
    await service.findAllTaxConfigs();

    expect(prisma.transaction.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ companyId }),
    }));
    expect(prisma.chartAccount.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ companyId }),
    }));
    expect(prisma.bankAccount.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { companyId },
    }));
    expect(prisma.taxConfig.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { companyId },
    }));
  });

  it('stamps new transactions and chart accounts with the company', async () => {
    await service.createTransaction({ description: 'Receipt', amount: 100 });
    await service.createAccount({ code: '1100', name: 'Cash', type: 'Assets' });

    expect(prisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ companyId }),
    });
    expect(prisma.chartAccount.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ companyId, code: '1100' }),
    });
  });
});
