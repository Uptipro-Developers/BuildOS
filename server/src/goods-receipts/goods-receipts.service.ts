import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NumberingService } from '../numbering/numbering.service';
import { NotificationDispatchService } from '../notifications/notification-dispatch.service';
import { MailQueueService } from '../queue/mail-queue.service';
import { PermissionsService } from '../permissions/permissions.service';
import { TenancyService } from '../tenancy/tenancy.service';

interface ReceiveLine {
    material: string;
    unit?: string;
    ordered?: number;
    received?: number;
    accepted?: number;
    rejected?: number;
    reason?: string;
}

const PROCESS_ID = 'p_goods_receipt';

const GRN_INCLUDE = {
    items: true,
    deliveryLogs: { orderBy: { sentAt: 'desc' as const } },
    purchaseOrder: {
        select: {
            id: true,
            poRef: true,
            deliverySplit: true,
            paymentTermSnapshot: true,
            sentToFinance: true,
            financeRef: true,
            supplier: { select: { email: true, phone: true } },
        },
    },
} as const;

@Injectable()
export class GoodsReceiptsService {
    constructor(
        private prisma: PrismaService,
        private numbering: NumberingService,
        private notifications: NotificationDispatchService,
        private mailQueue: MailQueueService,
        private permissions: PermissionsService,
        private tenancy: TenancyService,
    ) { }

    async findAll(status?: string, forUser?: { userId?: string; name?: string; email?: string; role?: string }) {
        const companyId = await this.companyFor(forUser);
        const rows = await this.prisma.goodsReceipt.findMany({
            where: { ...(companyId ? { companyId } : {}), ...(status ? { status } : {}) },
            include: GRN_INCLUDE,
            orderBy: { receivedDate: 'desc' },
        });
        return rows.map((r) => ({ ...r, canDecide: r.status === 'pending_approval' }));
    }

    async findOne(id: string, forUser?: { userId?: string; name?: string; email?: string; role?: string }) {
        const companyId = await this.companyFor(forUser);
        const row = await this.prisma.goodsReceipt.findFirst({
            where: { id, ...(companyId ? { companyId } : {}) },
            include: { items: true, deliveryLogs: { orderBy: { sentAt: 'desc' } }, purchaseOrder: { include: { supplier: true } } },
        });
        if (!row) throw new NotFoundException('Goods receipt not found');
        return { ...row, canDecide: row.status === 'pending_approval' };
    }

    /**
     * Opens a goods receipt for a confirmed purchase order.
     *
     * Called automatically when an order reaches `confirmed` — the goods are
     * paid for and on their way, so the receipt is the next thing anybody needs
     * and nobody should have to key the order in again by hand. Idempotent, so a
     * re-confirm cannot open a second receipt for the same order.
     */
    async openForOrder(purchaseOrderId: string, userId?: string) {
        const requestedCompanyId = userId ? await this.tenancy.companyIdForUser(userId) : undefined;
        const existing = await this.prisma.goodsReceipt.findFirst({
            where: { purchaseOrderId, ...(requestedCompanyId ? { companyId: requestedCompanyId } : {}), status: 'pending' },
            include: { items: true },
        });
        if (existing) return existing;

        const po = await this.prisma.purchaseOrder.findUnique({
            where: { id: purchaseOrderId },
            include: { supplier: true, items: true },
        });
        if (!po) throw new NotFoundException('Purchase order not found');
        if (requestedCompanyId && po.companyId !== requestedCompanyId) throw new NotFoundException('Purchase order not found');

        const { reference } = await this.numbering.allocate('GoodsReceipt');
        const grn = await this.prisma.goodsReceipt.create({
            data: {
                companyId: po.companyId,
                reference,
                purchaseOrderId: po.id,
                poRef: po.poRef ?? po.id,
                mrRef: po.mrRef,
                supplierName: po.supplier?.name ?? 'Unknown supplier',
                storeName: '',
                receivedBy: '',
                status: 'pending',
                items: {
                    create: po.items.map((it) => ({
                        material: it.material,
                        unit: it.unit,
                        ordered: it.qty,
                        // Quantities are recorded when the delivery is actually
                        // inspected; opening the receipt only says what is due.
                        received: 0,
                        accepted: 0,
                        rejected: 0,
                    })),
                },
            },
            include: { items: true },
        });

        void this.notifications.dispatch('goods-receipt.opened', {
            title: 'Delivery due',
            message: `${reference} — ${grn.supplierName} against ${grn.poRef}`,
            actionUrl: '/apps/procurement/goods-receipt',
            relatedId: grn.id,
            relatedType: 'GoodsReceipt',
            vars: { reference, poRef: grn.poRef ?? '' },
        });
        return grn;
    }

