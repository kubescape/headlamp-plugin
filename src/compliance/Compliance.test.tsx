import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { clearClusterSetups } from '../common/kubescapeSetup';
import ComplianceView, { configurationScanContext } from './Compliance';
import WorkloadDetails from './WorkloadScanDetails';

// Values returned by hooks are created once, so that the effects depending on them only run once
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  stream: vi.fn(),
  fetchObject: vi.fn(),
  config: { framework: '', activeFrameworks: [], pageSize: 1, alertmanagerUrl: undefined },
  regoData: {
    controls: [],
    frameworks: [],
    fullRegolibraryFramework: { name: 'Full Regolibrary', controls: [] },
    loading: false,
  },
  clusters: ['cluster-a'],
}));
// The setup check has its own tests
vi.mock('../common/SetupCheck', () => ({ SetupCheck: () => null }));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  request: mocks.request,
  stream: mocks.stream,
}));
vi.mock('../common/url', () => ({ getURLSegments: () => ['deployment-web', 'shop', 'cluster-a'] }));
vi.mock('../exceptions/GuidedComplianceExceptionForm', () => ({
  GuidedComplianceExceptionForm: ({ controlID, workloadName }: any) => (
    <div>
      Exception for {controlID} on {workloadName}
    </div>
  ),
}));
vi.mock('../common/clusterContext', () => ({
  getAllowedNamespaces: () => [],
  isAllowedNamespaceUpdated: () => false,
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Link: () => null,
  SectionBox: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  Table: ({ data, columns, getRowId }: any) =>
    data.map((control: any, index: number) => (
      <div key={getRowId?.(control) ?? index} data-testid={getRowId?.(control)}>
        {columns.at(-1).accessorFn(control)}
      </div>
    )),
  NameValueTable: ({ rows }: any) => rows.map((row: any) => <div key={row.name}>{row.value}</div>),
  Tabs: () => null,
}));
vi.mock('../index', () => ({ RoutingName: {}, useHLSelectedClusters: () => mocks.clusters }));
vi.mock('../common/config-store', () => ({
  kubescapeConfigStore: { useConfig: () => () => mocks.config },
}));
vi.mock('../rego', () => ({ useRegoData: () => mocks.regoData }));
vi.mock('../model', () => ({
  workloadConfigurationScanClass: {},
  fetchObject: mocks.fetchObject,
  customObjectLabel: 'kubescape.io/custom-object',
  workloadConfigurationScanSummaryClass: {
    apiEndpoint: {
      apiInfo: [{ group: 'spdx.softwarecomposition.kubescape.io', version: 'v1beta1' }],
    },
    pluralName: 'workloadconfigurationscansummaries',
  },
}));
vi.mock('./ClusterView', () => ({ default: () => null }));
vi.mock('./FrameworkButtons', () => ({ FrameworkButtons: () => null }));
vi.mock('./NamespaceView', () => ({ default: () => null }));
vi.mock('./ResourceList', () => ({ default: () => null }));
vi.mock('../exceptions/GuidedClusterComplianceExceptionForm', () => ({
  GuidedClusterComplianceExceptionForm: () => null,
}));

function scan(namespace: string, name: string) {
  return {
    metadata: {
      name: `deployment-${name}`,
      namespace,
      labels: {
        'kubescape.io/workload-kind': 'Deployment',
        'kubescape.io/workload-name': name,
        'kubescape.io/workload-namespace': namespace,
      },
    },
    spec: {
      controls: {
        'C-0001': {
          controlID: 'C-0001',
          rules: [],
          severity: { scoreFactor: 7, severity: 'High' },
          status: { status: 'failed' },
        },
      },
      severities: {},
    },
  };
}

afterEach(cleanup);
// each test installs Kubescape with other capabilities
beforeEach(() => {
  clearClusterSetups();
  mocks.request.mockReset().mockResolvedValue({ items: [] });
  mocks.fetchObject.mockReset();
  mocks.stream.mockReset().mockReturnValue({ cancel: vi.fn() });
});

