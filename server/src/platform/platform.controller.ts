import { Body, Controller, Get, Headers, Param, Patch, Post, Req, UnauthorizedException } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { PlatformService } from './platform.service';

@Controller('platform')
export class PlatformController {
  constructor(private readonly service: PlatformService) {}
  @Public() @Post('auth/login') login(@Body() body: any) { return this.service.login(body?.email, body?.password); }
  @Public() @Post('company-setup') companySetup(@Body() body: any) { return this.service.completeCompanySetup(body); }
  @Get('me') me(@Req() req: any) { return this.service.me(this.actor(req)); }
  @Get('dashboard') dashboard(@Req() req: any) { return this.service.dashboard(this.actor(req)); }
  @Get('companies') companies(@Req() req: any) { return this.service.companies(this.actor(req)); }
  @Post('companies') createCompany(@Req() req: any, @Body() body: any) { return this.service.createCompany(this.actor(req), body); }
  @Post('companies/:id/resend-setup') resendSetup(@Req() req: any, @Param('id') id: string) { return this.service.resendCompanySetup(this.actor(req), id); }
  @Get('companies/:id') company(@Req() req: any, @Param('id') id: string) { return this.service.company(this.actor(req), id); }
  @Patch('companies/:id') updateCompany(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.service.updateCompany(this.actor(req), id, body); }
  @Get('audit-logs') audit(@Req() req: any) { return this.service.audit(this.actor(req)); }
  @Get('settings') settings(@Req() req: any) { return this.service.settings(this.actor(req)); }
  @Patch('settings') updateSettings(@Req() req: any, @Body() body: any) { return this.service.updateSettings(this.actor(req), body); }
  private actor(req: any) {
    if (req?.user?.accountType !== 'platform_admin') throw new UnauthorizedException('Platform administrator authentication required');
    return String(req.user.sub || '');
  }
}
