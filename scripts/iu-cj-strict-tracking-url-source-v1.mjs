export const CJ_TRACKING_URL_SOURCE =
  "^https:\\/\\/www\\.(anrdoezrs|jdoqocy|dpbolvw|kqzyfj|tkqlhce)\\.(com|net)\\/click-\\d+-\\d+";

export function isStrictCjTrackingUrl(url) {
  return new RegExp(CJ_TRACKING_URL_SOURCE, "i").test(String(url || ""));
}