it('shows and applies exceptions to the scans read with "More scans"', async () => {
  let resolveFirstPage: (page: unknown) => void = () => {};
  let exceptionsAvailable = false;
  mocks.request.mockImplementation(async (url: string) => {
    if (url.includes('/workloadconfigurationscansummaries?')) {
      if (url.includes('continue=page-2')) {
        return { items: [scan('billing', 'api')], metadata: {} };
      }
      return new Promise(resolve => (resolveFirstPage = resolve));
    }
    if (url === '/apis/kubescape.io/v1beta1/securityexceptions') {
      if (!exceptionsAvailable) throw { status: 503 };
      const resourceLevelException = {
        kind: 'SecurityException',
        metadata: { name: 'exempt-billing', namespace: 'billing' },
        spec: {},
      };
      return { items: [resourceLevelException] };
    }
    return { items: [] };
  });

  render(<ComplianceView />);

  // Cancel reading while the first page is loading, which leaves the second page unread
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 2000 }));
  await act(async () => {
    resolveFirstPage({ items: [scan('shop', 'web')], metadata: { continue: 'page-2' } });
  });
  expect(await screen.findByText(/1 total checks, .* excluding 0 resources/)).toBeTruthy();

  expect(screen.getByRole('alert').textContent).toMatch(/exclusions.*cluster-a/i);
  exceptionsAvailable = true;
  fireEvent.click(screen.getByRole('button', { name: 'More scans' }));

  expect(await screen.findByText(/2 total checks, .* excluding 1 resources/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'More scans' })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('uses the exceptions that the scanner applied when risk acceptance is enabled', async () => {
  configurationScanContext.queryTasks = [];
  configurationScanContext.workloadScans = [];
  const excepted = scan('billing', 'api');
  excepted.spec.controls['C-0001'].status = { status: 'passed', subStatus: 'w/exceptions' } as any;
  mocks.request.mockReset().mockImplementation(async (url: string) => {
    if (url.includes('/workloadconfigurationscansummaries?')) {
      return { items: [scan('shop', 'web'), excepted], metadata: {} };
    }
    if (url === '/apis/spdx.softwarecomposition.kubescape.io/v1beta1') {
      return { resources: [{ name: 'workloadconfigurationscansummaries' }] };
    }
    if (url.startsWith('api/v1/pods?')) {
      return { items: [{ metadata: { namespace: 'kubescape' } }] };
    }
    if (url === '/api/v1/namespaces/kubescape/configmaps/ks-capabilities') {
      return {
        data: { capabilities: JSON.stringify({ capabilities: { riskAcceptance: 'enable' } }) },
      };
    }
    return { items: [] };
  });

  render(<ComplianceView />);

  expect(await screen.findByText(/2 total checks, .* excluding 1 resources/)).toBeTruthy();
  expect(mocks.request.mock.calls.map(([url]) => url)).not.toContain(
    '/apis/kubescape.io/v1beta1/securityexceptions'
  );
});

