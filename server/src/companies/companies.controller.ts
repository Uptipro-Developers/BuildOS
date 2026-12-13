import { Controller, Get, Req } from '@nestjs/common';
import { CompaniesService } from './companies.service';

@Controller('companies')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Get('me')
  me(@Req() req: any) {
    return this.companies.me(this.userId(req));
  }

  @Get('directory')
  directory(@Req() req: any) {
    return this.companies.directory(this.userId(req));
  }

  private userId(req: any) {
    return String(req?.user?.sub ?? req?.user?.id ?? '');
  }
}
