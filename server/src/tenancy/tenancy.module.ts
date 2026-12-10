import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TenancyService } from './tenancy.service';
import { TenantContextInterceptor } from './tenant-context.interceptor';

@Global()
@Module({ imports: [PrismaModule], providers: [TenancyService, TenantContextInterceptor], exports: [TenancyService, TenantContextInterceptor] })
export class TenancyModule {}
