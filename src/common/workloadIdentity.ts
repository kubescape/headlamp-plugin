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
  const labelNamespace = labels['kubescape.io/workload-namespace'];
  const labelName = labels['kubescape.io/workload-name'];
  const labelContainer = labels['kubescape.io/workload-container-name'];
  const container = annotations['kubescape.io/workload-container-name'];
  const namespace = wlid?.namespace ?? labelNamespace ?? metadata?.namespace;
  // Kubevuln stores host summaries in its own namespace. Only the host
  // kind uses a synthetic namespace, not every object in a namespace named host.
  const host = wlid?.kind === 'host' && wlid.namespace === 'host';
  // Missing labels are expected on long names. Contradictory values are
  // still useful for display, but cannot identify an exception subject.
  const conflict = Boolean(
    (wlid &&
      ((labelKind && labelKind.toLowerCase() !== wlid.kind) ||
        (labelName && labelName !== wlid.name) ||
        (labelNamespace && labelNamespace !== wlid.namespace))) ||
      (!host && metadata?.namespace && metadata.namespace !== namespace) ||
      (container && labelContainer && container !== labelContainer)
  );
  return {
    conflict,
    kind: wlid ? (labelKind?.toLowerCase() === wlid.kind ? labelKind : wlid.kind) : labelKind,
    name: wlid?.name ?? labelName,
    namespace,
    container: container ?? labelContainer,
  };
}
