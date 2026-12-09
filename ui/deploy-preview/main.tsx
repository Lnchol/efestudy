import { createRoot } from "react-dom/client";
import { GlassActionButton } from "./components/liquid-glass/glass-action-button";
import { GlassButton } from "./components/liquid-glass/glass-button";
import { GlassCard } from "./components/liquid-glass/glass-card";

const browse = document.querySelector("[data-glass-browse]");
const browseLink = browse?.querySelector("a");
const browseLabel = browseLink?.querySelector("span");
if (browse && browseLink && browseLabel) {
  createRoot(browse).render(
    <GlassButton
      asChild
      size="lg"
      material="tinted"
      pull={false}
      className="mt-6 bg-[#2449b8] text-white no-underline"
      icon={<span aria-hidden="true">↓</span>}
    >
      <a href={browseLink.getAttribute("href") ?? "#courses"}>{browseLabel.textContent}</a>
    </GlassButton>,
  );
}

const session = document.querySelector("[data-glass-session]");
const sessionTitle = session?.querySelector("h2");
if (session && sessionTitle) {
  const phases = Array.from(session.querySelectorAll("li"), (item) => ({
    label: item.querySelector("span")?.textContent,
    duration: item.querySelector("strong")?.textContent,
  }));
  createRoot(session).render(
    <GlassCard className="rounded-[1.3rem]">
      <section className="study-cycle study-cycle-content" aria-labelledby={sessionTitle.id}>
        <h2 id={sessionTitle.id}>{sessionTitle.textContent}</h2>
        <ol>
          {phases.map(({ label, duration }) => (
            <li key={label}>
              <span>{label}</span>
              <strong>{duration}</strong>
            </li>
          ))}
        </ol>
      </section>
    </GlassCard>,
  );
}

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
