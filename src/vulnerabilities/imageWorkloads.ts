/*
  The workloads that run an image, from the vulnerability summaries of their containers.
*/
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { getAllowedNamespaces } from '../common/clusterContext';
import { workloadIdentity } from '../common/workloadIdentity';
import { getScanTime } from './reportTimestamp';

export interface ImageWorkload {
  identityConflict: boolean;
  kind: string;
  name: string;
  namespace: string;
  container: string;
  // the VulnerabilityManifestSummary of the container
  summaryName: string;
  summaryNamespace: string;
  scannedAt?: string;
}

const summaries = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';

/**
 * The containers that run the image with the given kubescape.io/image-id label. The summaries
 * of their containers carry the same label as the report of the image; their metadata, which
 * a list without fullSpec returns, names the workload.
 */
export async function fetchImageWorkloads(
  imageId: string,
  cluster: string
): Promise<ImageWorkload[]> {
  const query = new URLSearchParams({ labelSelector: `kubescape.io/image-id=${imageId}` });
  const namespaces = getAllowedNamespaces(cluster);
  const paths =
    namespaces.length > 0
      ? namespaces.map(
          namespace =>
            `${summaries}/namespaces/${namespace}/vulnerabilitymanifestsummaries?${query}`
        )
      : [`${summaries}/vulnerabilitymanifestsummaries?${query}`];
  const lists = await Promise.all(paths.map(path => request(path, { cluster })));

  return lists
    .flatMap(list => list.items ?? [])
    .map((summary: any): ImageWorkload => {
      const identity = workloadIdentity(summary.metadata);
      return {
        identityConflict: identity.conflict,
        kind: identity.kind ?? '',
        name: identity.name ?? summary.metadata.name,
        namespace: identity.namespace ?? summary.metadata.namespace,
        container: identity.container ?? '',
        summaryName: summary.metadata.name,
        summaryNamespace: summary.metadata.namespace,
        scannedAt: getScanTime(summary),
      };
    })
    .sort((a, b) =>
      `${a.namespace}/${a.kind}/${a.name}`.localeCompare(`${b.namespace}/${b.kind}/${b.name}`)
    );
}

/** When the image was last scanned for one of the workloads. */
export function latestScan(workloads: ImageWorkload[]): string | undefined {
  return workloads
    .map(workload => workload.scannedAt)
    .filter((time): time is string => !!time)
    .sort()
    .pop();
}
