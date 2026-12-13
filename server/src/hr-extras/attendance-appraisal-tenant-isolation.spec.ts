import { HrExtrasService } from './hr-extras.service';

describe('attendance and appraisal tenant isolation', () => {
    const tenancy = { currentCompanyId: () => 'company-b' } as any;

    it('scopes attendance and appraisal lists to the active company', async () => {
        const prisma: any = {
            attendanceRecord: { findMany: jest.fn().mockResolvedValue([]) },
            appraisal: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new HrExtrasService(prisma, {} as any, tenancy);

        await service.findAllAttendance('employee-b', '2026-12-04');
        await service.findAllAppraisals('employee-b');

        expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'company-b', employeeId: 'employee-b' }),
        }));
        expect(prisma.appraisal.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b', employeeId: 'employee-b' },
        }));
    });

    it('stamps new records with the active company and ignores a supplied company id', async () => {
        const prisma: any = {
            employee: { findFirstOrThrow: jest.fn().mockResolvedValue({ id: 'employee-b' }) },
            attendanceRecord: { create: jest.fn(({ data }) => Promise.resolve(data)) },
            appraisal: { create: jest.fn(({ data }) => Promise.resolve(data)) },
        };
        const service = new HrExtrasService(prisma, {} as any, tenancy);

        await service.createAttendance({ employeeId: 'employee-b', companyId: 'company-a', employeeName: 'B', department: 'HR', date: new Date() });
        await service.createAppraisal({ employeeId: 'employee-b', companyId: 'company-a', employeeName: 'B', department: 'HR', period: '2026', reviewer: 'Lead', reviewDate: new Date() });

        expect(prisma.employee.findFirstOrThrow).toHaveBeenCalledWith({
            where: { id: 'employee-b', companyId: 'company-b' },
        });
        expect(prisma.attendanceRecord.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ companyId: 'company-b' }),
        });
        expect(prisma.appraisal.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ companyId: 'company-b' }),
        });
    });

    it('checks ownership before updating or deleting a record', async () => {
        const prisma: any = {
            attendanceRecord: {
                findFirstOrThrow: jest.fn().mockResolvedValue({ id: 'attendance-b' }),
                update: jest.fn().mockResolvedValue({ id: 'attendance-b' }),
                delete: jest.fn().mockResolvedValue({ id: 'attendance-b' }),
            },
            appraisal: {
                findFirstOrThrow: jest.fn().mockResolvedValue({ id: 'appraisal-b' }),
                update: jest.fn().mockResolvedValue({ id: 'appraisal-b' }),
                delete: jest.fn().mockResolvedValue({ id: 'appraisal-b' }),
            },
        };
        const service = new HrExtrasService(prisma, {} as any, tenancy);

        await service.updateAttendance('attendance-b', { status: 'present' });
        await service.deleteAttendance('attendance-b');
        await service.updateAppraisal('appraisal-b', { status: 'Completed' });
        await service.deleteAppraisal('appraisal-b');

        expect(prisma.attendanceRecord.findFirstOrThrow).toHaveBeenCalledWith({ where: { id: 'attendance-b', companyId: 'company-b' } });
        expect(prisma.appraisal.findFirstOrThrow).toHaveBeenCalledWith({ where: { id: 'appraisal-b', companyId: 'company-b' } });
    });
});
