import { NotFoundException } from '@nestjs/common';
import { PaymentTermsService } from './payment-terms.service';

describe('PaymentTermsService tenant isolation', () => {
  const companyId = 'company_a';
  const prisma: any = {
    paymentTerm: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(({ data }: any) => Promise.resolve({ id: 'term-1', ...data })),
    },
  };
  const service = new PaymentTermsService(
    prisma,
    { currentCompanyId: () => companyId } as any,
  );

  beforeEach(() => jest.clearAllMocks());

  it('lists only the current company payment terms', async () => {
    await service.findAll();
    expect(prisma.paymentTerm.findMany).toHaveBeenCalledWith({
      where: { companyId },
      orderBy: { createdAt: 'asc' },
    });
  });

  it('stamps the company on newly created terms', async () => {
    await service.create({
      name: 'Full payment',
      deliverySplit: 'post_delivery',
      tranches: [{ title: 'On delivery', percent: 100, timing: 'on_delivery' }],
    } as any);
    expect(prisma.paymentTerm.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ companyId, isDefault: true }),
    });
  });

  it('treats a payment term from another company as missing', async () => {
    await expect(service.update('foreign-term', { name: 'Changed' } as any))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.paymentTerm.findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign-term', companyId },
      select: { id: true },
    });
  });
});
