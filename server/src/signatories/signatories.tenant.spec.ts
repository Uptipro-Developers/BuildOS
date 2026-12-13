import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SignatoriesService } from './signatories.service';

describe('SignatoriesService tenant isolation', () => {
  const companyId = 'company_a';
  const prisma: any = {
    signatory: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(({ data }: any) => Promise.resolve({ id: 'sig-1', ...data })),
    },
    user: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const service = new SignatoriesService(
    prisma,
    { currentCompanyId: () => companyId } as any,
  );

  beforeEach(() => jest.clearAllMocks());

  it('lists only the current company signatories', async () => {
    await service.findAll();
    expect(prisma.signatory.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { companyId },
    }));
  });

  it('does not accept a user from another company as a signatory', async () => {
    await expect(service.create({
      userId: 'foreign-user', department: 'Finance', role: 'Director',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign-user', companyId },
      select: { id: true },
    });
  });

  it('treats a signatory from another company as missing', async () => {
    await expect(service.remove('foreign-signatory')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.signatory.findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign-signatory', companyId },
      select: { id: true },
    });
  });
});
