import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

// Sent with every response. The Content-Security-Policy is limited to directives
// that cannot interfere with Google Maps; it stops the panel from being framed
// (clickjacking) and blocks plugins and <base> hijacking.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  ...(isProduction ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
];

const nextConfig: NextConfig = {
  // Do not advertise the framework.
  poweredByHeader: false,
  compiler: {
    // Debug logging must not reach browsers or production logs; errors and warnings stay.
    removeConsole: isProduction ? { exclude: ["error", "warn"] } : false,
  },
  // Optimize for Vercel free plan
  output: 'standalone',
  
  // Configure external packages for server components
  serverExternalPackages: ['@vercel/blob', 'bcrypt'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.public.blob.vercel-storage.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '*.blob.vercel-storage.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '7wrvwal0c4f2v4r6.public.blob.vercel-storage.com',
        port: '',
        pathname: '/**',
      },
      // Additional hostname patterns for latest Vercel Blob
      {
        protocol: 'https',
        hostname: 'blob.vercel-storage.com',
        port: '',
        pathname: '/**',
      }
    ],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Customer data must not be kept by shared or browser caches.
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
  webpack: (config, { isServer }) => {
    // Handle node: scheme imports for client-side builds
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
        stream: false,
        util: false,
        events: false,
        buffer: false,
      };
    }
    return config;
  },
};

export default nextConfig;
