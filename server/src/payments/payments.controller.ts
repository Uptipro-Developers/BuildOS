import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Controller('payments')
export class PaymentsController {
    constructor(private readonly paymentsService: PaymentsService, private readonly tenancy: TenancyService) { }

    @Get()
    async findAll(@Req() req: any, @Query('status') status?: string, @Query('type') type?: string) {
        return this.paymentsService.findAll(await this.tenancy.companyId(req), status, type);
    }

    @Get(':id')
    async findOne(@Param('id') id: string, @Req() req: any) {
        return this.paymentsService.findOne(id, await this.tenancy.companyId(req));
    }

    @Post()
    async create(@Body() body: any, @Req() req: any) {
        return this.paymentsService.create(body, await this.tenancy.companyId(req));
    }

    @Patch(':id')
    async update(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.paymentsService.update(id, body, await this.tenancy.companyId(req));
    }

    @Delete(':id')
    async remove(@Param('id') id: string, @Req() req: any) {
        return this.paymentsService.remove(id, await this.tenancy.companyId(req));
    }
}
