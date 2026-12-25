import { stream } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { useEffect, useRef } from 'react';

interface ScanMetadata {
  name: string;
  namespace: string;
  resourceVersion?: string;
  uid?: string;
}

interface ScanEvent {
  type: string;
  object?: { metadata?: ScanMetadata };
}

// Storage can send metadata-only events. Use them to invalidate the current
// result, never as a replacement for the full report and its findings.
export function useScanWatch(
  cluster: string | undefined,
  resource:
    | 'workloadconfigurationscans'
    | 'vulnerabilitymanifestsummaries'
    | 'vulnerabilitymanifests',
  target: ScanMetadata | undefined,
  refresh: () => void
) {
  const { name, namespace } = target ?? {};
  const current = useRef(target);
  useEffect(() => {
    current.current = target;
  }, [target]);

  useEffect(() => {
    if (!name || !namespace) return;
    const query = new URLSearchParams({ watch: '1', fieldSelector: 'metadata.name=' + name });
    const path = `/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/${namespace}/${resource}`;
    let active = true;
    const subscription = stream<ScanEvent>(
      `${path}?${query}`,
      ({ type, object }) => {
        const metadata = object?.metadata;
        if (!active || metadata?.name !== name || metadata.namespace !== namespace) return;
        if (type !== 'ADDED' && type !== 'MODIFIED' && type !== 'DELETED') return;
        // Opening or reconnecting the watch can replay the object we just read.
        if (
          type === 'ADDED' &&
          metadata.resourceVersion &&
          metadata.resourceVersion === current.current?.resourceVersion &&
          metadata.uid === current.current?.uid
        ) {
          return;
        }
        refresh();
      },
      { cluster, isJson: true }
    );
    return () => {
      active = false;
      subscription.cancel();
    };
  }, [cluster, resource, namespace, name, refresh]);
}
