import { ForbiddenException } from '@nestjs/common';
import { TenancyService } from './tenancy.service';
import { DocumentFoldersService } from '../document-folders/document-folders.service';
import { HumanResourcesService } from '../human-resources/human-resources.service';
import { ProjectSetupService } from '../project-setup/project-setup.service';
import { BudgetsService } from '../budgets/budgets.service';
import { ConstructionIssuesService } from '../construction-issues/construction-issues.service';
import { IncomeService } from '../income/income.service';
import { ExpensesService } from '../expenses/expenses.service';
import { CommunicationsService } from '../communications/communications.service';
import { ConstructionCalendarsService } from '../construction-calendars/construction-calendars.service';
import { ConstructionBaselinesService } from '../construction-baselines/construction-baselines.service';
import { WorkforceAllocationService } from '../workforce-allocation/workforce-allocation.service';
import { ConstructionExtrasService } from '../construction-extras/construction-extras.service';
import { ConstructionSettingsService } from '../construction-settings/construction-settings.service';
import { FundingAllocationsService } from '../funding-allocations/funding-allocations.service';
import { FundingReleasesService } from '../funding-releases/funding-releases.service';
import { DisbursementsService } from '../disbursements/disbursements.service';
import { ResourceAllocationService } from '../resource-planning/resource-allocation.service';
import { ProjectBoqService } from '../project-boq/project-boq.service';
import { ResourcePlanningService } from '../resource-planning/resource-planning.service';
import { TasksService } from '../tasks/tasks.service';
import { StakeholdersService } from '../stakeholders/stakeholders.service';
import { ReportBuilderService } from '../reports/report-builder.service';

