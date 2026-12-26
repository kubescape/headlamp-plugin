import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import ImageDetails from './ImageDetails';
import ImageList from './ImageList';
import ResourceList from './ResourceList';
import SBOMDetail from './SBOMDetail';
import {
  getImageScanKey,
  invalidateScanClusters,
  toImageScan,
  toWorkloadScan,
  VulnerabilityContext,
  WorkloadScan,
} from './scanData';
import { manifest, match, sbom, summary, T0, T1, T2 } from './testFixtures';
import WorkloadDetails, { fetchVulnerabilityManifest } from './WorkloadScanDetails';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  stream: vi.fn(),
  imageGet: vi.fn(),
  sbomGet: vi.fn(),
  sbomFilteredGet: vi.fn(),
  severity: null as string | null,
  cluster: 'cluster-a',
  name: 'workload-123',
  saveToFile: vi.fn(),
  lookupImageVersion: vi.fn(),
}));
// the image versions and their end of life are off until they are switched on
vi.mock('../common/config-store', () => ({
  kubescapeConfigStore: { useConfig: () => () => ({ imageVersions: true, endOfLife: true }) },
}));
vi.mock('./imageVersionSources', async importOriginal => ({
  ...(await importOriginal<typeof import('./imageVersionSources')>()),
  lookupImageVersion: mocks.lookupImageVersion,
  versionCheckerResults: async () => new Map(),
}));
vi.mock('../common/filedialog', () => ({ saveToFile: mocks.saveToFile }));
vi.mock('../common/clusterContext', () => ({ getAllowedNamespaces: () => [] }));
vi.mock('../index', () => ({
  RoutingName: {
    ImageVulnerabilityDetails: 'image',
    KubescapeSBOMDetails: 'sbom',
    KubescapeVulnerabilityDetails: 'workload',
  },
  useHLSelectedClusters: () => ['cluster-a', 'cluster-b'],
}));
vi.mock('../model', () => ({
  vulnerabilityManifestClass: { useApiGet: mocks.imageGet },
  vulnerabilityManifestSummaryClass: {},
  sbomSyftClass: { useApiGet: mocks.sbomGet },
  sbomSyftFilteredClass: { useApiGet: mocks.sbomFilteredGet },
}));
vi.mock('../common/url', () => ({
  getURLSegments: () => [mocks.name, 'workloads'],
  useURLSearchParam: (name: string) => [name === 'severity' ? mocks.severity : null, () => {}],
}));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  request: mocks.request,
  stream: mocks.stream,
}));
vi.mock('@kinvolk/headlamp-plugin/lib/Utils', () => ({ getCluster: () => mocks.cluster }));
vi.mock('../exceptions/GuidedVulnerabilityExceptionForm', () => ({
  GuidedVulnerabilityExceptionForm: ({ cveIds, acceptRisk }: any) => (
    <div>
      {acceptRisk ? 'Accept risk of' : 'Exception for'} {cveIds.join(', ')}
    </div>
  ),
}));
vi.mock('../exceptions/GuidedClusterVulnerabilityExceptionForm', () => ({
  GuidedClusterVulnerabilityExceptionForm: () => null,
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  DateLabel: ({ date }: { date: string }) => <time dateTime={date}>{date}</time>,
  SectionBox: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  ShowHideLabel: ({ children }: { children: ReactNode }) => <>{children}</>,
  Tabs: () => null,
  Link: ({ children, activeCluster, routeName, params, search = '', ...rest }: any) => (
    <a
      {...rest}
      href={`/${activeCluster}/${routeName}/${params.namespace}/${params.name}${search}`}
    >
      {children}
    </a>
  ),
  NameValueTable: ({ rows }: any) => (
    <dl>
      {rows.map((row: any) => (
        <div key={row.name}>
          <dt>{row.name}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  ),
  // like Headlamp's table: the toolbar with the filters and export of a view, and only a
  // message without the toolbar when there are no rows
  Table: ({ data = [], columns, renderTopToolbarCustomActions, emptyMessage }: any) =>
    data.length === 0 ? (
      <div>{emptyMessage ?? 'No data to be shown.'}</div>
    ) : (
      <>
        {renderTopToolbarCustomActions?.({ table: {} })}
        <table>
          <tbody>
            {data.map((item: any, i: number) => (
              <tr key={i}>
                {columns
                  .filter((col: any) => col.header !== undefined)
                  .map((col: any, j: number) => {
                    const value = col.accessorFn
                      ? col.accessorFn(item)
                      : col.accessorKey?.split('.').reduce((v: any, k: string) => v?.[k], item);
                    return (
                      <td key={j}>
                        {col.Cell
                          ? col.Cell({
                              cell: { getValue: () => value, row: { original: item } },
                              row: { original: item },
                            })
                          : value}
                      </td>
                    );
                  })}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    ),
}));

beforeEach(() => {
  mocks.saveToFile.mockReset();
  mocks.request.mockReset();
  mocks.stream.mockReset().mockImplementation(() => ({ cancel: vi.fn() }));
  mocks.imageGet.mockReset();
  mocks.sbomGet.mockReset();
  mocks.sbomFilteredGet.mockReset();
  mocks.lookupImageVersion.mockReset();
  mocks.lookupImageVersion.mockResolvedValue({});
  mocks.cluster = 'cluster-a';
  mocks.name = 'workload-123';
  mocks.severity = null;
});
afterEach(cleanup);

function valueFor(label: string) {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling!;
}

it('refreshes image evaluation time through the existing hook and preserves record creation', async () => {
  let receive: Dispatch<SetStateAction<any>>;
  mocks.imageGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  render(<ImageDetails />);
  const first = manifest();
  await act(async () => receive({ metadata: first.metadata, jsonData: first }));
  expect(valueFor('Last evaluated').textContent).toBe(T1);
  expect(valueFor('Scan record created').textContent).toBe(T0);
  const second = manifest(T2);
  await act(async () => receive({ metadata: second.metadata, jsonData: second }));
  expect(valueFor('Last evaluated').querySelector('time')?.dateTime).toBe(T2);
  expect(valueFor('Scan record created').textContent).toBe(T0);
  for (const call of mocks.imageGet.mock.calls) {
    expect(call[4]).toMatchObject({
      cluster: 'cluster-a',
      queryParams: { resourceVersion: 'fullSpec' },
    });
  }
  expect(screen.getByText('CVE-1')).toBeTruthy();
});

it('keeps legacy image findings readable beside Unknown evaluation time', async () => {
  let receive: (item: any) => void;
  mocks.imageGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  render(<ImageDetails />);
  const legacy = manifest();
  delete legacy.spec.metadata;
  await act(async () => receive({ metadata: legacy.metadata, jsonData: legacy }));
  expect(valueFor('Last evaluated').textContent).toBe('Unknown');
  expect(screen.getByText('CVE-1')).toBeTruthy();
});

it.each(['all', 'relevant', 'both', 'neither'] as const)(
  'fetches independently with %s reference missing',
  async missing => {
    const s = summary();
    if (missing === 'all' || missing === 'both') s.spec.vulnerabilitiesRef.all = undefined;
    if (missing === 'relevant' || missing === 'both')
      s.spec.vulnerabilitiesRef.relevant = undefined;
    mocks.request.mockImplementation(async (url: string) =>
      url.includes('summaries/') ? s : manifest()
    );
    const { all, relevant } = await fetchVulnerabilityManifest(
      'workload-123',
      'workloads',
      'cluster-b'
    );
    expect(Boolean(all)).toBe(missing !== 'all' && missing !== 'both');
    expect(Boolean(relevant)).toBe(missing !== 'relevant' && missing !== 'both');
    expect(mocks.request).toHaveBeenCalledTimes(
      1 + Number(Boolean(all)) + Number(Boolean(relevant))
    );
    for (const [url, options] of mocks.request.mock.calls) {
      expect(options).toEqual({ cluster: 'cluster-b' });
      if (url.includes('/vulnerabilitymanifests/'))
        expect(url).not.toContain('/namespaces/workloads/');
    }
  }
);

it('reads a report from the operator namespace when it is not where the summary refers to', async () => {
  window.sessionStorage.clear();
  const s = summary();
  s.spec.vulnerabilitiesRef.all = {
    kind: 'vulnerabilitymanifests',
    name: 'image-123',
    namespace: 'workloads',
  };
  s.spec.vulnerabilitiesRef.relevant = undefined;
  mocks.request.mockImplementation(async (url: string) => {
    if (url.includes('summaries/')) return s;
    if (url.startsWith('api/v1/pods?'))
      return { items: [{ metadata: { namespace: 'kubescape' } }] };
    if (url.includes('/namespaces/kubescape/vulnerabilitymanifests/image-123')) return manifest(T2);
    throw Object.assign(new Error('not found'), { status: 404 });
  });

  const { all } = await fetchVulnerabilityManifest('workload-123', 'workloads', 'cluster-a');

  expect(all?.metadata.name).toBe('image-123');
  expect(mocks.request.mock.calls.map(([url]) => url.split('?')[0])).toContain(
    '/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/workloads/vulnerabilitymanifests/image-123'
  );
});

it.each(['all', 'relevant'] as const)(
  'renders the available date when the %s reference is absent',
  async missing => {
    const s = summary();
    s.spec.vulnerabilitiesRef[missing] = undefined;
    mocks.request.mockImplementation(async (url: string) =>
      url.includes('summaries/') ? s : manifest(T2)
    );
    render(<WorkloadDetails />);
    await waitFor(() =>
      expect(
        valueFor(missing === 'all' ? 'Relevant findings last evaluated' : 'Image last evaluated')
          .textContent
      ).toBe(T2)
    );
    expect(
      valueFor(missing === 'all' ? 'Image last evaluated' : 'Relevant findings last evaluated')
        .textContent
    ).toBe('Unknown');
  }
);

it('isolates failed reports and uses kubescape only for legacy references without namespaces', async () => {
  const s = summary();
  Reflect.deleteProperty(s.spec.vulnerabilitiesRef.all!, 'namespace');
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.request.mockImplementation(async (url: string) => {
    if (url.includes('summaries/')) return s;
    if (url.endsWith('/image-123')) throw new Error('not found');
    return manifest(T2);
  });
  const { all, relevant } = await fetchVulnerabilityManifest(
    'workload-123',
    'workloads',
    'cluster-a'
  );
  expect(all).toBeNull();
  expect(relevant?.spec.metadata?.report?.createdAt).toBe(T2);
  expect(mocks.request.mock.calls[1][0]).toContain('/namespaces/kubescape/');
  expect(mocks.request.mock.calls[2][0]).toContain('/namespaces/relevant-reports/');
  error.mockRestore();
});

it('shows independent workload dates and preserves relevancy filtering and exception controls', async () => {
  const all = manifest();
  all.spec.payload.matches!.push(match('CVE-2'));
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : url.endsWith('/image-123') ? all : manifest(T2)
  );
  render(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe(T1));
  expect(valueFor('Relevant findings last evaluated').textContent).toBe(T2);
  expect(valueFor('Scan record created').textContent).toBe(T0);
  expect(screen.queryByText('CVE-2')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText('CVE-2')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Create Vulnerability Exception' })[0]);
  expect(screen.getByText('Exception for CVE-1')).toBeTruthy();
});

it('exports the findings that are shown as CSV', async () => {
  const all = manifest();
  all.spec.payload.matches!.push(match('CVE-2'));
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : url.endsWith('/image-123') ? all : manifest(T2)
  );
  render(<WorkloadDetails />);
  await waitFor(() => expect(screen.getByText('CVE-1')).toBeTruthy());

  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

  // the relevant findings, as the Relevant CVE switch is on
  const [content, fileName] = mocks.saveToFile.mock.calls[0];
  expect(fileName).toBe('kubescape-workloads-workload-cves.csv');
  expect(content.split('\r\n')).toEqual([
    'Severity,CVE,CVSS,Artifact,Version,Relevant,Fix,Fix in version,Exception,Description',
    'High,CVE-1,8,package,1.0,Yes,fixed,2.0,,test finding',
    '',
  ]);
});

// A SecurityException that accepts the risk of CVEs of the workload of the summary fixture
function acceptance(entries: { id: string; expiredOnFix?: boolean }[]) {
  return {
    kind: 'SecurityException',
    metadata: { name: 'accept-it', namespace: 'workloads' },
    spec: {
      author: 'alice',
      match: { resources: [{ kind: 'Deployment', name: 'workload' }] },
      vulnerabilities: entries.map(({ id, expiredOnFix }) => ({
        vulnerability: { id },
        status: 'affected',
        response: ['can_not_fix'],
        actionStatement: 'No fix upstream',
        expiredOnFix,
      })),
    },
  };
}

it('marks the findings that exceptions cover and lists those that kubevuln hid', async () => {
  const all = manifest();
  all.spec.payload.matches!.push(match('CVE-2'));
  all.spec.payload.ignoredMatches = [
    {
      ...match('CVE-3'),
      appliedIgnoreRules: [
        {
          vulnerability: 'CVE-3',
          'fix-state': 'not_affected',
          sourceKind: 'ClusterSecurityException',
          sourceName: 'clustersecurityexception//old',
        },
      ],
    },
  ];
  mocks.request.mockImplementation(async (url: string) => {
    if (url.endsWith('/clustersecurityexceptions') || url === '/api/v1/namespaces') {
      return { items: [] };
    }
    if (url.endsWith('/securityexceptions')) {
      // CVE-1 has a fix, which ends its exception
      return { items: [acceptance([{ id: 'CVE-1', expiredOnFix: true }, { id: 'CVE-2' }])] };
    }
    return url.includes('summaries/') ? summary() : url.endsWith('/image-123') ? all : manifest(T2);
  });
  render(<WorkloadDetails />);
  await waitFor(() => expect(screen.getByText('CVE-1')).toBeTruthy());
  // all findings, also those that are not relevant
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(screen.getByText('Accepted')).toBeTruthy());
  expect(screen.getByText('Not affected')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(mocks.saveToFile.mock.calls[0][0].split('\r\n').slice(1, 4)).toEqual([
    'High,CVE-1,8,package,1.0,Yes,fixed,2.0,,test finding',
    'High,CVE-2,8,package,1.0,No,fixed,2.0,Accepted: accept-it,test finding',
    'High,CVE-3,8,package,1.0,No,fixed,2.0,Not affected: old,test finding',
  ]);
});

it('counts the accepted CVEs of a resource and accepts the risk of the others', async () => {
  mocks.request.mockImplementation(async (url: string, options: { cluster?: string }) =>
    url.endsWith('/securityexceptions') && options.cluster === 'cluster-a'
      ? { items: [acceptance([{ id: 'CVE-2' }])] }
      : { items: [] }
  );
  const image = toImageScan(manifest());
  image.matches = [match('CVE-1'), match('CVE-2')];
  render(
    <ResourceList
      workloadScans={[toWorkloadScan(summary(), new Map([[getImageScanKey(image), image]]))]}
    />
  );
  expect(await screen.findByText('1 accepted')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Accept the risk of the open CVE' }));
  expect(screen.getByText('Accept risk of CVE-1')).toBeTruthy();
});

it('accepts the risk of the open CVEs of a workload from its page', async () => {
  const all = manifest();
  all.spec.payload.matches!.push(match('CVE-2'), match('CVE-3'));
  mocks.request.mockImplementation(async (url: string) => {
    if (url.endsWith('/clustersecurityexceptions') || url === '/api/v1/namespaces') {
      return { items: [] };
    }
    if (url.endsWith('/securityexceptions')) return { items: [acceptance([{ id: 'CVE-2' }])] };
    return url.includes('summaries/') ? summary() : url.endsWith('/image-123') ? all : manifest(T2);
  });
  render(<WorkloadDetails />);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Accept the risk of the 2 open CVEs' })
  );
  expect(screen.getByText('Accept risk of CVE-1, CVE-3')).toBeTruthy();
});

it('accepts the risk of the open CVEs of an image in the whole cluster from its page', async () => {
  let receive: (item: any) => void = () => {};
  mocks.imageGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  const imageException = (name: string, match: object) => ({
    kind: 'ClusterSecurityException',
    metadata: { name },
    spec: {
      match,
      vulnerabilities: [
        {
          vulnerability: { id: 'CVE-2' },
          status: 'affected',
          response: ['will_not_fix'],
          actionStatement: 'Replaced next quarter',
        },
      ],
    },
  });
  mocks.request.mockImplementation(async (url: string) =>
    url.endsWith('/clustersecurityexceptions')
      ? {
          items: [
            imageException('example-everywhere', { images: ['example:*'] }),
            // limited to a workload, so not for the image wherever it runs
            imageException('example-in-one-workload', {
              images: ['example:latest'],
              resources: [{ kind: 'Deployment', name: 'workload' }],
            }),
          ],
        }
      : { items: [] }
  );
  render(<ImageDetails />);
  const report = manifest();
  report.spec.payload.matches = [match('CVE-1'), match('CVE-2')];
  await act(async () => receive({ metadata: report.metadata, jsonData: report }));

  expect(await screen.findByText('Accepted')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Accept the risk of the open CVE' }));
  expect(screen.getByText('Accept risk of CVE-1')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(mocks.saveToFile.mock.calls[0][0].split('\r\n').slice(0, 3)).toEqual([
    'Image,Severity,CVE,CVSS,Artifact,Version,Fix,Fix in version,Exception,Description',
    'example:latest,High,CVE-1,8,package,1.0,fixed,2.0,,test finding',
    'example:latest,High,CVE-2,8,package,1.0,fixed,2.0,Accepted: example-everywhere,test finding',
  ]);
});

it('shows no relevant findings when the relevant manifest has no matches', async () => {
  const relevant = manifest(T2);
  relevant.spec.payload.matches = null;
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : url.endsWith('/image-123') ? manifest() : relevant
  );
  render(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Relevant findings last evaluated').textContent).toBe(T2));
  expect(screen.queryByText('CVE-1')).toBeNull();
  expect(screen.getByText(/None of the 1 findings is relevant/)).toBeTruthy();
  // the switch stays, although the table without rows shows no toolbar
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText('CVE-1')).toBeTruthy();
});

it.each([
  { search: '?filtered', filtered: true },
  { search: '', filtered: false },
])(
  'reads the SBOM choice from the router location, which may differ from window.location ($search)',
  ({ search, filtered }) => {
    render(
      <MemoryRouter initialEntries={[`/sbom/relevant-reports/relevant-123${search}`]}>
        <SBOMDetail />
      </MemoryRouter>
    );
    expect(window.location.search).toBe('');
    expect(mocks.sbomFilteredGet).toHaveBeenCalledTimes(filtered ? 1 : 0);
    expect(mocks.sbomGet).toHaveBeenCalledTimes(filtered ? 0 : 1);
  }
);

it('shows an SBOM without artifacts', async () => {
  let receive: (item: any) => void = () => {};
  mocks.sbomFilteredGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  render(
    <MemoryRouter initialEntries={['/sbom/relevant-reports/relevant-123?filtered']}>
      <SBOMDetail />
    </MemoryRouter>
  );
  const noPackagesInUse = {
    metadata: { annotations: { 'kubescape.io/image-tag': 'example:latest' } },
    spec: {
      metadata: { report: { createdAt: T1 } },
      syft: { distro: { name: 'debian' }, artifacts: null },
    },
  };
  await act(async () => receive({ jsonData: noPackagesInUse }));
  expect(screen.getByText('Showing in use artifacts only')).toBeTruthy();
  expect(valueFor('Components').textContent).toBe('0');
});

it('downloads the SBOM as Syft JSON, CycloneDX and a CSV of its packages', async () => {
  let receive: (item: any) => void = () => {};
  mocks.sbomGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  render(
    <MemoryRouter initialEntries={['/sbom/kubescape/docker.io-velero-velero-v1.18.1-b55b90']}>
      <SBOMDetail />
    </MemoryRouter>
  );
  await act(async () => receive({ jsonData: sbom() }));

  fireEvent.click(screen.getByRole('button', { name: 'Download Syft JSON' }));
  fireEvent.click(screen.getByRole('button', { name: 'Download CycloneDX' }));
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

  const [syft, cycloneDx, csv] = mocks.saveToFile.mock.calls;
  expect(syft[1]).toBe('docker.io-velero-velero-v1.18.1-b55b90.syft.json');
  expect(JSON.parse(syft[0]).artifacts).toHaveLength(2);
  expect(cycloneDx[1]).toBe('docker.io-velero-velero-v1.18.1-b55b90.cdx.json');
  expect(JSON.parse(cycloneDx[0]).bomFormat).toBe('CycloneDX');
  expect(csv[1]).toBe('docker.io-velero-velero-v1.18.1-b55b90-packages.csv');
  expect(csv[0]).toContain(
    'pkg:golang/golang.org/x/net@v0.38.0,golang.org/x/net,v0.38.0,go-module,'
  );
});

it('updates a mounted workload view on a new fetch and drops previous-cluster results', async () => {
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : manifest(mocks.cluster === 'cluster-a' ? T1 : T2)
  );
  const view = render(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe(T1));
  mocks.cluster = 'cluster-b';
  view.rerender(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe(T2));
  expect(valueFor('Scan record created').textContent).toBe(T0);
  const scanCalls = mocks.request.mock.calls.filter(call =>
    call[0].includes('softwarecomposition')
  );
  expect(scanCalls.slice(3).every(call => call[1].cluster === 'cluster-b')).toBe(true);
});

it('keeps colliding image records separate and associates only their own workloads and links', () => {
  const a = toImageScan(manifest());
  a.imageName = 'image-a';
  const b = { ...a, cluster: 'cluster-b', imageName: 'image-b', reportCreatedAt: T2 };
  const c = { ...a, namespace: 'other-reports', imageName: 'image-c' };
  const workloads = [a, b, c].map(
    (imageScan, i) => ({ imageScan, name: `workload-${i}`, container: 'app' } as WorkloadScan)
  );
  render(<ImageList workloadScans={workloads} />);
  expect(screen.getByText('3 image scans')).toBeTruthy();
  for (const [i, image] of [a, b, c].entries()) {
    const row = screen.getByText(image.imageName).closest('tr')!;
    expect(row.textContent).toContain(`workload-${i}/app`);
    expect(row.textContent).not.toContain(`workload-${(i + 1) % 3}/app`);
    expect(within(row).getByText(image.imageName).getAttribute('href')).toBe(
      `/${image.cluster}/image/${image.namespace}/${image.manifestName}`
    );
  }
});

it('resolves full manifests by cluster and reference namespace', () => {
  const images = new Map();
  const workloads = [];
  for (const cluster of ['cluster-a', 'cluster-b']) {
    const report = manifest(cluster === 'cluster-a' ? T1 : T2);
    report.metadata.cluster = cluster;
    const other = manifest();
    other.metadata = { ...report.metadata, namespace: 'elsewhere' };
    for (const item of [report, other]) {
      const scan = toImageScan(item);
      images.set(getImageScanKey(scan), scan);
    }
    const s = summary();
    s.metadata.cluster = cluster;
    s.spec.vulnerabilitiesRef.relevant = {
      kind: 'VulnerabilityManifest',
      namespace: 'elsewhere',
      name: report.metadata.name,
    };
    workloads.push(toWorkloadScan(s, images));
  }
  expect(images.size).toBe(4);
  expect(workloads.map(w => w.imageScan?.reportCreatedAt)).toEqual([T1, T2]);
  expect(workloads.every(w => w.relevant?.namespace === 'elsewhere')).toBe(true);
});

it.each(['removed', 'namespaces changed'])('invalidates only affected clusters when %s', reason => {
  const context: VulnerabilityContext = {
    imageScans: new Map(),
    workloadScans: [],
    queryTasks: [],
  };
  for (const cluster of ['cluster-a', 'cluster-b', 'cluster-c']) {
    const report = manifest();
    report.metadata.cluster = cluster;
    const image = toImageScan(report);
    context.imageScans.set(getImageScanKey(image), image);
    context.workloadScans.push({ cluster } as WorkloadScan);
    // Each cluster has a manifest query and a summary query.
    for (let i = 0; i < 2; i++)
      context.queryTasks.push({ cluster } as VulnerabilityContext['queryTasks'][number]);
  }
  const keep = context.queryTasks.filter(task => task.cluster === 'cluster-b');
  invalidateScanClusters(
    context,
    reason === 'removed' ? ['cluster-b'] : ['cluster-a', 'cluster-b', 'cluster-c'],
    task => reason === 'namespaces changed' && task.cluster !== 'cluster-b'
  );
  expect([...context.imageScans.values()].map(image => image.cluster)).toEqual(['cluster-b']);
  expect(context.workloadScans.map(w => w.cluster)).toEqual(['cluster-b']);
  expect(context.queryTasks).toEqual(keep);
});

it('retains legacy workload findings and shows Unknown for both evaluation times', async () => {
  const legacy = manifest();
  delete legacy.spec.metadata;
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : legacy
  );
  render(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe('Unknown'));
  expect(valueFor('Relevant findings last evaluated').textContent).toBe('Unknown');
  expect(valueFor('Scan record created').textContent).toBe(T0);
  expect(screen.getByText('CVE-1')).toBeTruthy();
});

it('shows when kubevuln scanned, where its reports have no evaluation time', async () => {
  const s = summary();
  s.metadata.annotations = { ...s.metadata.annotations, 'kubescape.io/timestamp': '1793384272' };
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? s : manifest(null)
  );
  render(<WorkloadDetails />);

  await waitFor(() =>
    expect(valueFor('Last scanned').textContent).toBe('2026-10-30T18:17:52.000Z')
  );
  expect(screen.queryByText('Image last evaluated')).toBeNull();
  expect(screen.queryByText('Relevant findings last evaluated')).toBeNull();
});

it('skips empty references and missing reference containers without fetching reports', async () => {
  const s = summary();
  s.spec.vulnerabilitiesRef.all!.name = '';
  s.spec.vulnerabilitiesRef.relevant!.name = '';
  mocks.request.mockResolvedValue(s);
  expect(await fetchVulnerabilityManifest('workload-123', 'workloads')).toMatchObject({
    all: null,
    relevant: null,
  });
  expect(mocks.request).toHaveBeenCalledTimes(1);
  Reflect.deleteProperty(s.spec, 'vulnerabilitiesRef');
  mocks.request.mockClear();
  expect(await fetchVulnerabilityManifest('workload-123', 'workloads')).toMatchObject({
    all: null,
    relevant: null,
  });
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('keeps workload navigation on the source cluster and uses the relevant SBOM namespace', () => {
  const s = summary();
  s.metadata.cluster = 'cluster-b';
  const image = toImageScan(manifest());
  image.cluster = 'cluster-b';
  const relevant = { ...image, manifestName: 'relevant-123', namespace: 'relevant-reports' };
  const images = new Map([image, relevant].map(scan => [getImageScanKey(scan), scan]));
  render(<ResourceList workloadScans={[toWorkloadScan(s, images)]} />);
  expect(screen.getByText('workload').getAttribute('href')).toBe(
    '/cluster-b/workload/workloads/workload-123'
  );
  expect(screen.getByText('SBOM').getAttribute('href')).toBe(
    '/cluster-b/sbom/relevant-reports/relevant-123?filtered'
  );
  expect(screen.getByLabelText('1 High findings').getAttribute('href')).toBe(
    '/cluster-b/workload/workloads/workload-123?severity=High'
  );
});

it('exports a scan time without inventing an evaluation time for a legacy image', () => {
  const image = toImageScan(manifest(null));
  const workload = toWorkloadScan(summary(), new Map([[getImageScanKey(image), image]]));
  render(<ImageList workloadScans={[{ ...workload, scannedAt: T2 }]} />);

  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  const [header, values] = mocks.saveToFile.mock.calls[0][0]
    .split('\r\n')
    .map((line: string) => line.split(','));
  expect(values[header.indexOf('Last evaluated')]).toBe('');
  expect(values[header.indexOf('Last scanned')]).toBe(T2);
});

it('links image severity counts to the findings of that severity', () => {
  const image = toImageScan(manifest());
  image.matches = [match('CVE-1'), match('CVE-2')];
  image.matches[1].vulnerability.severity = 'Critical';
  const s = summary();
  render(
    <ImageList workloadScans={[toWorkloadScan(s, new Map([[getImageScanKey(image), image]]))]} />
  );
  expect(screen.getByLabelText('1 High findings').getAttribute('href')).toBe(
    '/cluster-a/image/reports/image-123?severity=High'
  );
  expect(screen.getByLabelText('0 Low findings').getAttribute('href')).toBe(
    '/cluster-a/image/reports/image-123?severity=Low'
  );
});

it('shows only findings of the linked severity, including irrelevant ones', async () => {
  const all = manifest();
  all.spec.payload.matches = [match('CVE-1'), match('CVE-2')];
  all.spec.payload.matches[1].vulnerability.severity = 'Low';
  mocks.severity = 'Low';
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : url.endsWith('/image-123') ? all : manifest(T2)
  );
  render(<WorkloadDetails />);
  // CVE-2 is not in the relevant manifest, so the Relevant CVE switch must start off
  await waitFor(() => expect(screen.getByText('CVE-2')).toBeTruthy());
  expect(screen.queryByText('CVE-1')).toBeNull();
  expect(screen.getByText('Only Low findings')).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});

it('filters image findings by the linked severity', async () => {
  let receive: (item: any) => void = () => {};
  mocks.imageGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  mocks.severity = 'Critical';
  render(<ImageDetails />);
  const report = manifest();
  report.spec.payload.matches = [match('CVE-1'), match('CVE-2')];
  report.spec.payload.matches[1].vulnerability.severity = 'Critical';
  await act(async () => receive({ metadata: report.metadata, jsonData: report }));
  expect(screen.getByText('CVE-2')).toBeTruthy();
  expect(screen.queryByText('CVE-1')).toBeNull();
});

it('lists the workloads that run the image, with when it was last scanned', async () => {
  let receive: (item: any) => void = () => {};
  mocks.imageGet.mockImplementation((callback: typeof receive) => {
    receive = callback;
  });
  mocks.request.mockImplementation(async (url: string) => ({
    items: url.includes('vulnerabilitymanifestsummaries?labelSelector=')
      ? [
          {
            metadata: {
              name: 'deployment-ci-ci',
              namespace: 'ci',
              labels: {
                'kubescape.io/workload-kind': 'deployment',
                'kubescape.io/workload-name': 'ci',
                'kubescape.io/workload-namespace': 'ci',
                'kubescape.io/workload-container-name': 'server',
              },
              annotations: { 'kubescape.io/timestamp': '1793384272' },
            },
          },
        ]
      : [],
  }));
  render(<ImageDetails />);
  const report = manifest(null);
  report.metadata.labels = { 'kubescape.io/image-id': 'docker-io-ci-sha256-e62c' };
  await act(async () => receive({ metadata: report.metadata, jsonData: report }));

  const workload = await screen.findByText('ci', { selector: 'a' });
  expect(workload.getAttribute('href')).toBe('/cluster-a/deployment/ci/ci');
  expect(screen.getByText('Findings', { selector: 'a' }).getAttribute('href')).toBe(
    '/cluster-a/workload/ci/deployment-ci-ci'
  );
  expect(screen.getByText('server')).toBeTruthy();
  expect(mocks.request.mock.calls.map(([url]) => decodeURIComponent(url))).toContainEqual(
    expect.stringContaining('labelSelector=kubescape.io/image-id=docker-io-ci-sha256-e62c')
  );
  expect(valueFor('Last scanned').textContent).toBe('2026-10-30T18:17:52.000Z');
});

it('links the image of a workload to its page and to the tags in its registry', async () => {
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : manifest()
  );
  render(<WorkloadDetails />);
  const image = await screen.findByText('example:latest', { selector: 'a' });
  expect(image.getAttribute('href')).toBe('/cluster-a/image/reports/image-123');
  expect(screen.getByRole('link', { name: /Docker Hub/ }).getAttribute('href')).toBe(
    'https://hub.docker.com/_/example/tags'
  );
});

it('shows the newest version of the image of a workload and the end of its release line', async () => {
  mocks.lookupImageVersion.mockResolvedValue({
    latest: { latest: '2.0.1', source: { name: 'GitHub', url: 'https://github.com/o/r/releases' } },
    line: {
      product: 'example',
      name: '1',
      latest: '1.9.0',
      eol: true,
      eolFrom: '2025-01-31',
      url: 'https://endoflife.date/example',
    },
  });
  const workload = summary();
  workload.metadata.annotations['kubescape.io/image-tag'] = 'example:1.2.3';
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? workload : manifest()
  );
  render(<WorkloadDetails />);

  await waitFor(() => expect(valueFor('Latest version').textContent).toContain('2.0.1'));
  expect(mocks.lookupImageVersion).toHaveBeenCalledWith('example:1.2.3', {
    latest: true,
    endOfLife: true,
    possiblyPrivate: undefined,
  });
  expect(valueFor('Latest version').textContent).toContain(
    'GitHub has 2.0.1, which is newer than 1.2.3. The newest of 1 is 1.9.0.'
  );
  expect(
    within(valueFor('Latest version') as HTMLElement)
      .getByRole('link')
      .getAttribute('href')
  ).toBe('https://github.com/o/r/releases');
  expect(valueFor('End of life').textContent).toContain('Ended 2025-01-31');
  expect(valueFor('End of life').textContent).toContain(
    'example 1 reached its end of life on 2025-01-31 and gets no more fixes.'
  );
});

it('offers a rescan only for workloads whose scan names the workload', async () => {
  const withWlid = summary();
  withWlid.metadata.annotations['kubescape.io/wlid'] =
    'wlid://cluster-prod/namespace-workloads/deployment-workload';
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? withWlid : manifest()
  );
  const view = render(<WorkloadDetails />);
  expect(await screen.findByRole('button', { name: 'Rescan' })).toBeTruthy();
  view.unmount();

  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? summary() : manifest()
  );
  render(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe(T1));
  expect(screen.queryByRole('button', { name: 'Rescan' })).toBeNull();
});

