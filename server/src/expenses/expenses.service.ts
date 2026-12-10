import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationDispatchService } from '../notifications/notification-dispatch.service';
import { TenancyService } from '../tenancy/tenancy.service';

const FINANCE_CONFIG_KEY = 'finance-config';

@Injectable()
export class ExpensesService {
    constructor(
        private prisma: PrismaService,
        private notifications: NotificationDispatchService,
        private tenancy: TenancyService,
    ) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    /**
     * The approval threshold from Finance › Configuration.
     *
     * The screen says "expenses above this amount require manager approval" and
     * the value was stored, but no code read it: a submitted expense of any size
     * took the same path.
     */
    private async approvalThreshold(): Promise<number | null> {
        const row = await this.prisma.systemSetting
            .findUnique({ where: { key: this.tenancy.settingsKey(FINANCE_CONFIG_KEY) } })
            .catch(() => null);
        const raw = (row?.value as Record<string, unknown> | undefined)
            ?.approvalThreshold;
        const threshold = Number(raw);
        // Absent, blank or zero means "approve nothing automatically", which is
        // the behaviour every installation had before the setting was read.
        return Number.isFinite(threshold) && threshold > 0 ? threshold : null;
    }

    findAll(status?: string, projectId?: string) {
        return this.prisma.expense.findMany({
            where: {
                ...(status ? { status: status as any } : {}),
                ...(projectId ? { projectId } : {}),
                companyId: this.companyId(),
            },
            include: { project: true },
            orderBy: { date: 'desc' },
        });
    }

    async findOne(id: string) {
        const expense = await this.prisma.expense.findFirst({
            where: { id, companyId: this.companyId() },
            include: { project: true },
        });
        if (!expense) throw new NotFoundException('Expense not found');
        return expense;
    }

    /**
     * Applies the configured threshold to an expense being submitted.
     *
     * Only submissions at or below the threshold are affected, and only when a
     * threshold is configured — with none set (the default) nothing is
     * auto-approved and every expense goes to a manager, exactly as before.
     */
    private async withThreshold(data: any, amount: number) {
        if (String(data?.status) !== 'Submitted') return data;

        const threshold = await this.approvalThreshold();
        if (threshold === null || !Number.isFinite(amount) || amount > threshold) {
            return data;
        }

        return {
            ...data,
            status: 'Approved',
            approvedBy: `Auto-approved (at or below the ${threshold} approval threshold)`,
            approvedAt: new Date(),
        };
    }

    async create(data: any) {
        if (data?.projectId) await this.tenancy.assertProjectAccess(String(data.projectId), true);
        const withStatus = await this.withThreshold(data, Number(data?.amount));
        const { companyId: _ignored, ...safeData } = withStatus ?? {};
        const expense = await this.prisma.expense.create({
            data: { ...safeData, companyId: this.companyId() },
            include: { project: true },
        });
        this.announce(expense, String(data?.status ?? ''));
        return expense;
    }

    async update(id: string, data: any) {
        // The amount may not be in the patch, so the stored one decides.
        const existing = await this.prisma.expense.findFirst({
            where: { id, companyId: this.companyId() },
            select: { amount: true, status: true, projectId: true },
        });
        if (!existing) return this.findOne(id);
        if (existing.projectId) await this.tenancy.assertProjectAccess(existing.projectId, true);
        const amount = Number(data?.amount ?? existing?.amount);
        const withStatus = await this.withThreshold(data, amount);
        const { companyId: _ignoredCompany, projectId: _ignoredProject, ...safeData } = withStatus ?? {};
        const expense = await this.prisma.expense.update({
            where: { id },
            data: safeData,
            include: { project: true },
        });
        // Only a change of status is worth announcing; editing a description is
        // not something anyone asked to be notified about.
        if (existing?.status !== expense.status) {
            this.announce(expense, String(data?.status ?? ''));
        }
        return expense;
    }

    /**
     * Fires the notification rules configured for this expense's new status.
     * Deliberately not awaited: the expense is already saved, and a notification
     * problem must not turn a successful save into an error.
     */
    private announce(expense: any, requestedStatus: string) {
        const event =
            expense.status === 'Approved'
                ? 'expense.approved'
                : expense.status === 'Rejected'
                    ? 'expense.rejected'
                    : requestedStatus === 'Submitted'
                        ? 'expense.submitted'
                        : null;
        if (!event) return;

        void this.notifications.dispatch(event, {
            title:
                event === 'expense.approved'
                    ? 'Expense approved'
                    : event === 'expense.rejected'
                        ? 'Expense rejected'
                        : 'Expense submitted',
            message: `${expense.category} — ${expense.amount} (${expense.description})`,
            actionUrl: '/apps/finance/expenses',
            relatedId: expense.id,
            relatedType: 'Expense',
            vars: {
                category: expense.category,
                amount: expense.amount,
                description: expense.description,
                project: expense.project?.name ?? '',
            },
        });
    }

    async remove(id: string) {
        const current = await this.findOne(id);
        if (current.projectId) await this.tenancy.assertProjectAccess(current.projectId, true);
        return this.prisma.expense.delete({ where: { id } });
    }
}
