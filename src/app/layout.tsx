import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Guruji Idli ERP — Central Kitchen, Multi-Branch & POS Suite",
  description:
    "Integrated Enterprise Resource Planning software for Guruji Idli Manufacturing, Central Kitchen, Branch Outlets, Inventory, POS Billing, HR & GST Finance.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Guruji Idli",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#ea580c",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 overflow-x-hidden">{children}</body>
    </html>
  );
}