it('refreshes a same-name image report without a summary update and follows changed references', async () => {
  const first = summary();
  first.spec.vulnerabilitiesRef.relevant = undefined;
  let current = first;
  let image = manifest();
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? current : image
  );

  const view = render(<WorkloadDetails />);
  expect(await screen.findByText('CVE-1')).toBeTruthy();
  expect(valueFor('Image last evaluated').textContent).toBe(T1);
  expect(mocks.stream).toHaveBeenCalledTimes(2);
  const watch = (name: string) => {
    const index = mocks.stream.mock.calls.findIndex(
      ([url]) =>
        new URLSearchParams(url.split('?')[1]).get('fieldSelector') === 'metadata.name=' + name
    );
    const [url, notify, options] = mocks.stream.mock.calls[index];
    return { url, notify, options, cancel: mocks.stream.mock.results[index].value.cancel };
  };
  const imageWatch = watch('image-123');
  expect(imageWatch.url).toContain('/namespaces/reports/vulnerabilitymanifests?');
  expect(imageWatch.options.cluster).toBe('cluster-a');

  image = manifest(T2);
  image.spec.payload.matches = [match('CVE-2')];
  await act(async () =>
    imageWatch.notify({ type: 'MODIFIED', object: { metadata: image.metadata } })
  );
  expect(valueFor('Image last evaluated').textContent).toBe(T2);
  expect(screen.getByText('CVE-2')).toBeTruthy();
  expect(screen.queryByText('CVE-1')).toBeNull();
  expect(valueFor('Scan record created').textContent).toBe(T0);

  current = summary();
  current.spec.vulnerabilitiesRef.all = undefined;
  image = manifest(T1);
  image.metadata.name = 'relevant-123';
  image.metadata.namespace = 'relevant-reports';
  await act(async () =>
    watch('workload-123').notify({ type: 'MODIFIED', object: { metadata: current.metadata } })
  );
  expect(valueFor('Relevant findings last evaluated').textContent).toBe(T1);
  expect(watch('relevant-123').url).toContain('/namespaces/relevant-reports/');
  expect(imageWatch.cancel).toHaveBeenCalledTimes(1);

  view.unmount();
  for (const { value } of mocks.stream.mock.results) expect(value.cancel).toHaveBeenCalledTimes(1);
});