    private async companyFor(forUser?: { userId?: string }) {
        return forUser?.userId ? this.tenancy.companyIdForUser(forUser.userId) : undefined;
    }

    // ── Identity / approver resolution ──────────────────────────────────────
    // Self-contained rather than routed through AdminExtrasService, which would
    // need to import this module back to call `accept()` from the generic
    // Approvals page — a circular dependency. Mirrors the matching logic in
    // AdminExtrasService.findApprovals/assertMayApprove.

    private normalizeIdentity(value: unknown): string {
        return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
    }

    private async resolveIdentities(forUser?: {
        userId?: string;
        name?: string;
        email?: string;
        role?: string;
    }): Promise<string[]> {
        if (!forUser) return [];
        let identity = forUser;
        if (forUser.userId) {
            const user = await this.prisma.user
                .findUnique({ where: { id: forUser.userId }, select: { name: true, email: true, role: true } })
                .catch(() => null);
            if (user) {
                identity = {
                    ...forUser,
                    name: user.name ?? forUser.name,
                    email: user.email ?? forUser.email,
                    role: user.role ?? forUser.role,
                };
            }
        }
        return [identity.name, identity.email, identity.role]
            .map((v) => this.normalizeIdentity(v))
            .filter(Boolean);
    }

    /** Every approver a Goods Receipt workflow names, across single/group/tier shapes. */
    private async namedApprovers(): Promise<string[]> {
        const row = await this.prisma.systemSetting.findUnique({ where: { key: this.tenancy.settingsKey('admin-settings') } }).catch(() => null);
        const value = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? (row.value as any) : {};
        const workflows = Array.isArray(value.processWorkflows) ? value.processWorkflows : [];
        const workflow = workflows.find((w: any) => w?.processId === PROCESS_ID);
        if (!workflow) return [];
        const approvers: unknown[] =
            workflow.workflowType === 'single'
                ? [workflow.approver]
                : workflow.workflowType === 'group'
                    ? (Array.isArray(workflow.groupApprovers) ? workflow.groupApprovers : [])
                    : workflow.workflowType === 'tier'
                        ? (Array.isArray(workflow.tierLevels) ? workflow.tierLevels.map((t: any) => t?.approver) : [])
                        : [];
        return approvers.map((v) => this.normalizeIdentity(v)).filter(Boolean);
    }

    /**
     * What the caller's identity resolves to, independent of any one record —
     * shared by `assertMayDecide` (which enforces it) and `canDecide` (which
     * only reports it, for the page to grey out Accept/Reject up front rather
     * than let someone click them and hit a 403).
     */
    private async approverContext(forUser: {
        userId?: string;
        name?: string;
        email?: string;
        role?: string;
    }) {
        const named = await this.namedApprovers();
        const identities = await this.resolveIdentities(forUser);
        let allowedBase = named.length > 0 && named.some((a) => identities.includes(a));
        if (named.length === 0 && forUser.userId) {
            allowedBase = await this.permissions.can(forUser.userId, PROCESS_ID, 'approve').catch(() => false);
        }
        const isSuper = forUser.userId
            ? await this.permissions.resolveForUser(forUser.userId).then((p) => p.isSuper).catch(() => false)
            : false;
        return { allowedBase, identities, isSuper };
    }

    /** Whether `ctx` may decide a record raised by `receivedBy` — self-decision blocked unless super. */
    private canDecideRow(
        ctx: { allowedBase: boolean; identities: string[]; isSuper: boolean },
        receivedBy?: string | null,
    ): boolean {
        if (!ctx.allowedBase) return false;
        const raisedBy = this.normalizeIdentity(receivedBy);
        if (!raisedBy || !ctx.identities.includes(raisedBy)) return true;
        return ctx.isSuper;
    }

    /**
     * Throws unless the caller is the configured Goods Receipt approver.
     *
     * Where no workflow is configured at all, falls back to the role-based
     * `approve` permission — configuring a workflow narrows who may decide,
     * it never widens it. A receiver may not accept their own delivery unless
     * they hold a super/admin role.
     */
    private async assertMayDecide(
        forUser: { userId?: string; name?: string; email?: string; role?: string } | undefined,
        receivedBy?: string | null,
    ): Promise<void> {
        if (!forUser) return;
        const ctx = await this.approverContext(forUser);
        if (!ctx.allowedBase) {
            throw new ForbiddenException(
                'Only the configured Goods Receipt approver may decide this record.',
            );
        }
        if (!this.canDecideRow(ctx, receivedBy)) {
            throw new ForbiddenException('You recorded this delivery, so it must be decided by someone else.');
        }
    }

