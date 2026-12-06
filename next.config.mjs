/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    return [
      // Old Malay route names -> English. Query parameters (including
      // the ?slide=&t= deep links in already-downloaded PDFs) are kept.
      { source: "/mula", destination: "/start", permanent: true },
      { source: "/kuliah/baru", destination: "/lectures/new", permanent: true },
      { source: "/kuliah/:id", destination: "/lectures/:id", permanent: true },
      { source: "/kuliah", destination: "/lectures", permanent: true },
    ];
  },
};

export default nextConfig;