it('watches a pending report and ignores late responses from the previous cluster', async () => {
  const s = summary();
  s.spec.vulnerabilitiesRef.relevant = undefined;
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  let resolveOld: (report: ReturnType<typeof manifest>) => void;
  mocks.request.mockImplementation(async (url: string) => {
    if (url.includes('summaries/')) return s;
    throw new Error('pending report');
  });
  const view = render(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe('Unknown'));
  error.mockRestore();

  mocks.request.mockImplementation(async (url: string, options: { cluster: string }) => {
    if (url.includes('summaries/')) return s;
    if (options.cluster === 'cluster-a') return new Promise(resolve => (resolveOld = resolve));
    return manifest(T2);
  });
  await notifyScan(manifest().metadata, 'ADDED');
  mocks.cluster = 'cluster-b';
  view.rerender(<WorkloadDetails />);
  await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe(T2));
  await act(async () => resolveOld(manifest(T1)));
  expect(valueFor('Image last evaluated').textContent).toBe(T2);
});

function notifyScan(metadata: { name: string; namespace: string }, type = 'MODIFIED') {
  const watch = mocks.stream.mock.calls.find(
    ([url], index) =>
      mocks.stream.mock.results[index].value.cancel.mock.calls.length === 0 &&
      url.includes('/namespaces/' + metadata.namespace + '/') &&
      new URLSearchParams(url.split('?')[1]).get('fieldSelector') ===
        'metadata.name=' + metadata.name
  );
  if (!watch) throw new Error(`No watch for ${metadata.namespace}/${metadata.name}`);
  return act(async () => watch[1]({ type, object: { metadata } }));
}

