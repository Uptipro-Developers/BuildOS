import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSignatoryDto, UpdateSignatoryDto } from './signatories.dto';
import { TenancyService } from '../tenancy/tenancy.service';

// `signature` is what lets a PO preview render the signatory's actual
// signature image instead of a blank line — see PurchaseOrderPaper.
const USER_SELECT = { id: true, name: true, email: true, department: true, role: true, signature: true };

@Injectable()
export class SignatoriesService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() {
        return this.tenancy.currentCompanyId() || 'company_default';
    }

    findAll() {
        return this.prisma.signatory.findMany({
            where: { companyId: this.companyId() },
            include: { user: { select: USER_SELECT } },
            orderBy: { createdAt: 'asc' },
        });
    }

    private async assertExists(id: string) {
        const existing = await this.prisma.signatory.findFirst({
            where: { id, companyId: this.companyId() },
            select: { id: true },
        });
        if (!existing) throw new NotFoundException(`Signatory "${id}" not found.`);
    }

    /** A `userId` that doesn't resolve to a real user would otherwise surface
     * as a raw Prisma foreign-key error instead of a clean 400. */
    private async assertUserExists(userId: string) {
        const user = await this.prisma.user.findFirst({
            where: { id: userId, companyId: this.companyId() },
            select: { id: true },
        });
        if (!user) throw new BadRequestException(`No user found with id "${userId}".`);
    }

    async create(data: CreateSignatoryDto) {
        await this.assertUserExists(data.userId);
        try {
            return await this.prisma.signatory.create({
                data: {
                    companyId: this.companyId(),
                    department: data.department,
                    role: data.role,
                    userId: data.userId,
                },
                include: { user: { select: USER_SELECT } },
            });
        } catch (err) {
            throw this.friendlyConflict(err);
        }
    }

    async update(id: string, data: UpdateSignatoryDto) {
        await this.assertExists(id);
        if (data.userId) await this.assertUserExists(data.userId);
        try {
            return await this.prisma.signatory.update({
                where: { id },
                data,
                include: { user: { select: USER_SELECT } },
            });
        } catch (err) {
            throw this.friendlyConflict(err);
        }
    }

    async remove(id: string) {
        await this.assertExists(id);
        return this.prisma.signatory.delete({ where: { id } });
    }

    /** The unique constraint on `userId` throws Prisma's raw P2002 otherwise. */
    private friendlyConflict(err: unknown) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            return new ConflictException('This person is already a signatory.');
        }
        return err;
    }
}
