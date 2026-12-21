import type { Metadata } from "next";
import type { ReactNode } from "react";
import AppFxShell from "@/components/fx/AppFxShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "FIRELINE - Wildfire Simulation & Containment Intelligence",
  description: "Offline stochastic wildfire simulation, ensemble forecasting, MPC & counterfactual dispatch with paired statistical evaluation.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" data-quality="high" data-reduce-effects="false">
      <body className="min-h-screen antialiased">
        <AppFxShell>{children}</AppFxShell>
      </body>
    </html>
  );
}
