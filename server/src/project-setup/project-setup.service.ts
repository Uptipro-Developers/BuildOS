import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ContractorAccessService } from '../contractor-access/contractor-access.service';
import { TenancyService } from '../tenancy/tenancy.service';

const SETUP_FIELDS = [
    'basicInfo',
    'projectType',
    'humanResources',
    'dailyReporting',
    'materials',
    'equipment',
    'calendar',
    'schedule',
    'setupComplete',
    'setupLocked',
    'currentStep',
    'completedSteps',
    'auditLog',
] as const;

function pickSetupData(body: any) {
    const data: Record<string, any> = {};
    for (const key of SETUP_FIELDS) {
        if (body?.[key] !== undefined) data[key] = body[key];
    }
    return data;
}

@Injectable()
export class ProjectSetupService {
    constructor(
        private prisma: PrismaService,
        private contractorAccess: ContractorAccessService,
        private tenancy: TenancyService,
    ) { }

    async findOne(projectId: string, userId?: string) {
        const setup = await this.prisma.projectSetup.findUnique({ where: { projectId } });
        if (!setup) return setup;
        const companyId = this.tenancy.currentCompanyId() || 'company_default';
        const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { ownerCompanyId: true } });
        if (project?.ownerCompanyId === companyId) return setup;
        const share = await this.prisma.projectCompanyShare.findUnique({
            where: { projectId_receivingCompanyId: { projectId, receivingCompanyId: companyId } },
            select: { taskIds: true, status: true },
        });
        if (!share || share.status !== 'active') throw new ForbiddenException('This project has not been shared with your company');
        const schedule = (setup.schedule ?? {}) as any;
        const allowed = new Set(share.taskIds);
        return {
            ...setup,
            // Shared companies receive project basics and their task slice, not
            // the owning company's HR, costs, materials or setup configuration.
            humanResources: null,
            materials: null,
            equipment: null,
            dailyReporting: null,
            schedule: {
                ...schedule,
                tasks: Array.isArray(schedule.tasks) ? schedule.tasks.filter((task: any) => allowed.has(String(task?.id ?? ''))) : [],
                resourceAssignments: Array.isArray(schedule.resourceAssignments)
                    ? schedule.resourceAssignments.filter((assignment: any) => allowed.has(String(assignment?.taskId ?? '')))
                    : [],
            },
        };
    }

    async save(projectId: string, body: any, userId?: string) {
        await this.tenancy.assertProjectAccess(projectId, true);
        const data = pickSetupData(body);
        const setup = await this.prisma.projectSetup.upsert({
            where: { projectId },
            create: { projectId, ...data },
            update: data,
        });
        const schedule = (data.schedule ?? (setup.schedule as any)) as any;
        if (schedule?.tasks) await this.contractorAccess.syncProjectShares(projectId, schedule.tasks);
        return setup;
    }

    async lock(projectId: string, performedBy?: string, userId?: string) {
        await this.assertCompanyCanEdit(projectId, userId);
        const existing = await this.prisma.projectSetup.findUnique({ where: { projectId } });
        const auditLog = Array.isArray(existing?.auditLog) ? [...(existing!.auditLog as any[])] : [];
        auditLog.push({
            action: 'locked',
            performedBy: performedBy || 'Project Manager',
            performedAt: new Date().toISOString(),
            reason: 'Baseline locked',
        });
        return this.prisma.projectSetup.upsert({
            where: { projectId },
            create: { projectId, setupLocked: true, setupComplete: true, auditLog },
            update: { setupLocked: true, setupComplete: true, auditLog },
        });
    }

    async unlock(projectId: string, reason: string, performedBy?: string, userId?: string) {
        await this.assertCompanyCanEdit(projectId, userId);
        const existing = await this.prisma.projectSetup.findUnique({ where: { projectId } });
        const auditLog = Array.isArray(existing?.auditLog) ? [...(existing!.auditLog as any[])] : [];
        auditLog.push({
            action: 'unlocked',
            performedBy: performedBy || 'Project Manager',
            performedAt: new Date().toISOString(),
            reason: reason || 'Baseline unlocked',
        });
        return this.prisma.projectSetup.upsert({
            where: { projectId },
            create: { projectId, setupLocked: false, auditLog },
            update: { setupLocked: false, auditLog },
        });
    }

    private async assertCompanyCanEdit(projectId: string, userId?: string) {
        await this.tenancy.assertProjectAccess(projectId, true);
    }
}