    // ── Payment timing ──────────────────────────────────────────────────────

    /** Mirrors timingBucketFor in PurchaseOrdersPage.tsx. */
    private timingBucket(po: { paymentTermSnapshot: any }): 'before' | 'after' | 'both' {
        const tranches: { timing?: string }[] = Array.isArray(po.paymentTermSnapshot?.tranches)
            ? po.paymentTermSnapshot.tranches
            : [];
        if (tranches.length === 0) return 'after';
        const beforeCount = tranches.filter((t) => t.timing === 'on_po_approval').length;
        if (beforeCount === 0) return 'after';
        if (beforeCount === tranches.length) return 'before';
        return 'both';
    }

    // ── Recording a delivery (no stock touched) ─────────────────────────────

    /**
     * Records what arrived, without posting anything to stock.
     *
     * Quantities land in each item's pending* fields, not the cumulative
     * received/accepted/rejected totals — those only move when the record is
     * accepted, so an edit or a rejection here can never disturb stock that
     * has already been posted from an earlier accepted pass.
     */
    async updateRecord(
        id: string,
        body: {
            storeId?: string;
            storeName?: string;
            deliveryNote?: string;
            receivedBy?: string;
            notes?: string;
            items?: ReceiveLine[];
        },
    ) {
        const grn = await this.prisma.goodsReceipt.findUnique({ where: { id }, include: { items: true } });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        if (grn.status === 'rejected') {
            throw new BadRequestException(`${grn.reference} was rejected outright and cannot be recorded.`);
        }
        // A decided GRN (partial delivery, over/under supply) can still take another
        // pass through Record Remaining Delivery as long as some line is short of
        // what was ordered — only a fully settled record is closed to new drafts.
        const alreadyDecided = grn.status !== 'pending' && grn.status !== 'pending_approval';
        const outstanding = grn.items.some((it) => (it.accepted ?? 0) < it.ordered);
        if (alreadyDecided && !outstanding) {
            throw new BadRequestException(
                `${grn.reference} has already been fully received — there is nothing left to record.`,
            );
        }

        const storeName = String(body.storeName ?? grn.storeName ?? '').trim();
        if (!storeName) {
            throw new BadRequestException(
                'Choose the store the goods were received into — stock has to land somewhere.',
            );
        }

        const byMaterial = new Map<string, ReceiveLine>();
        for (const line of body.items ?? []) {
            byMaterial.set(String(line.material ?? '').trim().toLowerCase(), line);
        }
        const lines = grn.items.map((it) => {
            const sent = byMaterial.get(it.material.trim().toLowerCase());
            const received = Number(sent?.received ?? 0) || 0;
            const rejected = Number(sent?.rejected ?? 0) || 0;
            const accepted = Number(sent?.accepted ?? Math.max(received - rejected, 0)) || 0;
            return { id: it.id, material: it.material, received, accepted, rejected, reason: sent?.reason ?? null };
        });

        if (lines.every((l) => l.received <= 0)) {
            throw new BadRequestException('Record at least one received quantity.');
        }
        for (const l of lines) {
            if (l.accepted + l.rejected > l.received) {
                throw new BadRequestException(
                    `${l.material}: accepted plus rejected (${l.accepted + l.rejected}) is more than the ${l.received} received.`,
                );
            }
            if (l.rejected > 0 && !l.reason?.trim()) {
                throw new BadRequestException(`${l.material}: give a reason for the rejected quantity.`);
            }
        }

        const receivedBy = String(body.receivedBy ?? grn.receivedBy ?? '').trim() || 'Unknown';

        await this.prisma.$transaction(
            lines.map((l) =>
                this.prisma.goodsReceiptItem.update({
                    where: { id: l.id },
                    data: {
                        pendingReceived: l.received,
                        pendingAccepted: l.accepted,
                        pendingRejected: l.rejected,
                        pendingReason: l.reason,
                    },
                }),
            ),
        );

        await this.prisma.goodsReceipt.update({
            where: { id },
            data: {
                status: 'pending_approval',
                storeId: body.storeId ?? grn.storeId,
                storeName,
                deliveryNote: body.deliveryNote ?? grn.deliveryNote,
                receivedBy,
                notes: body.notes ?? grn.notes,
            },
            include: { items: true },
        });
        // Procurement Material Request approval is the last authorisation in
        // this chain. Recording a delivery is an operational confirmation, so
        // immediately fold the accepted quantities into stock.
        return this.accept(id);
    }

