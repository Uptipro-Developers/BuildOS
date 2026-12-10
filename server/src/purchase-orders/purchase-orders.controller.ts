import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common';
import { PurchaseOrdersService } from './purchase-orders.service';
import { ServiceAuth } from '../auth/decorators';
import { RequiresProcess } from '../permissions/require-permission.decorator';
import { TenancyService } from '../tenancy/tenancy.service';

@Controller('purchase-orders')
export class PurchaseOrdersController {
    constructor(private readonly purchaseOrdersService: PurchaseOrdersService, private readonly tenancy: TenancyService) { }

    /**
     * Deliberately NOT service-accessible: this returns every purchase order for
     * every supplier, so a portal key reading it would expose one supplier's
     * orders to another. The portal fetches by id instead.
     */
    @Get()
    async findAll(@Req() req: any, @Query('status') status?: string, @Query('supplierId') supplierId?: string) {
        return this.purchaseOrdersService.findAll(await this.tenancy.companyId(req), status, supplierId);
    }

    // Service-accessible: creating a PO emails the supplier a "View on Supplier
    // Portal" link, so the portal has to be able to read the order it is being
    // asked to display. Without this the link landed on a page that could not
    // fetch its own subject.
    @Get(':id')
    @ServiceAuth()
    async findOne(@Param('id') id: string, @Req() req: any) {
        const companyId = req?.user ? await this.tenancy.companyId(req) : undefined;
        return this.purchaseOrdersService.findOne(id, companyId);
    }

    @Post()
    async create(@Body() body: any, @Req() req: any) {
        return this.purchaseOrdersService.create(body, await this.tenancy.companyId(req));
    }

    // Service-accessible: the portal mirrors a supplier's accept/decline of the
    // order back onto the ERP record — the other half of the flow the emailed
    // link starts.
    @Patch(':id')
    @ServiceAuth()
    async update(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        const companyId = req?.user ? await this.tenancy.companyId(req) : undefined;
        return this.purchaseOrdersService.update(id, body, companyId);
    }

    /**
     * The workflow transitions, each as its own endpoint.
     *
     * These used to be `setState` calls on the Purchase Orders page — the order
     * moved in the browser and nothing was written, so a refresh undid it and
     * Finance never heard about any of it. Making them endpoints is also what
     * lets the server refuse an out-of-order move.
     */
    /** "Save and Preview PO" in the wizard — see `createPO` for what this actually does. */
    @Post(':id/create-po')
    @RequiresProcess('p_purchase_orders', 'edit')
    async createPO(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.purchaseOrdersService.createPO(id, {
            paymentTermId: body?.paymentTermId,
            deliverySplit: body?.deliverySplit,
            signatories: body?.signatories,
            paymentTermSnapshot: body?.paymentTermSnapshot,
        }, await this.tenancy.companyId(req));
    }

    @Post(':id/approve')
    @RequiresProcess('p_purchase_orders', 'edit')
    async approvePO(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.purchaseOrdersService.approvePO(id, body?.actor, await this.tenancy.companyId(req));
    }

    @Post(':id/reject')
    @RequiresProcess('p_purchase_orders', 'approve')
    async rejectPO(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.purchaseOrdersService.rejectPO(id, body?.reason, body?.actor, await this.tenancy.companyId(req));
    }

    @Post(':id/send-to-finance')
    @RequiresProcess('p_purchase_orders', 'edit')
    async sendToFinance(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.purchaseOrdersService.sendToFinance(id, body?.actor, body?.paymentTermId, body?.deliverySplit, await this.tenancy.companyId(req));
    }

    @Post(':id/request-payment-confirmation')
    @RequiresProcess('p_purchase_orders', 'edit')
    async requestPaymentConfirmation(@Param('id') id: string, @Req() req: any) {
        return this.purchaseOrdersService.requestPaymentConfirmation(id, await this.tenancy.companyId(req));
    }

    // Service-accessible: the supplier portal confirms the payment landed, which
    // is the half of this step that does not happen inside BuildOS.
    @Post(':id/confirm-payment')
    @ServiceAuth()
    confirmPayment(@Param('id') id: string) {
        return this.purchaseOrdersService.confirmPayment(id);
    }

    /**
     * Cancels the order rather than deleting it.
     *
     * Deleting a purchase order takes its history with it — the quote it was
     * awarded from, the invoice Finance raised against it, the payment. A
     * cancellation leaves the trail intact and is what the workflow needs.
     */
    @Post(':id/cancel')
    @RequiresProcess('p_purchase_orders', 'edit')
    async cancel(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.purchaseOrdersService.cancel(id, body?.reason, await this.tenancy.companyId(req));
    }

    @Delete(':id')
    @RequiresProcess('p_purchase_orders', 'delete')
    async remove(@Param('id') id: string, @Req() req: any) {
        return this.purchaseOrdersService.remove(id, await this.tenancy.companyId(req));
    }
}
