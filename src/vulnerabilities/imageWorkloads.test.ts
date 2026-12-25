import { vi } from 'vitest';
import { fetchImageWorkloads } from './imageWorkloads';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({ request: mocks.request }));
vi.mock('../common/clusterContext', () => ({ getAllowedNamespaces: () => [] }));

it('shows the full workload identity for a long-name summary', async () => {
  const name = `kube-controller-manager-${'a'.repeat(45)}.node.example`;
  mocks.request.mockResolvedValue({
    items: [
      {
        metadata: {
          name: 'pod.long-name-app-hash',
          namespace: 'shop',
          annotations: {
            'kubescape.io/wlid': `wlid://cluster-a/namespace-shop/pod-${name}`,
            'kubescape.io/workload-container-name': 'app',
          },
          labels: { 'kubescape.io/workload-kind': 'Pod' },
        },
      },
    ],
  });
  const result = await fetchImageWorkloads('sha256-example', 'cluster-a');
  expect(result[0]).toMatchObject({
    kind: 'Pod',
    name,
    namespace: 'shop',
    container: 'app',
    summaryName: 'pod.long-name-app-hash',
  });
});
