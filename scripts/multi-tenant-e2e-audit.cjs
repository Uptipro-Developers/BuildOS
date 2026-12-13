#!/usr/bin/env node
require('../server/node_modules/dotenv').config({ path: require('path').join(__dirname, '../server/.env') });
const fs = require('fs');
const path = require('path');
const jwt = require('../server/node_modules/jsonwebtoken');
const { PrismaClient } = require('../server/node_modules/@prisma/client');
const { chromium } = require('playwright');

const prisma = new PrismaClient();
const appUrl = process.env.BUILDOS_URL || 'http://localhost:5173';
const apiUrl = process.env.BUILDOS_API_URL || 'http://localhost:3001/api';
const outDir = path.join(__dirname, '../outputs/tenant-audit');
const emails = [process.env.TENANT_TAIWO_EMAIL || 'admin@buildos.ng', process.env.TENANT_DISCRETE_EMAIL || 'thiscreetapp@gmail.com'];
const genericUiLabels = new Set(['Admin User','Employee','Human Resources','Engineering','Delete','Supply Chain','Switch']);

const routes = [
  '/apps', '/apps/partner',
  '/apps/construction/dashboard','/apps/construction/projects','/apps/construction/schedule','/apps/construction/tasks','/apps/construction/my-tasks','/apps/construction/daily-reports','/apps/construction/attendance','/apps/construction/boq-bom','/apps/construction/resources','/apps/construction/issues','/apps/construction/change-requests','/apps/construction/delays','/apps/construction/quality','/apps/construction/hse','/apps/construction/documents','/apps/construction/costs','/apps/construction/finance','/apps/construction/funding','/apps/construction/stakeholders','/apps/construction/reports','/apps/construction/resource-hub','/apps/construction/resource-planning','/apps/construction/approvals','/apps/construction/settings','/apps/construction/disbursements','/apps/construction/communications',
  '/apps/finance/dashboard','/apps/finance/chart-of-accounts','/apps/finance/journal','/apps/finance/accruals','/apps/finance/expenses','/apps/finance/income','/apps/finance/budget','/apps/finance/project-estimates','/apps/finance/payments','/apps/finance/payroll','/apps/finance/claims','/apps/finance/approvals','/apps/finance/general-ledger','/apps/finance/ledger','/apps/finance/reports','/apps/finance/config','/apps/finance/tasks','/apps/finance/my-tasks','/apps/finance/process-mapping','/apps/finance/purchase-invoice','/apps/finance/budget-tracking','/apps/finance/expenses-list','/apps/finance/scheduled-posting','/apps/finance/transactions','/apps/finance/year-end-close','/apps/finance/fiscal-years',
  '/apps/procurement/dashboard','/apps/procurement/inventory','/apps/procurement/stock-levels','/apps/procurement/stock-movement','/apps/procurement/material-requests','/apps/procurement/purchase-requests','/apps/procurement/purchase-orders','/apps/procurement/goods-receipt','/apps/procurement/suppliers','/apps/procurement/approvals','/apps/procurement/reports','/apps/procurement/tasks','/apps/procurement/my-tasks','/apps/procurement/sent-requests','/apps/procurement/received-quotes','/apps/procurement/supplier-compliance','/apps/procurement/config',
  '/apps/hr/dashboard','/apps/hr/employees','/apps/hr/departments','/apps/hr/org-structure','/apps/hr/hr-roles','/apps/hr/attendance','/apps/hr/attendance-logs','/apps/hr/payroll','/apps/hr/salary-structure','/apps/hr/payroll-processing','/apps/hr/workforce','/apps/hr/reports','/apps/hr/leave-requests','/apps/hr/leave-balances','/apps/hr/hr-general-setup','/apps/hr/payroll-periods','/apps/hr/bank-names','/apps/hr/leave-type-setup','/apps/hr/claim-type-setup','/apps/hr/base-calendar','/apps/hr/settings','/apps/hr/approvals','/apps/hr/hr-tasks','/apps/hr/my-tasks',
  '/apps/ess/dashboard','/apps/ess/requests','/apps/ess/submit','/apps/ess/projects','/apps/ess/profile','/apps/ess/activity','/apps/ess/tasks','/apps/ess/approvals','/apps/ess/payslips','/apps/ess/attendance','/apps/ess/appraisals','/apps/ess/log-issues',
  '/apps/admin/dashboard','/apps/admin/users','/apps/admin/roles','/apps/admin/user-permissions','/apps/admin/company-profile','/apps/admin/board-of-directors','/apps/admin/general-settings','/apps/admin/units','/apps/admin/project-config','/apps/admin/report-builder','/apps/admin/report-automation','/apps/admin/notifications','/apps/admin/audit-logs','/apps/admin/integrations','/apps/admin/approvals','/apps/admin/email-config','/apps/admin/issue-types','/apps/admin/change-categories','/apps/admin/financial-config','/apps/admin/changelog',
  '/apps/storefront/dashboard','/apps/storefront/all-materials','/apps/storefront/general-store','/apps/storefront/project-stores','/apps/storefront/stock-movement','/apps/storefront/incoming-requests','/apps/storefront/stock-transfers','/apps/storefront/returns','/apps/storefront/approvals','/apps/storefront/reports','/apps/storefront/tasks','/apps/storefront/my-tasks','/apps/storefront/config',
];

