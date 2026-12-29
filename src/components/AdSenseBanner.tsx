import React from 'react';

export type AdSlotType =
  | 'header'
  | 'in-content'
  | 'sidebar'
  | 'download'
  | 'processing'
  | 'leaderboard'
  | 'rectangle';

interface AdSenseBannerProps {
  slotType?: AdSlotType;
  className?: string;
  onOpenAdGuide?: () => void;
  /** Optional active Google AdSense ad unit slot ID. Leave unset to keep collapsed. */
  adSlotId?: string;
  /** Optional Google AdSense publisher client ID (e.g. ca-pub-XXXXXXXXXXXXXXXX). */
  adClientId?: string;
}

/**
 * AdSenseBanner
 *
 * Intentionally renders nothing (null / collapsed) until a real, active
 * Google AdSense client ID and slot ID are provided so that no empty or
 * fake placeholder ad boxes appear on the live site.
 */
export const AdSenseBanner: React.FC<AdSenseBannerProps> = ({
  slotType = 'leaderboard',
  className = '',
  adSlotId,
  adClientId,
}) => {
  if (!adClientId || !adSlotId) {
    return null;
  }

  return (
    <aside
      className={`ad-slot-${slotType} w-full max-w-5xl mx-auto my-6 px-4 ${className}`}
      aria-label="Advertisement"
    >
      <ins
        className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client={adClientId}
        data-ad-slot={adSlotId}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
};
