import type {Metadata, Viewport} from 'next';
import {Inter, Space_Grotesk} from 'next/font/google';
import {ServiceWorkerRegistration} from '@/components/ServiceWorkerRegistration';
import './globals.css';

// Die Schriften werden beim Bauen heruntergeladen und mit der App ausgeliefert,
// damit sie auch offline funktionieren und keine Anfrage an Google geht.
const inter = Inter({subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-inter'});
const spaceGrotesk = Space_Grotesk({subsets: ['latin'], weight: ['500', '700'], variable: '--font-space-grotesk'});

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const metadata: Metadata = {
  title: 'Promptmachine',
  description: 'Prompts in verschachtelten Tabs sammeln und ordnen. Alle Daten bleiben auf deinem Gerät.',
  manifest: `${basePath}/manifest.webmanifest`,
  icons: {
    icon: `${basePath}/icon-192.png`,
    apple: `${basePath}/icon-192.png`,
  },
};

export const viewport: Viewport = {
  themeColor: '#386ED1',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="de" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body className="font-body antialiased">
        {children}
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
