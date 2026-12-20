import type { AppTab, TripStatus } from "../types";

interface Props {
  activeTab: AppTab;
  onChangeTab: (tab: AppTab) => void;
  alertStatus?: TripStatus;
}

export function BottomNav({ activeTab, onChangeTab, alertStatus }: Props) {
  const hasActiveRisk = alertStatus === "AT_RISK" || alertStatus === "MISSED";

  return (
    <nav className="bottom-nav" aria-label="Primary App Navigation">
      <button
        type="button"
        className={activeTab === "my_train" ? "nav-tile active" : "nav-tile"}
        onClick={() => onChangeTab("my_train")}
      >
        {/* CUSTOM_ICON_MY_TRAIN: Replace SVG inside icon-slot with custom icon asset later */}
        <span className="nav-icon-slot" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="5" y="3" width="14" height="14" rx="3" />
            <path d="M5 11h14M9 17l-2 4M15 17l2 4" />
            <circle cx="9" cy="14" r="1" fill="currentColor" />
            <circle cx="15" cy="14" r="1" fill="currentColor" />
          </svg>
        </span>
        <span className="nav-label">MY TRAIN</span>
      </button>

      <button
        type="button"
        className={activeTab === "predict" ? "nav-tile active" : "nav-tile"}
        onClick={() => onChangeTab("predict")}
      >
        {/* CUSTOM_ICON_PREDICT: Replace SVG inside icon-slot with custom icon asset later */}
        <span className="nav-icon-slot" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 3v18h18" />
            <path d="m19 9-5 5-4-4-3 3" />
          </svg>
        </span>
        <span className="nav-label">PREDICT</span>
      </button>

      <button
        type="button"
        className={activeTab === "alert" ? "nav-tile active" : "nav-tile"}
        onClick={() => onChangeTab("alert")}
      >
        {/* CUSTOM_ICON_ALERT: Replace SVG inside icon-slot with custom icon asset later */}
        <span className="nav-icon-slot" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
          {hasActiveRisk && (
            <span
              className={
                alertStatus === "MISSED" ? "nav-alert-dot dot-red" : "nav-alert-dot dot-amber"
              }
            />
          )}
        </span>
        <span className="nav-label">ALERT</span>
      </button>

      <button
        type="button"
        className={activeTab === "profile" ? "nav-tile active" : "nav-tile"}
        onClick={() => onChangeTab("profile")}
      >
        {/* CUSTOM_ICON_PROFILE: Replace SVG inside icon-slot with custom icon asset later */}
        <span className="nav-icon-slot" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
        </span>
        <span className="nav-label">PROFILE</span>
      </button>
    </nav>
  );
}