it('refreshes the open configuration report and its counts after an external scan', async () => {
  const cancel = vi.fn();
  mocks.stream.mockReturnValue({ cancel });
  const report = scan('shop', 'web');
  Object.assign(report.metadata, { uid: 'scan-a', resourceVersion: '1' });
  const updated = scan('shop', 'web');
  updated.spec.controls['C-0001'].status.status = 'passed';
  mocks.fetchObject.mockResolvedValueOnce(report).mockResolvedValueOnce({
    ...updated,
    spec: { ...updated.spec, metadata: { report: { createdAt: '2026-12-24T04:34:08Z' } } },
  });

  const view = render(<WorkloadDetails />);
  expect(await screen.findByText(/Failed 1, Passed 0/)).toBeTruthy();
  expect(screen.getByText('Unknown')).toBeTruthy();
  expect(mocks.stream).toHaveBeenCalledTimes(1);
  const [url, notify, options] = mocks.stream.mock.calls[0];
  expect(url).toContain('/namespaces/shop/workloadconfigurationscans?');
  expect(new URLSearchParams(url.split('?')[1]).get('fieldSelector')).toBe(
    'metadata.name=deployment-web'
  );
  expect(options.cluster).toBe('cluster-a');

  await act(async () => {
    notify({ type: 'ADDED', object: { metadata: report.metadata } });
    notify({ type: 'MODIFIED', object: { metadata: scan('shop', 'other').metadata } });
  });
  expect(mocks.fetchObject).toHaveBeenCalledTimes(1);

  await act(async () => notify({ type: 'MODIFIED', object: { metadata: updated.metadata } }));
  expect(screen.getByText(/Failed 0, Passed 1/)).toBeTruthy();
  expect(screen.getByText('2026-12-24T04:34:08Z')).toBeTruthy();
  view.unmount();
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('watches a missing configuration scan through creation, deletion and recreation', async () => {
  const report = scan('shop', 'web');
  const missing = { status: 404 };
  mocks.fetchObject
    .mockRejectedValueOnce(missing)
    .mockResolvedValueOnce(report)
    .mockRejectedValueOnce(missing)
    .mockResolvedValueOnce(report);
  render(<WorkloadDetails />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/not found/i);
  const [, notify] = mocks.stream.mock.calls[0];
  const event = (type: string) =>
    act(async () => notify({ type, object: { metadata: report.metadata } }));
  await event('ADDED');
  expect(screen.getByText(/Failed 1/)).toBeTruthy();
  await event('DELETED');
  expect(screen.queryByText(/Failed 1/)).toBeNull();
  expect(screen.getByRole('alert').textContent).toMatch(/not found/i);
  await event('ADDED');
  expect(screen.getByText(/Failed 1/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('binds control actions to the control and resets the draft when the workload changes', async () => {
  const report = scan('shop', 'web');
  const changed = scan('shop', 'web');
  changed.spec.controls['C-0001'].controlID = 'C-0002';
  changed.metadata.labels['kubescape.io/workload-name'] = 'replacement';
  mocks.fetchObject.mockResolvedValueOnce(report).mockResolvedValueOnce(changed);
  render(<WorkloadDetails />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create Security Exception' }));
  expect(screen.getByText('Exception for C-0001 on web')).toBeTruthy();
  const [, notify] = mocks.stream.mock.calls[0];
  await act(async () => notify({ type: 'MODIFIED', object: { metadata: changed.metadata } }));
  expect(screen.queryByText(/Exception for/)).toBeNull();
  expect(screen.getByTestId('C-0002')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Create Security Exception' }));
  expect(screen.getByText('Exception for C-0002 on replacement')).toBeTruthy();
});

it('rechecks exceptions when a failed control is reported by an external rescan', async () => {
  const cached = scan('shop', 'web');
  Object.assign(cached.metadata, { cluster: 'cluster-a' });
  Object.assign(cached.spec.controls['C-0001'], { exceptedByPolicy: true });
  configurationScanContext.workloadScans = [cached as any];
  let status = 200;
  let active = true;
  mocks.request.mockImplementation(async (url: string) => {
    if (url === '/apis/kubescape.io/v1beta1/securityexceptions') {
      if (status !== 200) throw { status };
      if (!active) return { items: [] };
      return {
        items: [
          {
            kind: 'SecurityException',
            metadata: { name: 'exclude-web', namespace: 'shop' },
            spec: { posture: [{ controlID: 'C-0001' }] },
          },
        ],
      };
    }
    return { items: [] };
  });
  mocks.fetchObject.mockImplementation(async () => scan('shop', 'web'));
  render(<WorkloadDetails />);
  expect(await screen.findByText(/Failed 0, Passed 0, Skipped 0, Excluded 1/)).toBeTruthy();
  const [, notify] = mocks.stream.mock.calls[0];
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    status = 503;
    await act(async () => notify({ type: 'MODIFIED', object: { metadata: cached.metadata } }));
    expect(screen.queryByText(/Failed 1/)).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/could not load/i);
    status = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Excluded 1/)).toBeTruthy();
    active = false;
    await act(async () => notify({ type: 'MODIFIED', object: { metadata: cached.metadata } }));
    expect(screen.getByText(/Failed 1, Passed 0, Skipped 0, Excluded 0/)).toBeTruthy();
    // A missing exception CRD is a supported cluster configuration.
    status = 404;
    await act(async () => notify({ type: 'MODIFIED', object: { metadata: cached.metadata } }));
    expect(screen.getByText(/Failed 1, Passed 0, Skipped 0, Excluded 0/)).toBeTruthy();
  } finally {
    log.mockRestore();
  }
});

it.each(['securityexceptions', 'clustersecurityexceptions'])(
  'keeps the scan readable when access to %s is forbidden',
  async resource => {
    const result = scan('shop', 'web');
    let forbidden = true;
    mocks.fetchObject.mockImplementation(async () => scan('shop', 'web'));
    mocks.request.mockImplementation(async (url: string) => {
      if (forbidden && url.endsWith('/' + resource)) throw { status: 403 };
      return { items: [] };
    });
    render(<WorkloadDetails />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/permission/i);
    expect(screen.getByTestId('C-0001')).toBeTruthy();
    const [, notify] = mocks.stream.mock.calls[0];
    await act(async () => notify({ type: 'MODIFIED', object: result }));
    expect(screen.getByRole('alert').textContent).toMatch(/permission/i);
    expect(screen.getByTestId('C-0001')).toBeTruthy();
    forbidden = false;
    await act(async () => notify({ type: 'MODIFIED', object: result }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Failed 1, Passed 0, Skipped 0, Excluded 0/)).toBeTruthy();
  }
);
