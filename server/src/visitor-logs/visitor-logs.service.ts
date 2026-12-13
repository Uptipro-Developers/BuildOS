import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class VisitorLogsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    async findAll(projectId?: string) {
        if (projectId) await this.tenancy.assertProjectAccess(projectId, false, false);
        const projectIds = projectId ? [projectId] : await this.tenancy.accessibleProjectIds(false);
        return this.prisma.visitorLog.findMany({
            where: { projectId: { in: projectIds } },
            orderBy: { date: 'desc' },
        });
    }

    async findOne(id: string) {
        const record = await this.prisma.visitorLog.findUniqueOrThrow({ where: { id } });
        await this.tenancy.assertProjectAccess(record.projectId, false, false);
        return record;
    }

    async create(data: any) {
        await this.tenancy.assertProjectAccess(String(data?.projectId ?? ''), true);
        return this.prisma.visitorLog.create({ data });
    }

    async update(id: string, data: any) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        const { projectId: _ignored, ...safeData } = data ?? {};
        return this.prisma.visitorLog.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.visitorLog.delete({ where: { id } });
    }
}
