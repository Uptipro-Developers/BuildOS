import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class FundingReleasesService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    async findAll(projectId?: string) {
        if (projectId) await this.tenancy.assertProjectAccess(projectId, false, false);
        const projectIds = projectId ? [projectId] : await this.tenancy.accessibleProjectIds(false);
        return this.prisma.fundingRelease.findMany({
            where: { projectId: { in: projectIds } },
            orderBy: { createdAt: 'asc' },
        });
    }

    async findOne(id: string) {
        const record = await this.prisma.fundingRelease.findUniqueOrThrow({ where: { id } });
        await this.tenancy.assertProjectAccess(record.projectId, false, false);
        return record;
    }

    async create(data: any) {
        const projectId = String(data?.projectId ?? '');
        await this.tenancy.assertProjectAccess(projectId, true);
        const allocation = await this.prisma.fundingAllocation.findFirst({
            where: { id: String(data?.allocationId ?? ''), projectId },
            select: { id: true },
        });
        if (!allocation) throw new BadRequestException('Funding allocation does not belong to this project');
        return this.prisma.fundingRelease.create({ data });
    }

    async update(id: string, data: any) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        const { projectId: _ignored, allocationId: _ignoredAllocation, ...safeData } = data ?? {};
        return this.prisma.fundingRelease.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.fundingRelease.delete({ where: { id } });
    }
}
