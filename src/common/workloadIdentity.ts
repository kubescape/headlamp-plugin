import { parseWlid } from './wlid';

type Metadata = {
  namespace?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
};

/** The WLID and container annotation retain identity when a label cannot hold the workload name. */
export function workloadIdentity(metadata?: Metadata) {
  const labels = metadata?.labels ?? {};
  const annotations = metadata?.annotations ?? {};
  const wlid = parseWlid(annotations['kubescape.io/wlid'] ?? '');
  const labelKind = labels['kubescape.io/workload-kind'];
  return {
    kind: wlid ? (labelKind?.toLowerCase() === wlid.kind ? labelKind : wlid.kind) : labelKind,
    name: wlid?.name ?? labels['kubescape.io/workload-name'],
    namespace: wlid?.namespace ?? labels['kubescape.io/workload-namespace'] ?? metadata?.namespace,
    container:
      annotations['kubescape.io/workload-container-name'] ??
      labels['kubescape.io/workload-container-name'],
  };
}
