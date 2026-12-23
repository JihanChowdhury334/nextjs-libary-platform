import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Links from when this was a library lending app.
  async redirects() {
    return [
      { source: "/books/:path*", destination: "/events", permanent: false },
      { source: "/my-books", destination: "/my-tickets", permanent: false },
      { source: "/dashboard", destination: "/my-tickets", permanent: false },
    ];
  },
};

export default nextConfig;
