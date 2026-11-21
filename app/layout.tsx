import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, DM_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'ForgeBench — Open-Weight AI Workbench',
  description:
    'Open-weight AI Workbench for transparent context engineering, grounded research, app sandboxing, and agent sculpting.',
  openGraph: {
    title: 'ForgeBench — Open-Weight AI Workbench',
    description:
      'Open-weight AI Workbench for transparent context engineering, grounded research, app sandboxing, and agent sculpting.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ForgeBench — Open-Weight AI Workbench',
    description:
      'Open-weight AI Workbench for transparent context engineering, grounded research, app sandboxing, and agent sculpting.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`dark ${plusJakarta.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body
        className="bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 antialiased selection:bg-indigo-500/20 selection:text-indigo-600 dark:selection:text-indigo-300"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
