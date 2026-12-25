import { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getCurrentSuperAdminSession } from '@/lib/authSession';

export const dynamic = 'force-dynamic';

export default async function CompaniesLayout({ children }: { children: ReactNode }) {
  const session = await getCurrentSuperAdminSession();
  if (!session || !session.isSuperAdmin) {
    redirect('/super-admin/signin?from=/super-admin/companies');
  }
  return <>{children}</>;
}
