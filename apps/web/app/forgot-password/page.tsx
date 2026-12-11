import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/PasswordForms';
export const metadata: Metadata = { title: 'Forgot password', robots: { index: false } };
export default function Page() { return <ForgotPasswordForm />; }
