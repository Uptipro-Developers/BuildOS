import { Controller, Get, Post, Patch, Delete, Body, Param, Req } from '@nestjs/common';
import { ServiceAuth } from '../auth/decorators';
import { SuppliersService } from './suppliers.service';
import { RequiresProcess } from '../permissions/require-permission.decorator';
import { TenancyService } from '../tenancy/tenancy.service';

@Controller('suppliers')
export class SuppliersController {
    constructor(private readonly suppliersService: SuppliersService, private readonly tenancy: TenancyService) { }

    @Get()
    async findAll(@Req() req: any) {
        return this.suppliersService.findAll(await this.tenancy.companyId(req));
    }

    // Service-accessible: the SabiQuot supplier portal pushes a profile here on
    // registration/login so it appears in Procurement's supplier list instead of
    // only ever existing on the portal side.
    @Post('sync-from-portal')
    @ServiceAuth()
    syncFromPortal(@Body() body: any) {
        return this.suppliersService.syncFromPortal(body);
    }

    @Get(':id')
    async findOne(@Param('id') id: string, @Req() req: any) {
        return this.suppliersService.findOne(id, await this.tenancy.companyId(req));
    }

    @Post()
    async create(@Body() body: any, @Req() req: any) {
        return this.suppliersService.create(body, await this.tenancy.companyId(req));
    }

    @Patch(':id')
    async update(@Param('id') id: string, @Body() body: any, @Req() req: any) {
        return this.suppliersService.update(id, body, await this.tenancy.companyId(req));
    }

    @Delete(':id')
    @RequiresProcess('p_suppliers', 'delete')
    async remove(@Param('id') id: string, @Req() req: any) {
        return this.suppliersService.remove(id, await this.tenancy.companyId(req));
    }
}
