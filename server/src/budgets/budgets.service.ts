import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BudgetsService {
    constructor(private prisma: PrismaService) { }

    findAll(status?: string, scope?: string) {
        return this.prisma.budget.findMany({
            where: {
                ...(status ? { status: status as any } : {}),
                ...(scope ? { scope: scope as any } : {}),
            },
            include: { project: true },
            orderBy: { createdAt: 'desc' },
        });
    }

    findOne(id: string) {
        return this.prisma.budget.findUniqueOrThrow({
            where: { id },
            include: { project: true },
        });
    }

    async breakdown(projectId?: string) {
        const [expenses, budgets] = await Promise.all([
            this.prisma.expense.groupBy({
                by: ['category'],
                where: projectId ? { projectId } : {},
                _sum: { amount: true },
            }),
            this.prisma.budget.findMany({
                where: projectId ? { projectId } : {},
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
        const existing = await this.prisma.budget.findFirst({ where: { projectId, scope: 'Project', status: { not: 'Closed' } } });
        if (existing) return this.prisma.budget.update({ where: { id: existing.id }, data: { totalBudget, period }, include: { project: true } });
        return this.prisma.budget.create({ data: { name: `${project.name} Estimate`, projectId, scope: 'Project', totalBudget, period }, include: { project: true } });
    }

    create(data: any) {
        return this.prisma.budget.create({ data, include: { project: true } });
    }

    update(id: string, data: any) {
        return this.prisma.budget.update({ where: { id }, data, include: { project: true } });
    }

    remove(id: string) {
        return this.prisma.budget.delete({ where: { id } });
    }
}
