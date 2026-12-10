import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class ResourcePlanningService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(projectId?: string) {
        return this.prisma.resourcePlan.findMany({
            where: { companyId: this.companyId(), ...(projectId ? { projectId } : {}) },
            orderBy: { createdAt: 'desc' },
        });
    }
    findOne(id: string) { return this.prisma.resourcePlan.findFirst({ where: { id, companyId: this.companyId() } }); }
    async create(data: any) { if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true); const { companyId: _ignored, ...safeData } = data ?? {}; return this.prisma.resourcePlan.create({ data: { ...safeData, companyId: this.companyId() } }); }
    async update(id: string, data: any) { await this.prisma.resourcePlan.findFirstOrThrow({ where: { id, companyId: this.companyId() } }); const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = data ?? {}; return this.prisma.resourcePlan.update({ where: { id }, data: safeData }); }
    async remove(id: string) { await this.prisma.resourcePlan.findFirstOrThrow({ where: { id, companyId: this.companyId() } }); return this.prisma.resourcePlan.delete({ where: { id } }); }
}
