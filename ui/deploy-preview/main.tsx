import { createRoot } from "react-dom/client";
import { GlassActionButton } from "./components/liquid-glass/glass-action-button";

const mount = document.querySelector("[data-deploy-preview]");
if (mount) {
  createRoot(mount).render(
    <GlassActionButton
      material="tinted"
      size="lg"
      className="appearance-none border-0 bg-[#2449b8] text-white"
      pendingLabel="Deploying…"
      successLabel="Deployed"
      aria-describedby="deployment-preview-description"
      onAction={() => new Promise((resolve) => window.setTimeout(resolve, 1200))}
    >
      Deploy
    </GlassActionButton>,
  );
}
