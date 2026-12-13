import { Controller, Get, Put, Post, Body, Param, Req } from '@nestjs/common';
import { ProjectSetupService } from './project-setup.service';

@Controller('project-setup')
export class ProjectSetupController {
    constructor(private readonly projectSetupService: ProjectSetupService) { }

    @Get(':projectId')
    findOne(@Param('projectId') projectId: string, @Req() req: any) {
        return this.projectSetupService.findOne(projectId, this.userId(req));
    }

    @Put(':projectId')
    save(@Param('projectId') projectId: string, @Body() body: any, @Req() req: any) {
        return this.projectSetupService.save(projectId, body, this.userId(req));
    }

    @Post(':projectId/lock')
    lock(@Param('projectId') projectId: string, @Body() body: any, @Req() req: any) {
        return this.projectSetupService.lock(projectId, body?.performedBy, this.userId(req));
    }

    @Post(':projectId/unlock')
    unlock(@Param('projectId') projectId: string, @Body() body: any, @Req() req: any) {
        return this.projectSetupService.unlock(projectId, body?.reason, body?.performedBy, this.userId(req));
    }

    private userId(req: any) { return String(req?.user?.sub ?? req?.user?.id ?? ''); }
}
