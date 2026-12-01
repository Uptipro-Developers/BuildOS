import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common';
import { ConstructionTasksService } from './construction-tasks.service';

@Controller('construction-tasks')
export class ConstructionTasksController {
    constructor(private readonly service: ConstructionTasksService) { }

    @Get()
    findAll(@Query('projectId') projectId?: string, @Req() req?: any) {
        return this.service.findAll(projectId, this.userId(req));
    }

    @Get(':id')
    findOne(@Param('id') id: string, @Req() req?: any) {
        return this.service.findOne(id, this.userId(req));
    }

    @Post()
    create(@Body() body: any, @Req() req?: any) {
        return this.service.create(body, this.userId(req));
    }

    @Patch(':id')
    update(@Param('id') id: string, @Body() body: any, @Req() req?: any) {
        return this.service.update(id, body, this.userId(req));
    }

    @Delete(':id')
    remove(@Param('id') id: string, @Req() req?: any) {
        return this.service.remove(id, this.userId(req));
    }

    private userId(req?: any) { return String(req?.user?.sub ?? req?.user?.id ?? ''); }
}
