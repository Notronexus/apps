import type {NextConfig} from 'next';

// Beim Bauen (npm run build:web) entsteht eine statische Webseite für GitHub Pages:
// https://notronexus.github.io/apps/promptmachine/web/
// Beim Entwickeln (npm run dev) läuft die App weiter unter http://localhost:9002/
const isProd = process.env.NODE_ENV === 'production';

const nextConfig: NextConfig = {
  output: 'export',
  basePath: isProd ? '/apps/promptmachine/web' : '',
  trailingSlash: true,
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
