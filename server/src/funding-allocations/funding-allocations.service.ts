import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class FundingAllocationsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    async findAll(projectId?: string) {
        if (projectId) await this.tenancy.assertProjectAccess(projectId, false, false);
        const projectIds = projectId ? [projectId] : await this.tenancy.accessibleProjectIds(false);
        return this.prisma.fundingAllocation.findMany({
            where: { projectId: { in: projectIds } },
            orderBy: { createdAt: 'asc' },
        });
    }

    async findOne(id: string) {
        const record = await this.prisma.fundingAllocation.findUniqueOrThrow({ where: { id } });
        await this.tenancy.assertProjectAccess(record.projectId, false, false);
        return record;
    }

    async create(data: any) {
        await this.tenancy.assertProjectAccess(String(data?.projectId ?? ''), true);
        return this.prisma.fundingAllocation.create({ data });
    }

    async update(id: string, data: any) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        const { projectId: _ignored, ...safeData } = data ?? {};
        return this.prisma.fundingAllocation.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.fundingAllocation.delete({ where: { id } });
    }
}
