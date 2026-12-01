import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ContractorAccessService } from '../contractor-access/contractor-access.service';

@Injectable()
export class ConstructionTasksService {
    constructor(private prisma: PrismaService, private contractorAccess: ContractorAccessService) { }

    async findAll(projectId?: string, userId?: string) {
        const allowedTaskIds = projectId ? await this.contractorAccess.allowedTaskIds(userId, projectId) : null;
        return this.prisma.constructionTask.findMany({
            where: {
                ...(projectId ? { projectId } : {}),
                ...(allowedTaskIds ? { id: { in: allowedTaskIds } } : {}),
            },
            orderBy: { createdAt: 'asc' },
        });
    }

    async findOne(id: string, userId?: string) {
        const task = await this.prisma.constructionTask.findUniqueOrThrow({ where: { id } });
        const allowedTaskIds = await this.contractorAccess.allowedTaskIds(userId, task.projectId);
        if (allowedTaskIds && !allowedTaskIds.includes(id)) throw new ForbiddenException('This task is not assigned to you');
        return task;
    }

    async create(data: any, userId?: string) {
        await this.contractorAccess.assertCanManage(userId, data.projectId);
        const task = await this.prisma.constructionTask.create({ data });
        await this.refreshShares(task.projectId);
        return task;
    }

    async update(id: string, data: any, userId?: string) {
        const current = await this.prisma.constructionTask.findUniqueOrThrow({ where: { id } });
        await this.contractorAccess.assertCanManage(userId, current.projectId);
        const task = await this.prisma.constructionTask.update({ where: { id }, data });
        await this.refreshShares(task.projectId);
        return task;
    }

    async remove(id: string, userId?: string) {
        const current = await this.prisma.constructionTask.findUniqueOrThrow({ where: { id } });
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