const apiPaths = [
  '/projects','/tasks','/construction-tasks','/daily-reports','/construction-settings/project-sectors','/workforce-allocation','/resource-planning','/resource-allocations',
  '/materials','/stores','/store-items','/stock-movements','/stock-transfers','/material-requests','/material-returns','/store-grns',
  '/purchase-requests','/purchase-invoices','/sent-rfqs','/received-quotes','/purchase-orders','/goods-receipts','/suppliers',
  '/employees','/departments','/leave-requests','/attendance','/payroll-runs','/expenses','/income','/budgets','/vendors','/claims',
  '/admin/users','/workflows','/notifications','/audit-logs','/reports/generate/hr-summary','/reports/generate/project-status',
];

function tokenFor(user) {
  return jwt.sign({ sub:user.id,email:user.email,role:user.role,assignedApps:user.assignedApps }, process.env.JWT_SECRET || 'buildos_jwt_secret_change_in_production', { expiresIn:'45m' });
}
function walk(value, visit) {
  if (Array.isArray(value)) return value.forEach(v => walk(v, visit));
  if (value && typeof value === 'object') return Object.entries(value).forEach(([k,v]) => { visit(k,v); walk(v,visit); });
}
async function tenantOracle(user) {
  const cid = user.companyId;
  const [company, projects, materials, stores, prs, pos, employees, departments, suppliers, users] = await Promise.all([
    prisma.company.findUnique({where:{id:cid},select:{id:true,name:true,companyCode:true}}),
    prisma.project.findMany({where:{ownerCompanyId:cid},select:{id:true,name:true}}),
    prisma.material.findMany({where:{companyId:cid},select:{id:true,name:true,sku:true}}),
    prisma.store.findMany({where:{companyId:cid},select:{id:true,name:true}}),
    prisma.purchaseRequest.findMany({where:{companyId:cid},select:{id:true,prRef:true,title:true}}),
    prisma.purchaseOrder.findMany({where:{companyId:cid},select:{id:true,poRef:true}}),
    prisma.employee.findMany({where:{companyId:cid},select:{id:true,firstName:true,lastName:true,email:true}}),
    prisma.department.findMany({where:{companyId:cid},select:{id:true,name:true}}),
    prisma.supplier.findMany({where:{companyId:cid},select:{id:true,name:true,email:true}}),
    prisma.user.findMany({where:{companyId:cid},select:{id:true,name:true,email:true}}),
  ]);
  const rows = [company,...projects,...materials,...stores,...prs,...pos,...employees,...departments,...suppliers,...users].filter(Boolean);
  const ids = new Set([cid,...rows.map(r=>r.id).filter(Boolean)]);
  const labels = new Set();
  for (const row of rows) for (const value of Object.values(row)) if (typeof value === 'string' && value.length >= 6 && value !== cid) labels.add(value);
  for (const e of employees) labels.add(`${e.firstName} ${e.lastName}`.trim());
  return { company, ids:[...ids], labels:[...labels] };
}

async function auditApi(user, token, foreign) {
  const results=[];
  for (const route of apiPaths) {
    try {
      const res=await fetch(apiUrl+route,{headers:{authorization:`Bearer ${token}`}});
      const text=await res.text(); let body; try{body=JSON.parse(text)}catch{body=text}
      const leaked=[];
      walk(body,(_k,v)=>{ if(typeof v==='string' && foreign.ids.includes(v)) leaked.push(v); });
      results.push({route,status:res.status,leaked:[...new Set(leaked)],serverError:res.status>=500});
    } catch(error) { results.push({route,status:0,error:error.message}); }
  }
  return results;
}

async function auditUi(browser,user,token,foreign,own) {
  const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
  await context.addInitScript(({token,user})=>{localStorage.setItem('auth_token',token);localStorage.setItem('refresh_token',token);localStorage.setItem('auth_user',JSON.stringify(user));},{token,user:{id:user.id,name:user.name,email:user.email,role:user.role,assignedApps:user.assignedApps}});
  const page=await context.newPage(); const results=[];
  for(const route of routes){
    const errors=[]; const badResponses=[];
    const onError=e=>errors.push(e.message); const onResponse=r=>{if(r.url().includes('/api/')&&r.status()>=500)badResponses.push({status:r.status(),url:r.url()})};
    page.on('pageerror',onError); page.on('response',onResponse);
    try{
      const res=await page.goto(appUrl+route,{waitUntil:'domcontentloaded',timeout:30000});
      await page.waitForTimeout(450);
      const body=(await page.locator('body').innerText()).replace(/\s+/g,' ');
      const uniqueForeign=foreign.labels.filter(x=>!own.labels.includes(x)&&!genericUiLabels.has(x));
      const leaked=uniqueForeign.filter(x=>body.toLowerCase().includes(x.toLowerCase())).slice(0,20);
      results.push({route,status:res?.status()||0,finalUrl:page.url().replace(appUrl,''),leaked,errors,badResponses});
    }catch(error){results.push({route,status:0,error:error.message,errors,badResponses});}
    page.off('pageerror',onError); page.off('response',onResponse);
  }
  await context.close(); return results;
}

