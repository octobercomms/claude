// Which features this tenant has, as the server reported them.
//
// /api/auth/me sends the ENABLED list, not the raw overrides, so the defaults
// live only in the backend registry (backend/src/features.js). Mirroring them
// here is how the two would drift, and a section that the interface shows but
// the API 404s is worse than one that is simply absent.
//
// An unloaded or absent list means off. That is deliberate: it makes the gate
// fail closed, so a switched-off section is never briefly visible while /me is
// in flight.
export function hasFeature(user, key) {
  const list = user && user.features;
  return Array.isArray(list) && list.includes(key);
}
