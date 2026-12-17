import type { HonestyBadge as HonestyBadgeType } from "../types";

interface Props {
  badge: HonestyBadgeType;
}

export function HonestyBadge({ badge }: Props) {
  const cls =
    badge === "LIVE"
      ? "badge badge-live"
      : badge === "SIMULATED"
        ? "badge badge-simulated"
        : "badge badge-preloaded";

  return <span className={cls}>{badge}</span>;
}