async function crossIdAudit(user,token,foreign){
  const probes=[];
  const targets=[['projects',foreign.projectId],['materials',foreign.materialId],['stores',foreign.storeId],['purchase-requests',foreign.prId],['purchase-orders',foreign.poId],['employees',foreign.employeeId],['departments',foreign.departmentId]];
  for(const [type,id] of targets){if(!id)continue;const res=await fetch(`${apiUrl}/${type}/${id}`,{headers:{authorization:`Bearer ${token}`}});probes.push({type,id,status:res.status,unsafe:res.status>=200&&res.status<300});}
  return probes;
}

async function main(){
  fs.mkdirSync(outDir,{recursive:true});
  const users=await prisma.user.findMany({where:{email:{in:emails}},select:{id:true,name:true,email:true,role:true,assignedApps:true,companyId:true}});
  if(users.length!==2)throw new Error(`Expected both tenant accounts (${emails.join(', ')}), found ${users.length}`);
  const tenants=[]; for(const user of users)tenants.push({user,oracle:await tenantOracle(user),token:tokenFor(user)});
  for(const t of tenants){const o=t.oracle; t.sample={projectId:o.ids.find(id=>id!==t.user.companyId&&id.startsWith('cm'))};}
  // Resolve typed record IDs for direct-ID probes.
  for(const t of tenants){const cid=t.user.companyId;t.typed={
    projectId:(await prisma.project.findFirst({where:{ownerCompanyId:cid},select:{id:true}}))?.id,
    materialId:(await prisma.material.findFirst({where:{companyId:cid},select:{id:true}}))?.id,
    storeId:(await prisma.store.findFirst({where:{companyId:cid},select:{id:true}}))?.id,
    prId:(await prisma.purchaseRequest.findFirst({where:{companyId:cid},select:{id:true}}))?.id,
    poId:(await prisma.purchaseOrder.findFirst({where:{companyId:cid},select:{id:true}}))?.id,
    employeeId:(await prisma.employee.findFirst({where:{companyId:cid},select:{id:true}}))?.id,
    departmentId:(await prisma.department.findFirst({where:{companyId:cid},select:{id:true}}))?.id,
  };}
  const browser=await chromium.launch({headless:true}); const report={generatedAt:new Date().toISOString(),appUrl,apiUrl,tenants:[]};
  for(const current of tenants){const foreign=tenants.find(t=>t!==current);const api=await auditApi(current.user,current.token,foreign.oracle);const ui=await auditUi(browser,current.user,current.token,foreign.oracle,current.oracle);const direct=await crossIdAudit(current.user,current.token,foreign.typed);report.tenants.push({email:current.user.email,company:current.oracle.company,api,ui,direct});}
  await browser.close(); await prisma.$disconnect();
  const failures=[];for(const t of report.tenants){for(const x of t.api)if(x.leaked?.length||x.serverError||x.status===0)failures.push({tenant:t.email,layer:'api',...x});for(const x of t.ui)if(x.leaked?.length||x.errors?.length||x.badResponses?.length||x.status===0)failures.push({tenant:t.email,layer:'ui',...x});for(const x of t.direct)if(x.unsafe)failures.push({tenant:t.email,layer:'direct-id',...x});}
  report.summary={tenantCount:report.tenants.length,uiRoutesPerTenant:routes.length,apiRoutesPerTenant:apiPaths.length,directIdProbes:report.tenants.reduce((n,t)=>n+t.direct.length,0),failures:failures.length};report.failures=failures;
  fs.writeFileSync(path.join(outDir,'latest.json'),JSON.stringify(report,null,2));
  const md=[`# BuildOS Multi-Tenant E2E Audit`,``,`Generated: ${report.generatedAt}`,``,`- Tenants: ${report.summary.tenantCount}` ,`- UI routes per tenant: ${report.summary.uiRoutesPerTenant}`,`- API routes per tenant: ${report.summary.apiRoutesPerTenant}`,`- Direct-ID probes: ${report.summary.directIdProbes}`,`- Failures: ${report.summary.failures}`,``,...(failures.length?failures.map(f=>`- **${f.tenant} / ${f.layer}** ${f.route||f.type}: ${JSON.stringify(f.leaked||f.errors||f.badResponses||f.status)}`):['All audited tenant boundaries passed.'])];fs.writeFileSync(path.join(outDir,'latest.md'),md.join('\n'));
  console.log(JSON.stringify(report.summary,null,2)); if(failures.length)process.exitCode=2;
}
main().catch(async e=>{console.error(e);await prisma.$disconnect();process.exit(1)});