it.each(['all', 'relevant'] as const)(
  'picks up a pending %s report created in the operator namespace',
  async which => {
    window.sessionStorage.clear();
    const s = summary();
    s.spec.vulnerabilitiesRef[which === 'all' ? 'relevant' : 'all'] = undefined;
    const ref = s.spec.vulnerabilitiesRef[which]!;
    const report = manifest(T2);
    report.metadata.name = ref.name;
    report.metadata.namespace = 'operator';
    let available = false;
    let unavailable = false;
    mocks.request.mockImplementation(async (url: string) => {
      if (url.includes('summaries/')) return s;
      if (url.startsWith('api/v1/pods?'))
        return { items: [{ metadata: { namespace: 'operator' } }] };
      if (!url.includes('vulnerabilitymanifests/')) return { items: [] };
      if (unavailable) throw { status: 503 };
      if (available && url.includes('/namespaces/operator/')) return report;
      throw { status: 404 };
    });
    const label = which === 'all' ? 'Image last evaluated' : 'Relevant findings last evaluated';
    render(<WorkloadDetails />);
    await waitFor(() => expect(valueFor(label).textContent).toBe('Unknown'));
    const original = mocks.stream.mock.calls.findIndex(([url]) =>
      url.includes('/namespaces/' + ref.namespace + '/')
    );
    expect(original).toBeGreaterThanOrEqual(0);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      // A failed refresh cannot rediscover the operator namespace.
      unavailable = true;
      await notifyScan(s.metadata);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(screen.getByRole('alert').textContent).toMatch(/refresh/i);
      unavailable = false;
      available = true;
      await notifyScan(report.metadata, 'ADDED');
      expect(valueFor(label).textContent).toBe(T2);
      expect(mocks.stream.mock.results[original].value.cancel).toHaveBeenCalled();
      unavailable = true;
      await notifyScan(report.metadata);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(screen.getByRole('alert').textContent).toMatch(/refresh/i);
      // Recovery must still be possible from the operator watch alone.
      unavailable = false;
      await notifyScan(report.metadata);
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
      log.mockRestore();
      window.sessionStorage.clear();
    }
  }
);

