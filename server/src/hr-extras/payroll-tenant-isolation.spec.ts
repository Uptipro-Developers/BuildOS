import { HrExtrasService } from './hr-extras.service';
import { PayrollPostingService } from '../finance-extras/payroll-posting.service';

describe('payroll tenant isolation', () => {
    const tenancy = { currentCompanyId: () => 'company-b' } as any;

    it('scopes HR payroll runs and payslips to the active company', async () => {
        const prisma: any = {
            payrollRun: { findMany: jest.fn().mockResolvedValue([]) },
            payslip: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new HrExtrasService(prisma, {} as any, tenancy);

        await service.findAllRuns('period-1');
        await service.findAllPayslips('employee-1');

        expect(prisma.payrollRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b', periodId: 'period-1' },
        }));
        expect(prisma.payslip.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b', employeeId: 'employee-1' },
        }));
    });

    it('scopes the Finance payroll overview to the active company', async () => {
        const prisma: any = {
            payrollRun: {
                findMany: jest.fn().mockResolvedValue([{
                    id: 'run-1',
                    code: 'PRL-001',
                    periodName: 'December 2026',
                    month: 12,
                    year: 2026,
                    status: 'Posted',
                    employeeCount: 1,
                    totalGross: 100,
                    totalNet: 80,
                    journalEntryId: 'journal-1',
                    entries: [],
                }]),
            },
            journalEntry: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new PayrollPostingService(prisma, {} as any, {} as any, tenancy);

        await service.overview();

        expect(prisma.payrollRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'company-b' }),
        }));
        expect(prisma.journalEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'company-b' }),
        }));
    });
});
