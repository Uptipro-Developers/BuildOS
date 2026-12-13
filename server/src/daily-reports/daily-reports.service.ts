import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class DailyReportsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    private async assertProjectAccess(projectId: string, edit = false) {
        const companyId = this.companyId();
        const project = await this.prisma.project.findUnique({
            where: { id: projectId },
            select: {
                ownerCompanyId: true,
                companyShares: {
                    where: { receivingCompanyId: companyId, status: 'active' },
                    select: { id: true },
                },
            },
        });
        if (!project) throw new ForbiddenException('Project not found');
        if (project.ownerCompanyId === companyId) return;
        if (!edit && project.companyShares.length > 0) return;
        throw new ForbiddenException(edit
            ? 'Daily reports on projects shared with your company are view-only'
            : 'This project has not been shared with your company');
    }

    async findAll(projectId?: string) {
        if (projectId) {
            await this.assertProjectAccess(projectId);
            return this.prisma.dailyReport.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
        }
        const projects = await this.prisma.project.findMany({
            where: {
                OR: [
                    { ownerCompanyId: this.companyId() },
                    { companyShares: { some: { receivingCompanyId: this.companyId(), status: 'active' } } },
                ],
            },
            select: { id: true },
        });
        return this.prisma.dailyReport.findMany({
            where: { projectId: { in: projects.map((project) => project.id) } },
            orderBy: { createdAt: 'asc' },
        });
    }

    async findOne(id: string) {
        const report = await this.prisma.dailyReport.findUniqueOrThrow({ where: { id } });
        await this.assertProjectAccess(report.projectId);
        return report;
    }

    async create(data: any) {
        await this.assertProjectAccess(String(data?.projectId ?? ''), true);
        return this.prisma.dailyReport.create({ data });
    }

    async update(id: string, data: any) {
        const current = await this.prisma.dailyReport.findUniqueOrThrow({ where: { id } });
        await this.assertProjectAccess(current.projectId, true);
        const { projectId: _ignored, ...safeData } = data ?? {};
        return this.prisma.dailyReport.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        const current = await this.prisma.dailyReport.findUniqueOrThrow({ where: { id } });
        await this.assertProjectAccess(current.projectId, true);
        return this.prisma.dailyReport.delete({ where: { id } });
    }
}
