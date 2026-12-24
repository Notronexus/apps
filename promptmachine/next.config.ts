import type {NextConfig} from 'next';

// Beim Bauen (npm run build:web) entsteht eine statische Webseite für GitHub Pages:
// https://notronexus.github.io/apps/promptmachine/web/
// Beim Entwickeln (npm run dev) läuft die App weiter unter http://localhost:9002/
const isProd = process.env.NODE_ENV === 'production';
const basePath = isProd ? '/apps/promptmachine/web' : '';

const nextConfig: NextConfig = {
  output: 'export',
  basePath,
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
  trailingSlash: true,
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
