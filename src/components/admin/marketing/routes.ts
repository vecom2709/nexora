/** Pfade der Marketing-Verwaltung. */
export const MARKETING_ROUTES = {
  overview: "/admin/marketing",
  feed: "/admin/marketing/feed",
  campaigns: "/admin/marketing/campaigns",
  newCampaign: "/admin/marketing/campaigns/new",
  campaign: (id: string) => `/admin/marketing/campaigns/${encodeURIComponent(id)}`,
  content: "/admin/marketing/content",
  notifications: "/admin/marketing/notifications",
} as const;

export type MarketingTab = "overview" | "feed" | "campaigns" | "content" | "notifications";
