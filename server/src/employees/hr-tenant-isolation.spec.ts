import { BadRequestException } from '@nestjs/common';
import { EmployeesService } from './employees.service';
import { DepartmentsService } from '../departments/departments.service';
import { LeaveTypesService } from '../leave-types/leave-types.service';
import { ClaimTypesService } from '../claim-types/claim-types.service';

describe('HR foundation tenant isolation', () => {
  const companyId = 'company_a';
  const tenancy: any = {
    currentCompanyId: () => companyId,
    settingsKey: (key: string) => `${key}:${companyId}`,
  };

  it('filters departments, leave types and claim types by company', async () => {
    const prisma: any = {
      department: { findMany: jest.fn().mockResolvedValue([]) },
      leaveType: { findMany: jest.fn().mockResolvedValue([]) },
      claimType: { findMany: jest.fn().mockResolvedValue([]) },
    };
    await new DepartmentsService(prisma, tenancy).findAll();
    await new LeaveTypesService(prisma, tenancy).findAll();
    await new ClaimTypesService(prisma, tenancy).findAll();

    expect(prisma.department.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId } }));
    expect(prisma.leaveType.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId } }));
    expect(prisma.claimType.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId } }));
  });

  it('stamps a newly onboarded employee with the company', async () => {
    const prisma: any = {
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      department: { findFirst: jest.fn().mockResolvedValue({ id: 'dept-1' }) },
      employee: {
        create: jest.fn(({ data }: any) => Promise.resolve({
          id: 'emp-1', firstName: 'Ada', lastName: 'Okafor', ...data,
        })),
      },
    };
    const service = new EmployeesService(
      prisma,
      { create: jest.fn().mockResolvedValue(undefined) } as any,
      { sendEmployeeWelcomeEmail: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      tenancy,
    );

    await service.create({
      firstName: 'Ada', lastName: 'Okafor', email: 'ada@example.com',
      departmentId: 'dept-1', phone: '0800',
    });

    expect(prisma.employee.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ companyId, departmentId: 'dept-1' }),
    }));
  });

  it('rejects a department that belongs to another company', async () => {
    const prisma: any = {
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      department: { findFirst: jest.fn().mockResolvedValue(null) },
      employee: { create: jest.fn() },
    };
    const service = new EmployeesService(prisma, {} as any, {} as any, {} as any, tenancy);

    await expect(service.create({
      firstName: 'Ada', lastName: 'Okafor', email: 'ada@example.com',
      departmentId: 'foreign-department',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.employee.create).not.toHaveBeenCalled();
  });
});
