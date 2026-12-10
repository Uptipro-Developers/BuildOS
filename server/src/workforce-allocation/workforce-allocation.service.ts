import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class WorkforceAllocationService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(employeeId?: string, projectId?: string) {
        return this.prisma.workforceAllocation.findMany({
            where: {
                ...(employeeId ? { employeeId } : {}),
                ...(projectId ? { projectId } : {}),
                companyId: this.companyId(),
            },
            orderBy: { createdAt: 'desc' },
        });
    }
    findOne(id: string) { return this.prisma.workforceAllocation.findFirst({ where: { id, companyId: this.companyId() } }); }
    async create(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        if (data?.employeeId) await this.prisma.employee.findFirstOrThrow({ where: { id: String(data.employeeId), companyId: this.companyId() } });
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.workforceAllocation.create({ data: { ...safeData, companyId: this.companyId() } });
    }
    async update(id: string, data: any) {
        await this.prisma.workforceAllocation.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
        const { companyId: _ignoredCompany, projectId: _ignoredProject, employeeId: _ignoredEmployee, ...safeData } = data ?? {};
        return this.prisma.workforceAllocation.update({ where: { id }, data: safeData });
    }
    async remove(id: string) {
        await this.prisma.workforceAllocation.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
        return this.prisma.workforceAllocation.delete({ where: { id } });
    }
}
