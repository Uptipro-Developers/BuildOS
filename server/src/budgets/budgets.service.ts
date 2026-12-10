import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class BudgetsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(status?: string, scope?: string) {
        return this.prisma.budget.findMany({
            where: {
                ...(status ? { status: status as any } : {}),
                ...(scope ? { scope: scope as any } : {}),
                companyId: this.companyId(),
            },
            include: { project: true },
            orderBy: { createdAt: 'desc' },
        });
    }

    async findOne(id: string) {
        const budget = await this.prisma.budget.findFirst({
            where: { id, companyId: this.companyId() },
            include: { project: true },
        });
        if (!budget) throw new NotFoundException('Budget not found');
        return budget;
    }

    async breakdown(projectId?: string) {
        if (projectId) await this.tenancy.assertProjectAccess(projectId, false, false);
        const projectIds = projectId ? [projectId] : await this.tenancy.accessibleProjectIds(false);
        const [expenses, budgets] = await Promise.all([
            this.prisma.expense.groupBy({
                by: ['category'],
                where: { projectId: { in: projectIds } },
                _sum: { amount: true },
            }),
            this.prisma.budget.findMany({
                where: { companyId: this.companyId(), ...(projectId ? { projectId } : {}) },
            }),
        ]);
        const totalBudgeted = budgets.reduce((sum, b) => sum + b.totalBudget, 0);
        const totalActual = expenses.reduce((sum, e) => sum + (e._sum.amount ?? 0), 0);

        if (expenses.length === 0) {
            return budgets.map((b) => ({
                category: b.name,
                budgeted: b.totalBudget,
                actual: b.spent,
            }));
        }

        return expenses.map((e) => {
            const actual = e._sum.amount ?? 0;
            return {
                category: e.category,
                budgeted: totalActual > 0 ? (actual / totalActual) * totalBudgeted : 0,
                actual,
            };
        });
    }

    /** Creates or refreshes the Finance budget baseline from Projects' live estimate. */
    async fromProjectEstimate(projectId: string, period = `FY${new Date().getFullYear()}`) {
        await this.tenancy.assertProjectAccess(projectId, true);
        const project = await this.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
        const levels = await this.prisma.projectBoqLevel.findMany({
            where: { projectId },
            include: { items: { where: { parentItemId: null }, include: { components: true } } },
        });
        const totalBudget = levels.flatMap((level) => level.items).reduce((sum, item) => {
            const unitRate = item.components.length
                ? item.components.reduce((componentSum, component) => componentSum + component.quantity * component.unitRate * (1 + component.wastagePct / 100), 0)
                : item.unitRate;
            return sum + item.quantity * unitRate;
        }, 0);
        if (totalBudget <= 0) throw new BadRequestException('Add project estimate items before creating a Finance budget.');
        const existing = await this.prisma.budget.findFirst({ where: { companyId: this.companyId(), projectId, scope: 'Project', status: { not: 'Closed' } } });
        if (existing) return this.prisma.budget.update({ where: { id: existing.id }, data: { totalBudget, period }, include: { project: true } });
        return this.prisma.budget.create({ data: { companyId: this.companyId(), name: `${project.name} Estimate`, projectId, scope: 'Project', totalBudget, period }, include: { project: true } });
    }

    async create(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.budget.create({ data: { ...safeData, companyId: this.companyId() }, include: { project: true } });
    }

    async update(id: string, data: any) {
        const current = await this.findOne(id);
        if (current.projectId) await this.tenancy.assertProjectAccess(current.projectId, true);
        const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = data ?? {};
        return this.prisma.budget.update({ where: { id }, data: safeData, include: { project: true } });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        if (current.projectId) await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.budget.delete({ where: { id } });
    }
}