it('watches a missing image at its reference when the relevant report read fails', async () => {
  window.sessionStorage.clear();
  const s = summary();
  let phase = 'initial';
  mocks.request.mockImplementation(async (url: string) => {
    if (url.includes('summaries/')) return s;
    if (url.startsWith('api/v1/pods?')) return { items: [{ metadata: { namespace: 'operator' } }] };
    if (!url.includes('vulnerabilitymanifests/')) return { items: [] };
    const image = url.endsWith('/image-123');
    if (phase === 'error') throw { status: image ? 404 : 503 };
    const report = manifest(phase === 'initial' ? T1 : T2);
    const ref = s.spec.vulnerabilitiesRef[image ? 'all' : 'relevant']!;
    report.metadata.name = ref.name;
    report.metadata.namespace = image && phase === 'initial' ? 'operator' : ref.namespace;
    if (!url.includes('/namespaces/' + report.metadata.namespace + '/')) throw { status: 404 };
    return report;
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<WorkloadDetails />);
    await waitFor(() => expect(valueFor('Image last evaluated').textContent).toBe(T1));
    phase = 'error';
    await notifyScan(s.metadata);
    expect(screen.getByRole('alert').textContent).toMatch(/refresh/i);
    phase = 'recovered';
    await notifyScan({ name: 'image-123', namespace: 'reports' }, 'ADDED');
    expect(valueFor('Image last evaluated').textContent).toBe(T2);
    expect(screen.queryByRole('alert')).toBeNull();
  } finally {
    log.mockRestore();
    window.sessionStorage.clear();
  }
});

