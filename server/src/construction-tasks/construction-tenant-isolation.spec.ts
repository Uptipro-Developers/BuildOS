import { ConstructionTasksService } from './construction-tasks.service';
import { VendorsService } from '../vendors/vendors.service';
import { DailyReportsService } from '../daily-reports/daily-reports.service';

describe('construction tenant isolation', () => {
    const tenancy = { currentCompanyId: () => 'company-b' } as any;

    it('returns owned tasks plus only task ids explicitly shared with the company', async () => {
        const prisma: any = {
            project: { findMany: jest.fn().mockResolvedValue([{ id: 'owned-project' }]) },
            projectCompanyShare: {
                findMany: jest.fn().mockResolvedValue([{ projectId: 'shared-project', taskIds: ['shared-task'] }]),
            },
            constructionTask: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new ConstructionTasksService(prisma, {} as any, tenancy);

        await service.findAll(undefined, 'user-b');

        expect(prisma.constructionTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                OR: [
                    { projectId: { in: ['owned-project'] } },
                    { id: { in: ['shared-task'] } },
                ],
            },
        }));
    });

    it('limits a shared project to its selected task ids', async () => {
        const prisma: any = {
            project: {
                findUnique: jest.fn().mockResolvedValue({
                    ownerCompanyId: 'company-a',
                    companyShares: [{ taskIds: ['shared-task'] }],
                }),
            },
            constructionTask: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const contractorAccess = { allowedTaskIds: jest.fn().mockResolvedValue(null) } as any;
        const service = new ConstructionTasksService(prisma, contractorAccess, tenancy);

        await service.findAll('shared-project', 'user-b');

        expect(prisma.constructionTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'shared-project', id: { in: ['shared-task'] } },
        }));
    });

    it('scopes contractor catalogue reads and stamps writes with the active company', async () => {
        const prisma: any = {
            vendor: {
                findMany: jest.fn().mockResolvedValue([]),
                create: jest.fn(({ data }) => Promise.resolve(data)),
            },
        };
        const service = new VendorsService(prisma, tenancy);

        await service.findAll();
        await service.create({ name: 'Contractor B', trade: 'Civil', companyId: 'company-a' });

        expect(prisma.vendor.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b' },
        }));
        expect(prisma.vendor.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ name: 'Contractor B', companyId: 'company-b' }),
        });
    });

    it('limits the daily report index to owned and actively shared projects', async () => {
        const prisma: any = {
            project: { findMany: jest.fn().mockResolvedValue([{ id: 'project-b' }, { id: 'shared-project' }]) },
            dailyReport: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new DailyReportsService(prisma, tenancy);

        await service.findAll();

        expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                OR: [
                    { ownerCompanyId: 'company-b' },
                    { companyShares: { some: { receivingCompanyId: 'company-b', status: 'active' } } },
                ],
            },
        }));
        expect(prisma.dailyReport.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: { in: ['project-b', 'shared-project'] } },
        }));
    });
});
