/** The parts of a WLID such as wlid://cluster-prod/namespace-shop/deployment-web. */
export function parseWlid(
  wlid: string
): { cluster: string; namespace: string; kind: string; name: string } | undefined {
  const match = /^wlid:\/\/cluster-([^/]+)\/namespace-([^/]+)\/([a-zA-Z]+)-(.+)$/.exec(wlid);
  return match
    ? { cluster: match[1], namespace: match[2], kind: match[3].toLowerCase(), name: match[4] }
    : undefined;
}
