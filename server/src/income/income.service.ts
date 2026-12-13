import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class IncomeService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(status?: string, projectId?: string) {
        return this.prisma.income.findMany({
            where: {
                ...(status ? { status: status as any } : {}),
                ...(projectId ? { projectId } : {}),
                companyId: this.companyId(),
            },
            include: { project: true },
            orderBy: { date: 'desc' },
        });
    }

    findOne(id: string) {
        return this.prisma.income.findUniqueOrThrow({
            where: { id, companyId: this.companyId() },
            include: { project: true },
        });
    }

    async create(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.income.create({ data: { ...safeData, companyId: this.companyId() }, include: { project: true } });
    }

    async update(id: string, data: any) {
        const current = await this.findOne(id);
        if (current.projectId) await this.tenancy.assertProjectAccess(current.projectId, true);
        const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = data ?? {};
        return this.prisma.income.update({ where: { id }, data: safeData, include: { project: true } });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        if (current.projectId) await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.income.delete({ where: { id } });
    }
}