it.each(['summary', 'image', 'relevant'])(
  'keeps the previous results read-only and retries a failed %s refresh',
  async failed => {
    const s = summary();
    const next = summary();
    next.metadata.labels['kubescape.io/workload-name'] = 'changed';
    next.spec.vulnerabilitiesRef.all!.name = 'new-image';
    let status = 'initial';
    mocks.request.mockImplementation(async (url: string) => {
      if (url.includes('summaries/')) {
        if (status === 'error' && failed === 'summary') throw { status: 503 };
        return status === 'initial' ? s : next;
      }
      if (!url.includes('vulnerabilitymanifests/')) return { items: [] };
      if (status === 'error' && url.endsWith(failed === 'image' ? '/new-image' : '/relevant-123')) {
        throw { status: 503 };
      }
      const report = manifest(status === 'initial' ? T1 : T2);
      report.metadata.name = url.split('/').pop()!;
      return report;
    });
    render(<WorkloadDetails />);
    expect(await screen.findByText('CVE-1')).toBeTruthy();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      status = 'error';
      await notifyScan(s.metadata);
      expect(screen.getByRole('alert').textContent).toMatch(/refresh/i);
      expect(valueFor('Workload').textContent).toBe('workload');
      expect(valueFor('Image last evaluated').textContent).toBe(T1);
      expect(valueFor('Relevant findings last evaluated').textContent).toBe(T1);
      expect(screen.getByText('CVE-1')).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: /Accept the risk|Create Vulnerability Exception/ })
      ).toBeNull();
      status = 'recovered';
      if (failed === 'image') {
        await notifyScan({ name: 'new-image', namespace: 'reports' }, 'ADDED');
      } else {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5000);
        });
      }
      expect(screen.queryByRole('alert')).toBeNull();
      expect(valueFor('Workload').textContent).toBe('changed');
      expect(valueFor('Image last evaluated').textContent).toBe(T2);
      expect(screen.getByRole('button', { name: 'Create Vulnerability Exception' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
      error.mockRestore();
    }
  }
);

