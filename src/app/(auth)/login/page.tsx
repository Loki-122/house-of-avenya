import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getCustomerSession } from '@/lib/auth';
import LoginForm from './LoginForm';

export const metadata: Metadata = {
  title: 'Sign In — House of Avenya',
  description: 'Sign in to your House of Avenya account.',
  robots: { index: false, follow: false },
};

export default async function LoginPage() {
  const customerSession = await getCustomerSession();
  if (customerSession) {
    redirect('/account');
  }

  return <LoginForm />;
}
