import { BadRequestException } from '@nestjs/common';
import { LeaveRequestsService } from './leave-requests.service';
import { LeaveBalanceService } from './leave-balance.service';
import { ClaimsService } from '../claims/claims.service';

describe('Leave and claims tenant isolation', () => {
  const companyId = 'company_a';
  const tenancy: any = {
    currentCompanyId: () => companyId,
    settingsKey: (key: string) => `${key}:${companyId}`,
  };

  it('filters leave requests and claims by company', async () => {
    const prisma: any = {
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      claim: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const leave = new LeaveRequestsService(prisma, {} as any, {} as any, {} as any, {} as any, tenancy);
    const claims = new ClaimsService(prisma, tenancy);

    await leave.findAll();
    await claims.findAll();

    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ companyId }),
    }));
    expect(prisma.claim.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ companyId }),
    }));
  });

  it('rejects a leave request for an employee outside the company', async () => {
    const prisma: any = {
      employee: { findFirst: jest.fn().mockResolvedValue(null) },
      leaveRequest: { create: jest.fn() },
    };
    const leaveBalance: any = { calculateWorkingDays: jest.fn().mockReturnValue(1) };
    const service = new LeaveRequestsService(prisma, leaveBalance, {} as any, {} as any, {} as any, tenancy);

    await expect(service.create({
      employeeId: 'foreign-employee', leaveTypeId: 'leave-1',
      handoverEmployeeId: 'employee-2', startDate: '2026-12-10', endDate: '2026-12-10',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('rejects a claim using another company’s employee or claim type', async () => {
    const prisma: any = {
      employee: { findFirst: jest.fn().mockResolvedValue(null) },
      claimType: { findFirst: jest.fn().mockResolvedValue({ id: 'claim-type-1' }) },
      claim: { create: jest.fn() },
    };
    const service = new ClaimsService(prisma, tenancy);

    await expect(service.create({
      employeeId: 'foreign-employee', claimTypeId: 'claim-type-1', amount: 100,
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.claim.create).not.toHaveBeenCalled();
  });

  it('calculates balances only from the company’s leave records', async () => {
    const prisma: any = {
      leaveType: { findFirst: jest.fn().mockResolvedValue({ id: 'leave-1', name: 'Annual', daysAllowed: 20, carryOver: false, maxCarryOver: 0, gradeEntitlements: {} }) },
      employee: { findFirst: jest.fn().mockResolvedValue({ gradeLevel: null }) },
      leaveRequest: { aggregate: jest.fn().mockResolvedValue({ _sum: { days: 2 } }) },
    };
    const service = new LeaveBalanceService(prisma, tenancy);
    await service.getLeaveBalance('employee-1', 'leave-1');
    expect(prisma.leaveRequest.aggregate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ companyId }),
    }));
  });
});
