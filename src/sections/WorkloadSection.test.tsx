import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import addKubescapeWorkloadSection from './WorkloadSection';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), list: vi.fn() }));
vi.mock('../model', () => ({
  fetchObject: mocks.fetch,
  vulnerabilityManifestSummaryClass: {},
  workloadConfigurationScanSummaryClass: { useGet: () => [null] },
}));
vi.mock('../query', () => ({ paginatedListQuery: mocks.list }));
vi.mock('../index', () => ({ RoutingName: { KubescapeVulnerabilityDetails: 'vuln' } }));
vi.mock('../compliance/ControlsSummary', () => ({ getControlsSummary: () => '' }));
vi.mock('../vulnerabilities/CVESummary', () => ({ getCVESummary: () => '2 high' }));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Link: ({ children, params }: any) => (
    <a href={`/${params.namespace}/${params.name}`}>{children}</a>
  ),
  SectionBox: ({ children }: any) => <section>{children}</section>,
  NameValueTable: ({ rows }: any) => (
    <div>
      {rows.map((row: any, i: number) => (
        <div key={i}>
          {row.name} {row.value}
        </div>
      ))}
    </div>
  ),
}));

const longName = `workload-${'a'.repeat(62)}.node.example`;
function renderWorkload(name: string, names = ['app']) {
  const resource: any = {
    kind: 'Deployment',
    cluster: 'cluster-a',
    jsonData: {
      metadata: { name, namespace: 'shop' },
      spec: { template: { spec: { containers: names.map(name => ({ name })) } } },
    },
  };
  const sections = addKubescapeWorkloadSection(resource, [{ id: 'METADATA' }]);
  return render(sections[1].section);
}
function stored(name: string, resourceName: string) {
  return {
    metadata: {
      name: resourceName,
      namespace: 'shop',
      annotations: {
        'kubescape.io/wlid': `wlid://cluster-prod/namespace-shop/deployment-${name}`,
        'kubescape.io/workload-container-name': 'app',
      },
      labels: {
        'kubescape.io/workload-kind': 'Deployment',
        'kubescape.io/workload-namespace': 'shop',
        'kubescape.io/workload-container-name': 'app',
      },
    },
  };
}
beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.list.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('finds a long dotted workload summary using its authoritative identity', async () => {
  const key = `deployment.${longName}-app-89b142f66329317a`;
  mocks.fetch.mockResolvedValue(stored(longName, key));
  vi.stubGlobal('crypto', {});
  renderWorkload(longName);
  await waitFor(() => expect(screen.getByText('Vulnerabilities / app')).toBeTruthy(), {
    timeout: 400,
  });
  expect(mocks.fetch).toHaveBeenCalledWith(key, 'shop', 'cluster-a', expect.anything());
  expect(screen.getByText('Vulnerabilities / app').getAttribute('href')).toBe(`/shop/${key}`);
  expect(mocks.list).not.toHaveBeenCalled();
});

it('continues to find a legacy short workload summary', async () => {
  mocks.fetch.mockResolvedValue(stored('web', 'deployment-web-app'));
  renderWorkload('web');
  await waitFor(() => expect(screen.getByText('Vulnerabilities / app')).toBeTruthy());
  expect(mocks.fetch).toHaveBeenCalledWith(
    'deployment-web-app',
    'shop',
    'cluster-a',
    expect.anything()
  );
});

it('does not display a legacy summary belonging to another workload', async () => {
  mocks.fetch.mockResolvedValue(stored('other', 'deployment-web-app'));
  renderWorkload('web');
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
  await act(async () => {});
  expect(screen.queryByText('Vulnerabilities / app')).toBeNull();
});

it('shows failed reads alongside available summaries and omits unscanned containers', async () => {
  mocks.fetch
    .mockResolvedValueOnce(stored('web', 'deployment-web-app'))
    .mockRejectedValueOnce({ status: 404 })
    .mockRejectedValueOnce({ status: 403 })
    .mockRejectedValueOnce(new Error('offline'));
  renderWorkload('web', ['app', 'unscanned', 'forbidden', 'offline']);
  expect(await screen.findByText('Vulnerabilities / app')).toBeTruthy();
  expect(
    screen.getByText(/Could not load vulnerability reports for forbidden, offline/)
  ).toBeTruthy();
  expect(screen.queryByText(/unscanned/)).toBeNull();
});

it('omits an unscanned long workload when listing is unavailable', async () => {
  vi.stubGlobal('crypto', {});
  mocks.list.mockRejectedValue({ status: 403 });
  mocks.fetch.mockRejectedValue({ status: 404 });
  renderWorkload(longName);
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
  await act(async () => {});
  expect(screen.queryByText(/Could not load vulnerability reports/)).toBeNull();
  expect(screen.queryByText('Vulnerabilities / app')).toBeNull();
  expect(mocks.list).not.toHaveBeenCalled();
});

it('reports a denied named read without Web Crypto', async () => {
  vi.stubGlobal('crypto', {});
  mocks.fetch.mockRejectedValue({ status: 403 });
  renderWorkload(longName);
  expect(await screen.findByText(/Could not load vulnerability reports for app/)).toBeTruthy();
  expect(screen.queryByText('Vulnerabilities / app')).toBeNull();
  expect(mocks.list).not.toHaveBeenCalled();
});

it('shows a ready report while another container waits for its alternate key', async () => {
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => {
    finish = resolve;
  });
  mocks.fetch.mockImplementation(async (key: string) => {
    if (key === 'deployment-web-app') return stored('web', key);
    if (key.startsWith('deployment.')) {
      await waiting;
      throw { status: 403 };
    }
    throw { status: 404 };
  });
  renderWorkload('web', ['side-car', 'app']);
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(3));
  expect(screen.getByText('Vulnerabilities / app')).toBeTruthy();
  await act(async () => finish());
  expect(await screen.findByText(/Could not load vulnerability reports for side-car/)).toBeTruthy();
  expect(screen.getByText('Vulnerabilities / app')).toBeTruthy();
});
