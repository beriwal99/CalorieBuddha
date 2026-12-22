import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Permit the laptop's Wi-Fi address when testing from a phone on the same network.
  allowedDevOrigins: ["192.168.31.172"],
};

export default nextConfig;
