export function proxyHeaders(incoming, owner) {
  const headers = { "x-genny-owner": owner };
  for (const field of [
    "origin",
    "sec-fetch-site",
    "sec-fetch-mode",
    "sec-fetch-dest",
    "content-type",
    "content-length",
    "idempotency-key",
    "accept",
  ])
    if (incoming[field] !== undefined) headers[field] = incoming[field];
  return headers;
}
