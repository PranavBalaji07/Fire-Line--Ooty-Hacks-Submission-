import { createRoot } from "react-dom/client";
import Dashboard from "../src/components/Dashboard";
import AppFxShell from "../src/components/fx/AppFxShell";
import { installOfflineFetch } from "./offlineFetch";

(window as Window & { __FIRELINE_REPORTS_BASE__?: string }).__FIRELINE_REPORTS_BASE__ = "./api-data/reports";
installOfflineFetch();

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <AppFxShell>
      <Dashboard />
    </AppFxShell>,
  );
}