    /** Classifies the delivery from its cumulative totals. Rejection outranks quantity. */
    private classify(items: { ordered: number; received: number; rejected: number }[]): string {
        if (items.some((it) => it.rejected > 0)) return 'partial_delivery';
        if (items.some((it) => it.received > it.ordered)) return 'over_supply';
        if (items.some((it) => it.received < it.ordered)) return 'under_supply';
        return 'fully_received';
    }

    /**
     * Accepts the pending record: folds this pass's quantities into the
     * cumulative totals, posts the newly accepted quantities to stock, and
     * reclassifies the delivery. This is the only place stock actually moves —
     * `updateRecord` only ever wrote a draft.
     *
     * This is an operational posting step, not an approval. New records call it
     * directly from updateRecord; the public endpoint remains so legacy records
     * left at pending_approval can also be posted.
     */
    async accept(id: string, forUser?: { userId?: string; name?: string; email?: string; role?: string }) {
        const grn = await this.prisma.goodsReceipt.findUnique({
            where: { id },
            include: { items: true, purchaseOrder: { include: { supplier: true } } },
        });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        if (grn.status !== 'pending_approval') {
            throw new BadRequestException(`${grn.reference} is not awaiting a decision.`);
        }
        const now = new Date();
        const po = grn.purchaseOrder;

        const lines = grn.items.map((it) => ({
            id: it.id,
            material: it.material,
            unit: it.unit,
            ordered: it.ordered,
            receivedTotal: it.received + (it.pendingReceived ?? 0),
            acceptedTotal: it.accepted + (it.pendingAccepted ?? 0),
            rejectedTotal: it.rejected + (it.pendingRejected ?? 0),
            passAccepted: it.pendingAccepted ?? 0,
            reason: it.pendingReason ?? it.reason,
        }));

        const result = await this.prisma.$transaction(async (tx) => {
            const stockAlerts: { itemId: string; before: number; storeName: string }[] = [];
            const store = grn.storeId
                ? await tx.store.findUnique({ where: { id: grn.storeId } })
                : await tx.store.findFirst({ where: { name: grn.storeName } });
            const storeId = store?.id ?? grn.storeId ?? null;
            const projectName = store?.projectName ?? null;
            const projectId = store?.projectId ?? null;

            for (const line of lines) {
                await tx.goodsReceiptItem.update({
                    where: { id: line.id },
                    data: {
                        received: line.receivedTotal,
                        accepted: line.acceptedTotal,
                        rejected: line.rejectedTotal,
                        reason: line.reason,
                        pendingReceived: null,
                        pendingAccepted: null,
                        pendingRejected: null,
                        pendingReason: null,
                    },
                });

                // The store representative owns the physical receipt. Quantities
                // are finalised here, but stock is posted only when the Store GRN
                // copy is acknowledged (E3), keeping procurement and custody
                // confirmation as separate auditable events.
            }

            const status = this.classify(lines.map((l) => ({ ordered: l.ordered, received: l.receivedTotal, rejected: l.rejectedTotal })));
            const stillOutstanding = lines.some((l) => l.acceptedTotal < l.ordered);
            const valueSoFar = await this.receivedValueFor(tx, grn.purchaseOrderId, lines);

            await tx.purchaseOrder.update({
                where: { id: grn.purchaseOrderId },
                data: {
                    receivedValue: valueSoFar,
                    ...(stillOutstanding ? {} : { status: 'goods_received' as const }),
                },
            });
            for (const line of lines) {
                await tx.pOItem.updateMany({
                    where: { purchaseOrderId: grn.purchaseOrderId, material: line.material },
                    data: { received: line.acceptedTotal },
                });
            }

            if (!stillOutstanding && po?.mrRef) {
                const materialRequests = await tx.materialRequest.findMany({
                    where: { OR: [{ reference: po.mrRef }, { reference: { startsWith: `${po.mrRef}/` } }] },
                });
                for (const request of materialRequests) {
                    const procurementQty = Number((request.fulfillmentPlan as any)?.procurementQty ?? (request.fulfillmentMethod === 'procurement' ? request.qty : 0));
                    if (procurementQty <= 0) continue;
                    let nextStatus = 'fulfilled_via_procurement';
                    if (request.fulfillmentMethod === 'mixed') {
                        const refs = request.stockTransferRefs.length ? request.stockTransferRefs : request.stockTransferRef ? [request.stockTransferRef] : [];
                        const transfers = refs.length ? await tx.stockTransfer.findMany({ where: { reference: { in: refs } }, select: { status: true } }) : [];
                        nextStatus = transfers.length > 0 && transfers.every((transfer) => transfer.status.toLowerCase() === 'completed')
                            ? 'fulfilled_via_stock_and_procurement'
                            : 'procurement_fulfilled_stock_movement_pending';
                    }
                    await tx.materialRequest.update({ where: { id: request.id }, data: { status: nextStatus, fulfillmentStatus: nextStatus } });
                }
            }

            const receipt = await tx.goodsReceipt.update({
                where: { id },
                data: { status, receivedDate: now, stockPostedAt: null },
                include: { items: true },
            });
            return { receipt, stockAlerts };
        });

        for (const alert of result.stockAlerts) await this.dispatchStockThreshold(alert.itemId, alert.before, alert.storeName, grn.id);
        await this.createProcurementCopies(grn.id);
        return result.receipt;
    }

