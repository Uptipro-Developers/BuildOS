import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailQueueService } from '../queue/mail-queue.service';

@Injectable()
export class PlatformService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private mail: MailQueueService) {}
  async login(email: string, password: string) {
    const admin = await this.prisma.platformAdmin.findUnique({ where: { email: String(email || '').trim().toLowerCase() } });
    if (!admin || !(await bcrypt.compare(String(password || ''), admin.password))) throw new UnauthorizedException('Invalid platform administrator credentials');
    if (admin.status !== 'active') throw new ForbiddenException('This platform administrator account is inactive');
    await this.prisma.platformAdmin.update({ where: { id: admin.id }, data: { lastLogin: new Date() } });
    await this.log(admin.id, 'platform.login', 'PlatformAdmin', admin.id);
    return { access_token: this.jwt.sign({ sub: admin.id, email: admin.email, role: admin.role, accountType: 'platform_admin' }, { expiresIn: '8h' }), admin: this.publicAdmin(admin) };
  }
  async me(id: string) { return this.publicAdmin(await this.requireAdmin(id)); }
  async dashboard(id: string) {
    await this.requireAdmin(id);
    const [companies, activeCompanies, users, projects, platformAdmins] = await Promise.all([
      this.prisma.company.count(), this.prisma.company.count({ where: { status: 'active' } }), this.prisma.user.count(), this.prisma.project.count(), this.prisma.platformAdmin.count(),
    ]);
    return { companies, activeCompanies, users, projects, platformAdmins };
  }
  async companies(id: string) { await this.requireAdmin(id); return this.prisma.company.findMany({ include: { users: { where: { companyRole: 'company_admin' }, select: { id: true, name: true, email: true, status: true }, take: 1 }, _count: { select: { users: true, ownedProjects: true, receivedShares: true } } }, orderBy: { createdAt: 'desc' } }); }
  async company(id: string, companyId: string) { await this.requireAdmin(id); const company = await this.prisma.company.findUnique({ where: { id: companyId }, include: { users: { select: { id: true, name: true, email: true, role: true, status: true, companyRole: true }, orderBy: { createdAt: 'desc' } }, ownedProjects: { select: { id: true, name: true, client: true, status: true, progress: true, budget: true }, orderBy: { createdAt: 'desc' } }, _count: { select: { users: true, ownedProjects: true, receivedShares: true } } } }); if (!company) throw new NotFoundException('Company not found'); return company; }
  async createCompany(id: string, body: any) {
    await this.requireAdmin(id); const name = String(body?.name || '').trim();
    const email=String(body?.email||'').trim().toLowerCase();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Company name and a valid company email are required');
    const count = await this.prisma.company.count(); const companyCode = String(body?.companyCode || `CMP-${String(count + 1).padStart(4, '0')}`).trim().toUpperCase();
    const setupToken=crypto.randomBytes(32).toString('hex');
    const company = await this.prisma.company.create({ data: { companyCode, name, email, phone: body?.phone || null, address: body?.address || null, status:'pending_setup', setupToken, setupExpiresAt:new Date(Date.now()+7*86400000) } });
    await this.sendSetupEmail(company,setupToken);
    await this.log(id, 'company.create', 'Company', company.id, { name, companyCode }); return company;
  }
  async resendCompanySetup(id:string,companyId:string){await this.requireAdmin(id);const company=await this.prisma.company.findUnique({where:{id:companyId},include:{_count:{select:{users:true}}}});if(!company||!company.email)throw new NotFoundException('Company or company email not found');if(company.status==='active'&&company._count.users>0)throw new BadRequestException('Company setup is already complete');const setupToken=crypto.randomBytes(32).toString('hex');await this.prisma.company.update({where:{id:companyId},data:{status:'pending_setup',setupToken,setupExpiresAt:new Date(Date.now()+7*86400000)}});await this.sendSetupEmail(company,setupToken);await this.log(id,'company.setup-email.resend','Company',companyId);return{message:'Company setup email sent'};}
  async completeCompanySetup(body:any){const token=String(body?.token||'');const password=String(body?.password||'');const adminName=String(body?.adminName||'').trim();if(!token||!adminName||password.length<10)throw new BadRequestException('Administrator name and a password of at least 10 characters are required');const company=await this.prisma.company.findUnique({where:{setupToken:token}});if(!company||!company.email||!company.setupExpiresAt||company.setupExpiresAt<new Date())throw new BadRequestException('Invalid or expired company setup link');if(await this.prisma.user.findUnique({where:{email:company.email}}))throw new BadRequestException('This company email already belongs to a user');await this.prisma.$transaction(async tx=>{await tx.user.create({data:{name:adminName,email:company.email!,password:await bcrypt.hash(password,12),role:'Admin',status:'Active',companyId:company.id,companyRole:'company_admin',assignedApps:['admin','construction','finance','hr','procurement','storefront','ess']}});await tx.company.update({where:{id:company.id},data:{status:'active',setupToken:null,setupExpiresAt:null,phone:body?.phone||company.phone,address:body?.address||company.address}})});return{message:'Company setup completed. You can now sign in.'};}
  async updateCompany(id: string, companyId: string, body: any) { await this.requireAdmin(id); const allowed: any = {}; for (const key of ['name','email','phone','address','city','state','zipCode','country','status','subscriptionStatus']) if (body?.[key] !== undefined) allowed[key] = body[key] || null; const company = await this.prisma.company.update({ where: { id: companyId }, data: allowed }); await this.log(id, 'company.update', 'Company', companyId, allowed); return company; }
  async audit(id: string) { await this.requireAdmin(id); return this.prisma.platformAuditLog.findMany({ include: { admin: { select: { name: true, email: true } } }, orderBy: { createdAt: 'desc' }, take: 500 }); }
  async settings(id: string) { await this.requireAdmin(id); const row=await this.prisma.platformSetting.findUnique({where:{key:'general'}}); return row?.value || { platformName:'BuildOS', supportEmail:'support@uptipro.com', maintenanceMode:false }; }
  async updateSettings(id: string, value: any) { await this.requireAdmin(id); const row=await this.prisma.platformSetting.upsert({where:{key:'general'},create:{key:'general',value},update:{value}}); await this.log(id,'settings.update','PlatformSetting','general'); return row.value; }
  private async requireAdmin(id: string) { const admin=await this.prisma.platformAdmin.findUnique({where:{id}}); if (!admin || admin.status!=='active') throw new UnauthorizedException('Platform administrator authentication required'); return admin; }
  private async sendSetupEmail(company:any,token:string){const base=String(process.env.FRONTEND_URL||'http://localhost:5173').replace(/\/$/,'');const link=`${base}/company-setup?token=${encodeURIComponent(token)}`;await this.mail.enqueueEmail({to:company.email,subject:`Complete your ${company.name} BuildOS setup`,text:`Your company has been registered on BuildOS. Create the company administrator password and complete the profile here: ${link}\n\nThis link expires in 7 days.`,html:`<p>Your company <strong>${company.name}</strong> has been registered on BuildOS.</p><p><a href="${link}">Complete company setup</a></p><p>This link expires in 7 days.</p>`});}
  private publicAdmin(admin:any) { return { id:admin.id,name:admin.name,email:admin.email,role:admin.role,status:admin.status,lastLogin:admin.lastLogin,createdAt:admin.createdAt }; }
  private log(adminId:string,action:string,entityType:string,entityId?:string,details?:any) { return this.prisma.platformAuditLog.create({data:{adminId,action,entityType,entityId,details}}); }
}
