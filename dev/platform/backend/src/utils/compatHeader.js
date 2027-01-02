'use strict';
// Reading a header that crosses a deployment boundary.
//
// Renaming OMI to Corbel renamed these headers on both sides at once, which is
// only safe when both sides deploy together. These do not:
//
//   X-Corbel-Client / -Version   the WordPress plugin, installed on client
//                                sites and updated on each site's own schedule
//   X-Corbel-Signature           the Shopify app, deployed to Shopify separately
//   X-OMI-Key                    the Gmail add-on, pasted into Apps Script by hand
//
// The platform always deploys first. So for a window measured in weeks, every
// caller still on an older build sends the old name, and a server that only
// accepts the new one rejects them. For the Shopify signature that is an
// authentication failure, not a degraded feature.
//
// Read both. Drop the old name only once the clients have all moved, which is
// a decision someone has to make by looking, not a date to guess at now.
function compatHeader(req, current, legacy) {
  const v = req.get(current);
  return (v === undefined || v === null || v === '') ? req.get(legacy) : v;
}
module.exports = { compatHeader };
