import { cn } from "@/lib/utils";

/** The herd's tab: the kelpie's head in profile, drawn as lucide draws its neighbours (24 grid, 2px
 *  round stroke, currentColor, no fill). One closed silhouette — two pointed ears, the muzzle — and an
 *  eye; no headset: at 22px it read as a stray stroke and hid the dog. */
export function KelpieIcon({ className }: { className?: string }) {
  return (
    <svg
      data-kelpie
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6.5 21v-3c0-3-2-4-2-7.5L4 3l4.5 4.5H10L13.5 2.5 15 9l5.6 2.8a1.4 1.4 0 0 1 .2 2.4L18 16c-1.5.9-3 .9-4.5 0" />
      <path d="M12.5 11.5h.01" />
    </svg>
  );
}

/** The orchestrator's face where it speaks: the detailed head (docs/media/herdwise-mascot-head.svg,
 *  served from public/). Decorative — its name is written beside it, if only for screen readers. Size from `className`. */
export function KelpieAvatar({ className }: { className?: string }) {
  return <img src={`${import.meta.env.BASE_URL}herdwise-mascot-head.svg`} alt="" draggable={false} className={cn("shrink-0 select-none", className)} />;
}

/** The orchestrator as one element, in the app's header and its panel's row: the avatar, grey while stopped,
 *  and an arc turning round it while it works (linear: constant motion); a full fixed ring under reduced motion. */
export function OrchestratorAvatar({ working, stopped }: { working: boolean; stopped: boolean }) {
  return (
    <span className="relative inline-flex size-7 shrink-0 items-center justify-center">
      {/* A profile picture among line icons: round, in colour. */}
      <KelpieAvatar className={cn("size-6 rounded-full bg-muted p-px ring-1 ring-border", stopped && "opacity-60 grayscale")} />
      {working && (
        <span
          aria-hidden
          data-orch-ring
          className="pointer-events-none absolute inset-0 rounded-full border-2 border-transparent border-t-signal-working animate-spin [animation-duration:1s] motion-reduce:animate-none motion-reduce:border-signal-working"
        />
      )}
    </span>
  );
}
