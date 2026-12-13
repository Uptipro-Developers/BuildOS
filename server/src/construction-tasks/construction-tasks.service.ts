import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ContractorAccessService } from '../contractor-access/contractor-access.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class ConstructionTasksService {
    constructor(
        private prisma: PrismaService,
        private contractorAccess: ContractorAccessService,
        private tenancy: TenancyService,
    ) { }

    private companyId() { return this.tenancy.currentCompanyId(); }

    private async companyTaskScope(projectId: string, edit = false): Promise<string[] | null> {
        const companyId = this.companyId();
        if (!companyId) return null;
        const project = await this.prisma.project.findUnique({
            where: { id: projectId },
            select: {
                ownerCompanyId: true,
                companyShares: {
                    where: { receivingCompanyId: companyId, status: 'active' },
                    select: { taskIds: true },
                },
            },
        });
        if (!project) throw new ForbiddenException('Project not found');
        if (project.ownerCompanyId === companyId) return null;
        if (edit) throw new ForbiddenException('Tasks on projects shared with your company are view-only');
        const share = project.companyShares[0];
        if (!share) throw new ForbiddenException('This project has not been shared with your company');
        return share.taskIds;
    }

    async findAll(projectId?: string, userId?: string) {
        const companyScope = projectId ? await this.companyTaskScope(projectId) : null;
        const allowedTaskIds = projectId ? await this.contractorAccess.allowedTaskIds(userId, projectId) : null;
        if (!projectId && this.companyId()) {
            const companyId = this.companyId()!;
            const [ownedProjects, shares] = await Promise.all([
                this.prisma.project.findMany({ where: { ownerCompanyId: companyId }, select: { id: true } }),
                this.prisma.projectCompanyShare.findMany({ where: { receivingCompanyId: companyId, status: 'active' }, select: { projectId: true, taskIds: true } }),
            ]);
            const ownedIds = ownedProjects.map((project) => project.id);
            const sharedTaskIds = shares.flatMap((share) => share.taskIds);
            return this.prisma.constructionTask.findMany({
                where: { OR: [{ projectId: { in: ownedIds } }, { id: { in: sharedTaskIds } }] },
                orderBy: { createdAt: 'asc' },
            });
        }
        return this.prisma.constructionTask.findMany({
            where: {
                ...(projectId ? { projectId } : {}),
                ...((companyScope ?? allowedTaskIds) ? { id: { in: companyScope ?? allowedTaskIds! } } : {}),
            },
            orderBy: { createdAt: 'asc' },
        });
    }

    async findOne(id: string, userId?: string) {
        const task = await this.prisma.constructionTask.findUniqueOrThrow({ where: { id } });
        const companyScope = await this.companyTaskScope(task.projectId);
        if (companyScope && !companyScope.includes(id)) throw new ForbiddenException('This task has not been shared with your company');
        const allowedTaskIds = await this.contractorAccess.allowedTaskIds(userId, task.projectId);
        if (allowedTaskIds && !allowedTaskIds.includes(id)) throw new ForbiddenException('This task is not assigned to you');
        return task;
    }

    async create(data: any, userId?: string) {
        await this.companyTaskScope(String(data.projectId), true);
        await this.contractorAccess.assertCanManage(userId, data.projectId);
        const task = await this.prisma.constructionTask.create({ data });
        await this.refreshShares(task.projectId);
        return task;
    }

    async update(id: string, data: any, userId?: string) {
        const current = await this.prisma.constructionTask.findUniqueOrThrow({ where: { id } });
        await this.companyTaskScope(current.projectId, true);
        await this.contractorAccess.assertCanManage(userId, current.projectId);
        const task = await this.prisma.constructionTask.update({ where: { id }, data });
        await this.refreshShares(task.projectId);
        return task;
    }

    async remove(id: string, userId?: string) {
        const current = await this.prisma.constructionTask.findUniqueOrThrow({ where: { id } });
        await this.companyTaskScope(current.projectId, true);
        await this.contractorAccessForDelete(userId, current.projectId);
        const task = await this.prisma.constructionTask.delete({ where: { id } });
        await this.refreshShares(task.projectId);
        return task;
    }

    private async contractorAccessForDelete(userId: string | undefined, projectId: string) {
        await this.contractorAccess.assertCanManage(userId, projectId);
    }

    private async refreshShares(projectId: string) {
        const tasks = await this.prisma.constructionTask.findMany({ where: { projectId } });
        await this.contractorAccess.syncProjectShares(projectId, tasks);
    }
}
