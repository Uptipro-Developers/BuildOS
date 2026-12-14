import { useEffect, useState } from 'react';
import { Building2, Mail, Plus, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router';
import { platformFetch, type PlatformCompany } from '../../api/platform';
import { toast } from 'sonner';

const initial = { name: '', companyCode: '', email: '', phone: '', address: '' };

export function PlatformCompaniesPage() {
  const nav = useNavigate();
  const [rows, setRows] = useState<PlatformCompany[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(initial);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const load = () => platformFetch<PlatformCompany[]>('/companies').then(setRows);

  useEffect(() => { void load(); }, []);

  const filtered = rows.filter((company) =>
    `${company.name} ${company.companyCode} ${company.email || ''}`.toLowerCase().includes(q.toLowerCase()),
  );

  const resendInvite = async (company: PlatformCompany) => {
    setResendingId(company.id);
    try {
      await platformFetch<{ message: string }>(`/companies/${company.id}/resend-setup`, { method: 'POST' });
      toast.success(`Setup invitation resent to ${company.email}.`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to resend invitation');
    } finally {
      setResendingId(null);
    }
  };

  return <div className="space-y-5 p-8">
    <div className="flex justify-between">
      <div><h1 className="text-2xl font-semibold">Companies</h1><p className="text-sm text-gray-500">Register, inspect and manage BuildOS company accounts.</p></div>
      <button onClick={() => setOpen(true)} className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"><Plus className="h-4 w-4"/>Register Company</button>
    </div>
    <div className="relative max-w-md"><Search className="absolute left-3 top-3 h-4 w-4 text-gray-400"/><input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search companies" className="w-full rounded-lg border bg-white py-2.5 pl-9 pr-3"/></div>
    <div className="overflow-hidden rounded-xl border bg-white"><table className="w-full text-left text-sm">
      <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="p-4">Company</th><th>Company email</th><th>Users</th><th>Projects</th><th>Status</th><th className="pr-4 text-right">Action</th></tr></thead>
      <tbody className="divide-y">{filtered.map((company) => {
        const canResend = company.status === 'pending_setup' && Boolean(company.email);
        const isResending = resendingId === company.id;
        return <tr key={company.id} onClick={() => nav(`/platform/companies/${company.id}`)} className="cursor-pointer hover:bg-gray-50">
          <td className="p-4"><div className="flex gap-3"><Building2 className="text-indigo-600"/><div><b>{company.name}</b><p className="text-xs text-gray-500">{company.companyCode}</p></div></div></td>
          <td>{company.email || '—'}</td><td>{company._count.users}</td><td>{company._count.ownedProjects}</td>
          <td><span className={`rounded-full px-2 py-1 text-xs capitalize ${company.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{company.status.replace('_', ' ')}</span></td>
          <td className="pr-4 text-right">{canResend ? <button type="button" disabled={isResending} onClick={(event) => { event.stopPropagation(); void resendInvite(company); }} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60"><Mail className="h-3.5 w-3.5"/>{isResending ? 'Sending…' : 'Resend invite'}</button> : <span className="text-xs text-gray-400">—</span>}</td>
        </tr>;
      })}</tbody>
    </table></div>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><form onSubmit={async (event) => { event.preventDefault(); try { await platformFetch('/companies', { method: 'POST', body: JSON.stringify(f) }); toast.success('Company registered. Setup email sent to the company address.'); setOpen(false); setF(initial); await load(); } catch (error) { toast.error(error instanceof Error ? error.message : 'Failed'); } }} className="w-full max-w-2xl rounded-2xl bg-white">
      <div className="flex justify-between border-b p-5"><div><h2 className="font-semibold">Register company</h2><p className="text-sm text-gray-500">The company email will receive a secure link to create its administrator password and complete its profile.</p></div><button type="button" onClick={() => setOpen(false)}><X/></button></div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">{Object.entries(f).map(([key, value]) => <label key={key} className={key === 'address' ? 'sm:col-span-2' : ''}><span className="mb-1 block text-sm font-medium">{{ name: 'Company name *', companyCode: 'Company code', email: 'Company email *', phone: 'Phone', address: 'Address' }[key as keyof typeof f]}</span><input required={['name', 'email'].includes(key)} type={key === 'email' ? 'email' : 'text'} value={value} onChange={(event) => setF({ ...f, [key]: event.target.value })} className="w-full rounded-lg border px-3 py-2"/></label>)}</div>
      <div className="flex justify-end gap-2 border-t p-4"><button type="button" onClick={() => setOpen(false)} className="rounded-lg border px-4 py-2">Cancel</button><button className="rounded-lg bg-indigo-600 px-4 py-2 text-white">Register and send setup email</button></div>
    </form></div>}
  </div>;
}
