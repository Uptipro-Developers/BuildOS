import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ContractorAccessService } from './contractor-access.service';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [ContractorAccessService],
  exports: [ContractorAccessService],
})
export class ContractorAccessModule {}
