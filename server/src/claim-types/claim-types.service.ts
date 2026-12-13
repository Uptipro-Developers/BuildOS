import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class ClaimTypesService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }
    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll() {
        return this.prisma.claimType.findMany({ where: { companyId: this.companyId() }, orderBy: { name: 'asc' } });
    }

    findOne(id: string) {
        return this.prisma.claimType.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
    }

    create(data: any) {
        return this.prisma.claimType.create({ data: { ...data, companyId: this.companyId() } });
    }

    update(id: string, data: any) {
        return this.prisma.claimType.updateMany({ where: { id, companyId: this.companyId() }, data });
    }

    remove(id: string) {
        return this.prisma.claimType.deleteMany({ where: { id, companyId: this.companyId() } });
    }
}