it('clears deleted summaries and can watch them return', async () => {
  const s = summary();
  let deleted = false;
  mocks.request.mockImplementation(async (url: string) => {
    if (!url.includes('summaries/')) return manifest();
    if (deleted) throw { status: 404 };
    return s;
  });
  render(<WorkloadDetails />);
  expect(await screen.findByText('CVE-1')).toBeTruthy();
  deleted = true;
  await notifyScan(s.metadata, 'DELETED');
  expect(screen.queryByText('CVE-1')).toBeNull();
  expect(screen.getByRole('alert').textContent).toMatch(/not found/i);
  deleted = false;
  await notifyScan(s.metadata, 'ADDED');
  expect(screen.getByText('CVE-1')).toBeTruthy();
});

it('keeps the chosen CVEs in a draft and resets it when the image changes', async () => {
  let s = summary();
  let report = manifest();
  mocks.request.mockImplementation(async (url: string) =>
    url.includes('summaries/') ? s : report
  );
  render(<WorkloadDetails />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accept the risk of the open CVE' }));
  report = manifest(T2);
  report.spec.payload.matches = [match('CVE-2')];
  await notifyScan(s.metadata);
  expect(screen.getByText('CVE-2')).toBeTruthy();
  expect(screen.getByText('Accept risk of CVE-1')).toBeTruthy();
  s = summary();
  s.metadata.annotations['kubescape.io/image-tag'] = 'replacement:latest';
  await notifyScan(s.metadata);
  expect(screen.queryByText(/Accept risk of/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Create Vulnerability Exception' }));
  expect(screen.getByText('Exception for CVE-2')).toBeTruthy();
  s = summary();
  await notifyScan(s.metadata);
  expect(screen.queryByText(/Exception for/)).toBeNull();
});
