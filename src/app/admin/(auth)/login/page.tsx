import type { Metadata } from 'next';
import LoginForm from '@/components/admin/LoginForm';

export const metadata: Metadata = {
  title: 'Sign In — House of Avenya Admin',
  description:
    'Sign in to the House of Avenya admin panel to manage the catalogue.',
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const accessDenied = params.error === 'access_denied';
  return <LoginForm accessDenied={accessDenied} />;
}