describe('project child tenant isolation', () => {
    it('returns only project ids available to the active company', async () => {
        const prisma: any = {
            project: { findMany: jest.fn().mockResolvedValue([{ id: 'owned' }, { id: 'shared' }]) },
        };
        const tenancy = new TenancyService(prisma);

        const ids = await tenancy.runWithCompany('company-b', () => tenancy.accessibleProjectIds());

        expect(ids).toEqual(['owned', 'shared']);
        expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                OR: [
                    { ownerCompanyId: 'company-b' },
                    { companyShares: { some: { receivingCompanyId: 'company-b', status: 'active' } } },
                ],
            },
        }));
    });

    it('does not expose owner-only project children from shared projects', async () => {
        const tenancy: any = {
            assertProjectAccess: jest.fn().mockRejectedValue(new ForbiddenException('not available')),
            accessibleProjectIds: jest.fn(),
        };
        const folders = new DocumentFoldersService({} as any, tenancy);
        const resources = new HumanResourcesService({} as any, tenancy);

        await expect(folders.findAll('shared-project')).rejects.toBeInstanceOf(ForbiddenException);
        await expect(resources.findAll('shared-project')).rejects.toBeInstanceOf(ForbiddenException);
        expect(tenancy.assertProjectAccess).toHaveBeenCalledWith('shared-project', false, false);
    });

    it('filters unscoped document lists by owned project ids', async () => {
        const prisma: any = {
            documentFolder: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = {
            accessibleProjectIds: jest.fn().mockResolvedValue(['project-b']),
        };
        const service = new DocumentFoldersService(prisma, tenancy);

        await service.findAll();

        expect(prisma.documentFolder.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: { in: ['project-b'] } },
        }));
    });

    it('reduces shared project setup to basics and explicitly shared tasks', async () => {
        const prisma: any = {
            projectSetup: {
                findUnique: jest.fn().mockResolvedValue({
                    projectId: 'shared-project',
                    humanResources: [{ id: 'private-person' }],
                    materials: [{ id: 'private-material' }],
                    equipment: [{ id: 'private-equipment' }],
                    dailyReporting: { private: true },
                    schedule: {
                        tasks: [{ id: 'task-1' }, { id: 'task-2' }],
                        resourceAssignments: [{ taskId: 'task-1' }, { taskId: 'task-2' }],
                    },
                }),
            },
            project: { findUnique: jest.fn().mockResolvedValue({ ownerCompanyId: 'company-a' }) },
            projectCompanyShare: {
                findUnique: jest.fn().mockResolvedValue({ status: 'active', taskIds: ['task-2'] }),
            },
        };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new ProjectSetupService(prisma, {} as any, tenancy);

        const result: any = await service.findOne('shared-project');

        expect(result.humanResources).toBeNull();
        expect(result.materials).toBeNull();
        expect(result.equipment).toBeNull();
        expect(result.dailyReporting).toBeNull();
        expect(result.schedule.tasks).toEqual([{ id: 'task-2' }]);
        expect(result.schedule.resourceAssignments).toEqual([{ taskId: 'task-2' }]);
    });

    it('scopes budgets by company even when they are not attached to a project', async () => {
        const prisma: any = { budget: { findMany: jest.fn().mockResolvedValue([]) } };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new BudgetsService(prisma, tenancy);

        await service.findAll('Active');

        expect(prisma.budget.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'company-b', status: 'Active' }),
        }));
    });

    it('filters project controls by owned project ids', async () => {
        const prisma: any = { constructionIssue: { findMany: jest.fn().mockResolvedValue([]) } };
        const tenancy: any = { accessibleProjectIds: jest.fn().mockResolvedValue(['project-b']) };
        const service = new ConstructionIssuesService(prisma, tenancy);

        await service.findAll();

        expect(prisma.constructionIssue.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: { in: ['project-b'] } },
        }));
    });

    it('scopes standalone expenses and income to the active company', async () => {
        const prisma: any = {
            expense: { findMany: jest.fn().mockResolvedValue([]) },
            income: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const expenses = new ExpensesService(prisma, {} as any, tenancy);
        const income = new IncomeService(prisma, tenancy);

        await expenses.findAll();
        await income.findAll();

        expect(prisma.expense.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b' },
        }));
        expect(prisma.income.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b' },
        }));
    });

    it('filters communications, calendars, and baselines by owned projects', async () => {
        const prisma: any = {
            communicationLog: { findMany: jest.fn().mockResolvedValue([]) },
            constructionCalendar: { findMany: jest.fn().mockResolvedValue([]) },
            constructionBaseline: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = { accessibleProjectIds: jest.fn().mockResolvedValue(['project-b']) };

        await new CommunicationsService(prisma, tenancy).findAll();
        await new ConstructionCalendarsService(prisma, tenancy).findAll();
        await new ConstructionBaselinesService(prisma, tenancy).findAll();

        const expected = expect.objectContaining({ where: { projectId: { in: ['project-b'] } } });
        expect(prisma.communicationLog.findMany).toHaveBeenCalledWith(expected);
        expect(prisma.constructionCalendar.findMany).toHaveBeenCalledWith(expected);
        expect(prisma.constructionBaseline.findMany).toHaveBeenCalledWith(expected);
    });

    it('scopes workforce allocation and Construction Extras by company', async () => {
        const prisma: any = {
            workforceAllocation: { findMany: jest.fn().mockResolvedValue([]) },
            projectDocument: { findMany: jest.fn().mockResolvedValue([]) },
            constructionApproval: { findMany: jest.fn().mockResolvedValue([]) },
            timeline: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = {
            currentCompanyId: () => 'company-b',
            settingsKey: (key: string) => `${key}:company-b`,
        };

        await new WorkforceAllocationService(prisma, tenancy).findAll();
        const extras = new ConstructionExtrasService(prisma, tenancy);
        await extras.findAllDocs();
        await extras.findAllApprovals();
        await extras.findAllTimelines();

        expect(prisma.workforceAllocation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-b' } }));
        expect(prisma.projectDocument.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-b' } }));
        expect(prisma.constructionApproval.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-b' } }));
        expect(prisma.timeline.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-b' } }));
    });

    it('scopes construction settings and project sectors by company', async () => {
        const prisma: any = {
            constructionSetting: { findMany: jest.fn().mockResolvedValue([]) },
            projectSector: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new ConstructionSettingsService(prisma, tenancy);

        await service.findAll();
        await service.findProjectSectors();

        expect(prisma.constructionSetting.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b' },
        }));
        expect(prisma.projectSector.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b' },
        }));
    });

    it('filters funding records by owned projects', async () => {
        const prisma: any = {
            fundingAllocation: { findMany: jest.fn().mockResolvedValue([]) },
            fundingRelease: { findMany: jest.fn().mockResolvedValue([]) },
            disbursement: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = { accessibleProjectIds: jest.fn().mockResolvedValue(['project-b']) };

        await new FundingAllocationsService(prisma, tenancy).findAll();
        await new FundingReleasesService(prisma, tenancy).findAll();
        await new DisbursementsService(prisma, tenancy).findAll();

        const expected = expect.objectContaining({ where: { projectId: { in: ['project-b'] } } });
        expect(prisma.fundingAllocation.findMany).toHaveBeenCalledWith(expected);
        expect(prisma.fundingRelease.findMany).toHaveBeenCalledWith(expected);
        expect(prisma.disbursement.findMany).toHaveBeenCalledWith(expected);
    });

    it('scopes resource allocation to the active company', async () => {
        const prisma: any = { resourceAllocation: { findMany: jest.fn().mockResolvedValue([]) } };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new ResourceAllocationService(prisma, tenancy);

        await service.findAll({ status: 'active' });

        expect(prisma.resourceAllocation.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b', status: 'active' },
        }));
    });

    it('checks project access before returning BOQ records', async () => {
        const prisma: any = { projectBoqLevel: { findMany: jest.fn().mockResolvedValue([]) } };
        const tenancy: any = { assertProjectAccess: jest.fn().mockResolvedValue(undefined) };
        const service = new ProjectBoqService(prisma, tenancy);

        await service.list('project-b');

        expect(tenancy.assertProjectAccess).toHaveBeenCalledWith('project-b', false, false);
        expect(prisma.projectBoqLevel.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { projectId: 'project-b' } }));
    });

    it('scopes standalone resource plans to the active company', async () => {
        const prisma: any = { resourcePlan: { findMany: jest.fn().mockResolvedValue([]) } };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new ResourcePlanningService(prisma, tenancy);

        await service.findAll();

        expect(prisma.resourcePlan.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-b' } }));
    });

    it('scopes general tasks to the active company', async () => {
        const prisma: any = {
            task: {
                findMany: jest.fn().mockResolvedValue([]),
                count: jest.fn().mockResolvedValue(0),
            },
        };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new TasksService(prisma, tenancy);

        await service.findAll('todo');

        expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b', status: 'todo' },
        }));
        expect(prisma.task.count).toHaveBeenCalledWith({ where: { companyId: 'company-b', status: 'todo' } });
    });

    it('filters stakeholder lists to owned projects', async () => {
        const prisma: any = { stakeholder: { findMany: jest.fn().mockResolvedValue([]) } };
        const tenancy: any = { accessibleProjectIds: jest.fn().mockResolvedValue(['project-b']) };
        const service = new StakeholdersService(prisma, {} as any, tenancy);

        await service.findAll();

        expect(prisma.stakeholder.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: { in: ['project-b'] } },
        }));
    });

    it('scopes HR report aggregates to the active company', async () => {
        const prisma: any = {
            employee: {
                count: jest.fn().mockResolvedValue(0),
                groupBy: jest.fn().mockResolvedValue([]),
            },
            leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const tenancy: any = { currentCompanyId: () => 'company-b' };
        const service = new ReportBuilderService(prisma, tenancy);

        await service.generateHRSummary();

        expect(prisma.employee.count).toHaveBeenCalledWith({ where: { companyId: 'company-b' } });
        expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'company-b', status: 'approved' },
        }));
    });
});