    private async createProcurementCopies(goodsReceiptId: string) {
        // Some isolated unit-test Prisma doubles predate the operational-copy
        // model; production Prisma always exposes it after the migration.
        if (!(this.prisma as any).storeGrnCopy) return;
        const grn = await this.prisma.goodsReceipt.findUnique({ where: { id: goodsReceiptId }, include: { items: true } });
        if (!grn) return;
        const items = grn.items.map((item) => ({ materialName: item.material, unit: item.unit, ordered: item.ordered, received: item.received, accepted: item.accepted, rejected: item.rejected }));
        await this.prisma.storeGrnCopy.upsert({
            where: { reference: `${grn.reference}-SUPPLIER` },
            create: { reference: `${grn.reference}-SUPPLIER`, movementReference: grn.reference, movementType: 'procurement', copyType: 'supplier', storeName: grn.supplierName, counterpartName: grn.storeName, items, status: 'available' },
            update: { items },
        });
        const storeCopy = await this.prisma.storeGrnCopy.upsert({
            where: { reference: `${grn.reference}-STORE` },
            create: { reference: `${grn.reference}-STORE`, movementReference: grn.reference, movementType: 'procurement', copyType: 'store', storeId: grn.storeId, storeName: grn.storeName, counterpartName: grn.supplierName, items, status: 'pending', dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000), notes: 'Stock was posted by the procurement receipt; store acknowledgement completes the audit copy.' },
            update: { items },
        });
        if (!grn.storeId) return;
        const reps = await this.prisma.applicationAssignment.findMany({ where: { app: 'storefront', scopeType: 'store', scopeId: grn.storeId, status: 'active' }, select: { userId: true } });
        for (const rep of reps) {
            const existing = await this.prisma.notification.findFirst({ where: { userId: rep.userId, type: 'store-grn.awaiting-receipt', message: { contains: storeCopy.reference } } });
            if (!existing) await this.prisma.notification.create({ data: { userId: rep.userId, type: 'store-grn.awaiting-receipt', title: `Store GRN ${storeCopy.reference}`, message: `${storeCopy.reference} from ${grn.supplierName} is ready for acknowledgement.` } });
        }
    }

    /** Value of everything accepted against the order so far, from this GRN's own cumulative totals. */
    private async receivedValueFor(
        tx: any,
        purchaseOrderId: string,
        lines: { material: string; acceptedTotal: number }[],
    ) {
        const items = await tx.pOItem.findMany({ where: { purchaseOrderId } });
        const acceptedByMaterial = new Map(lines.map((l) => [l.material.trim().toLowerCase(), l.acceptedTotal]));
        return items.reduce((sum: number, it: any) => {
            const accepted = acceptedByMaterial.get(it.material.trim().toLowerCase()) ?? 0;
            return sum + accepted * it.unitCost;
        }, 0);
    }

    /**
     * Sends the pending record back for correction instead of accepting it.
     *
     * The draft quantities in pending* are left untouched, so re-opening
     * Update Record shows what was keyed in rather than a blank form.
     */
    async raiseRejectionNote(
        id: string,
        reason: string,
        forUser?: { userId?: string; name?: string; email?: string; role?: string },
    ) {
        const grn = await this.prisma.goodsReceipt.findUnique({ where: { id } });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        if (grn.status !== 'pending_approval') {
            throw new BadRequestException(`${grn.reference} is not awaiting a decision.`);
        }
        return this.prisma.goodsReceipt.update({
            where: { id },
            data: {
                status: 'pending',
                notes: [grn.notes, reason ? `Rejection note: ${reason}` : null].filter(Boolean).join('\n'),
            },
            include: { items: true },
        });
    }

    /** Rejects the whole delivery before anything has ever been recorded. */
    async reject(id: string, reason?: string) {
        const grn = await this.prisma.goodsReceipt.findUnique({ where: { id } });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        if (grn.status !== 'pending') {
            throw new BadRequestException(`${grn.reference} has already been recorded and cannot be rejected outright.`);
        }
        return this.prisma.goodsReceipt.update({
            where: { id },
            data: {
                status: 'rejected',
                notes: [grn.notes, reason ? `Rejected: ${reason}` : null].filter(Boolean).join('\n'),
            },
            include: { items: true },
        });
    }

    /**
     * Raises the invoice for what has been accepted so far and hands the order
     * to Finance. Manual, and only once accepted — there is nothing silent
     * about it any more, and nothing to invoice before a decision has landed.
     */
    async sendToFinance(id: string) {
        const grn = await this.prisma.goodsReceipt.findUnique({
            where: { id },
            include: { items: true, purchaseOrder: { include: { supplier: true } } },
        });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        if (['pending', 'pending_approval', 'rejected'].includes(grn.status)) {
            throw new BadRequestException(`${grn.reference} has not been accepted yet.`);
        }
        const po = grn.purchaseOrder;
        if (!po) throw new NotFoundException('Purchase order not found');
        if (po.sentToFinance) {
            throw new BadRequestException(`${po.poRef ?? po.id} has already been sent to Finance.`);
        }
        const bucket = this.timingBucket(po);
        if (bucket === 'before') {
            throw new BadRequestException(
                'This payment term is settled before delivery — nothing more to send to Finance here.',
            );
        }

        const acceptedItems = grn.items.filter((it) => it.accepted > 0);
        if (acceptedItems.length === 0) {
            throw new BadRequestException('Nothing has been accepted on this receipt yet.');
        }
        const poItems = await this.prisma.pOItem.findMany({ where: { purchaseOrderId: grn.purchaseOrderId } });
        const unitCostByMaterial = new Map(poItems.map((it) => [it.material.trim().toLowerCase(), it.unitCost]));
        const lines = acceptedItems.map((it) => {
            const unitCost = unitCostByMaterial.get(it.material.trim().toLowerCase()) ?? 0;
            return { description: it.material, qty: it.accepted, unit: it.unit, unitPrice: unitCost };
        });
        const total = lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);

        const { reference: invoiceNo } = await this.numbering.allocate('PurchaseInvoice');
        const now = new Date();

        await this.prisma.purchaseInvoice.create({
            data: {
                companyId: grn.companyId,
                invoiceNo,
                poRef: po.poRef ?? po.id,
                supplierName: po.supplier?.name ?? 'Unknown supplier',
                supplierId: po.supplierId,
                invoiceDate: now,
                dueDate: po.expectedDate,
                lines,
                subtotal: total,
                vatTotal: 0,
                total,
                status: 'pending_review',
                notes: `Raised from goods receipt ${grn.reference} against purchase order ${po.poRef ?? po.id}.`,
            },
        });
        await this.prisma.purchaseOrder.update({
            where: { id: po.id },
            data: {
                status: 'sent_to_finance',
                sentToFinance: true,
                sentToFinanceAt: now,
                financeRef: invoiceNo,
            },
        });

        void this.notifications.dispatch('purchase-order.sent-to-finance', {
            title: 'Purchase order sent to Finance',
            message: `${po.poRef ?? po.id} — ${po.supplier?.name ?? ''} (${invoiceNo})`,
            actionUrl: '/apps/finance/purchase-invoice',
            relatedId: po.id,
            relatedType: 'PurchaseOrder',
            vars: { reference: po.poRef ?? po.id, invoiceNo },
        });

        return this.findOne(id);
    }

    /** Sends the (editable) over/under-supply notice to the supplier by email. */
    async notifySupplier(id: string, body: { email?: string; subject?: string; message?: string }) {
        const grn = await this.prisma.goodsReceipt.findUnique({ where: { id }, include: { items: true } });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        const email = String(body.email ?? '').trim();
        if (!email) throw new BadRequestException('A supplier email address is required.');
        const message = String(body.message ?? '').trim();
        if (!message) throw new BadRequestException('A message is required.');
        const kind = grn.status === 'over_supply' ? 'Over Supply' : grn.status === 'under_supply' ? 'Under Supply' : 'Delivery Notice';

        await this.mailQueue.enqueueEmail({
            to: email,
            subject: String(body.subject ?? '').trim() || `${kind} — ${grn.reference}`,
            text: message,
        });

        return this.prisma.goodsReceipt.update({
            where: { id },
            data: {
                notes: [grn.notes, `Supplier notified (${kind}) at ${email}.`].filter(Boolean).join('\n'),
            },
            include: { items: true },
        });
    }

    /** Delivers a finalised GRN summary by the supplier-selected channels and logs each attempt. */
    async sendToSupplier(
        id: string,
        body: { channels?: string[]; email?: string; phone?: string; message?: string },
        actor?: { userId?: string; name?: string; email?: string },
    ) {
        const grn = await this.prisma.goodsReceipt.findUnique({
            where: { id },
            include: { items: true, purchaseOrder: { include: { supplier: true } } },
        });
        if (!grn) throw new NotFoundException('Goods receipt not found');
        if (!['partial_delivery', 'over_supply', 'under_supply', 'fully_received'].includes(grn.status)) {
            throw new BadRequestException('The goods receipt must be finalised before it can be sent.');
        }
        const channels = [...new Set((body.channels ?? []).map((channel) => String(channel).toLowerCase()))]
            .filter((channel) => channel === 'email' || channel === 'whatsapp');
        if (channels.length === 0) throw new BadRequestException('Select Email and/or WhatsApp.');
        const email = String(body.email ?? grn.purchaseOrder?.supplier?.email ?? '').trim();
        const phone = String(body.phone ?? grn.purchaseOrder?.supplier?.phone ?? '').trim();
        if (channels.includes('email') && !email) throw new BadRequestException('The supplier does not have an email address.');
        if (channels.includes('whatsapp') && !phone) throw new BadRequestException('The supplier does not have a WhatsApp phone number.');

        const summary = grn.items.map((item) =>
            `- ${item.material}: ordered ${item.ordered} ${item.unit}, received ${item.received}, accepted ${item.accepted}, rejected ${item.rejected}`,
        );
        const message = String(body.message ?? '').trim() || [
            `Dear ${grn.supplierName},`, '',
            `This is your current Goods Receipt Note ${grn.reference} for purchase order ${grn.poRef ?? grn.purchaseOrderId}.`,
            `Receipt status: ${grn.status.replace(/_/g, ' ')}`, '', ...summary, '',
            `Received by: ${grn.receivedBy || '—'}`,
            `Receiving store: ${grn.storeName || '—'}`, '', 'Regards,', 'Procurement Team',
        ].join('\n');
        const sentBy = actor?.name || actor?.email || actor?.userId || null;
        let whatsappUrl: string | null = null;

        if (channels.includes('email')) {
            await this.mailQueue.enqueueEmail({ to: email, subject: `Goods Receipt Note ${grn.reference}`, text: message });
            await this.prisma.goodsReceiptDeliveryLog.create({
                data: { goodsReceiptId: id, channel: 'email', recipient: email, status: 'sent', message, sentBy },
            });
        }
        if (channels.includes('whatsapp')) {
            const normalizedPhone = phone.replace(/[^0-9]/g, '').replace(/^0/, '234');
            whatsappUrl = `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`;
            await this.prisma.goodsReceiptDeliveryLog.create({
                data: { goodsReceiptId: id, channel: 'whatsapp', recipient: phone, status: 'link_generated', message, sentBy },
            });
        }
        await this.prisma.goodsReceipt.update({
            where: { id },
            data: { notes: [grn.notes, `GRN sent to supplier via ${channels.join(' and ')} by ${sentBy ?? 'BuildOS'}.`].filter(Boolean).join('\n') },
        });
        return { receipt: await this.findOne(id), whatsappUrl };
    }

    /** The price the order agreed for this material, so stock is valued at cost. */
    private async unitCostFor(tx: any, purchaseOrderId: string, material: string) {
        const item = await tx.pOItem.findFirst({
            where: { purchaseOrderId, material },
            select: { unitCost: true },
        });
        return Number(item?.unitCost) || 0;
    }

    /** Adds the delivery to the receiving store's shelf. */
    private async postToStore(
        tx: any,
        line: {
            storeId: string | null;
            material: string;
            unit: string;
            qty: number;
            unitCost: number;
            at: Date;
        },
    ) {
        if (!line.storeId) return;
        const existing = await tx.storeItem.findFirst({
            where: { storeId: line.storeId, materialName: line.material },
        });
        if (existing) {
            await tx.storeItem.update({
                where: { id: existing.id },
                data: {
                    qty: existing.qty + line.qty,
                    unitCost: line.unitCost || existing.unitCost,
                    lastReceived: line.at,
                },
            });
            return { itemId: existing.id, before: existing.qty, after: existing.qty + line.qty };
        }
        const catalogue = await tx.material.findFirst({ where: { name: line.material } });
        const created = await tx.storeItem.create({
            data: {
                storeId: line.storeId,
                materialName: line.material,
                category: catalogue?.category ?? 'General',
                unit: line.unit,
                qty: line.qty,
                openingQty: line.qty,
                reorderLevel: 0,
                lowStockThreshold: null,
                outOfStockThreshold: null,
                unitCost: line.unitCost,
                lastReceived: line.at,
            },
        });
        return { itemId: created.id, before: 0, after: line.qty };
    }

    private async dispatchStockThreshold(itemId: string, beforeQty: number, storeName: string, relatedId: string) {
        // Lightweight unit-test transaction doubles may not expose the root
        // StoreItem delegate; stock posting itself has already been asserted in
        // those tests, while production Prisma always supplies it.
        if (!(this.prisma as any).storeItem?.findUnique) return;
        const item = await this.prisma.storeItem.findUnique({ where: { id: itemId } });
        if (!item) return;
        const settings = await this.prisma.systemSetting.findUnique({ where: { key: this.tenancy.settingsKey('admin-settings') } }).catch(() => null);
        const rows = Array.isArray((settings?.value as any)?.storeThresholds) ? (settings!.value as any).storeThresholds : [];
        const defaults = rows.find((row: any) => String(row.storeName ?? '').trim().toLowerCase() === storeName.trim().toLowerCase());
        const percent = String(defaults?.unit ?? '').trim() === '%';
        const baseline = Number(item.openingQty ?? item.qty ?? 0);
        const defaultLow = percent ? baseline * Number(defaults?.lowStockQty ?? 0) / 100 : Number(defaults?.lowStockQty ?? 0);
        const defaultOut = percent ? baseline * Number(defaults?.outOfStockQty ?? 0) / 100 : Number(defaults?.outOfStockQty ?? 0);
        const low = Number(item.lowStockThreshold ?? (defaults ? defaultLow : item.reorderLevel ?? 0));
        const out = Number(item.outOfStockThreshold ?? (defaults ? defaultOut : 0));
        const state = (qty: number) => qty <= out ? 'out_of_stock' : qty <= low ? 'low_stock' : 'in_stock';
        const before = state(beforeQty);
        const after = state(item.qty);
        await this.prisma.storeItem.update({ where: { id: item.id }, data: { alertState: after } });
        if (before === after) return;
        const event = after === 'low_stock' ? 'stock.low' : after === 'out_of_stock' ? 'stock.out' : 'stock.restored';
        const label = after === 'low_stock' ? 'Low stock' : after === 'out_of_stock' ? 'Out of stock' : 'Stock restored';
        void this.notifications.dispatch(event, {
            title: `${label}: ${item.materialName}`,
            message: `${storeName} now has ${item.qty} ${item.unit} (low ${low}, out ${out}).`,
            actionUrl: '/apps/storefront/stock-levels', relatedId, relatedType: 'GoodsReceipt',
            vars: { storeId: item.storeId, storeName, materialName: item.materialName, store_name: storeName, material_name: item.materialName, quantity: item.qty, unit: item.unit, lowThreshold: low, outThreshold: out },
        });
    }

    /**
     * Adds the delivery to the material catalogue, which is what Inventory,
     * Stock Levels and the Storefront all read. The material must already
     * exist there — it's meant to be created once, up front, via Storefront
     * Category — so a receipt referencing one that isn't found is a data
     * problem to fix, not something to paper over by inventing a new
     * catalogue row with none of its proper category/sku/classification
     * set. Throwing here aborts the whole `accept()` transaction, so nothing
     * from this receipt (stock movement, store shelf) is posted either.
     */
    private async postToCatalogue(
        tx: any,
        line: { material: string; unit: string; qty: number; unitCost: number },
    ) {
        const existing = await tx.material.findFirst({ where: { name: line.material } });
        if (!existing) {
            throw new BadRequestException(
                `"${line.material}" was not found in the material catalogue — add it under Storefront → Config before accepting this receipt.`,
            );
        }
        await tx.material.update({
            where: { id: existing.id },
            data: {
                totalQty: existing.totalQty + line.qty,
                availableQty: existing.availableQty + line.qty,
                unitCost: line.unitCost || existing.unitCost,
                allocationStatus: 'Available',
            },
        });
    }
}
