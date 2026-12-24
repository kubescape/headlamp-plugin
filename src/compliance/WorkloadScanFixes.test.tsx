import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as yaml from 'js-yaml';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import KubescapeWorkloadConfigurationScanFixes, {
  fixResource,
  parseFixValue,
} from './WorkloadScanFixes';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  saveToFile: vi.fn(),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  request: mocks.request,
  put: mocks.put,
  post: mocks.post,
}));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  K8s: {
    ResourceClasses: {
      Deployment: {
        apiEndpoint: { apiInfo: [{ group: 'apps', version: 'v1' }] },
        pluralName: 'deployments',
      },
      Pod: { apiEndpoint: { apiInfo: [{ group: '', version: 'v1' }] }, pluralName: 'pods' },
    },
  },
}));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  NameValueTable: () => null,
  SectionBox: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: ({ modified }: { modified: string }) => <pre data-testid="fixed">{modified}</pre>,
}));
vi.mock('../common/url', () => ({
  // control, name, namespace, (unused), cluster
  getURLSegments: () => ['C-0016', 'deployment-web', 'shop', `cluster-${testNumber}`],
}));
vi.mock('../common/filedialog', () => ({ saveToFile: mocks.saveToFile }));
vi.mock('../common/ScanNowButton', () => ({ ScanNowButton: () => <button>Scan now</button> }));
vi.mock('../rego', () => ({ useRegoData: () => ({ controls: [] }) }));

// permission answers are remembered per cluster, so each test gets its own
let testNumber = 0;
let scanKind = 'Deployment';
let fixPathValue = 'false';
let otherPaths: object[] = [];
vi.mock('../model', () => ({
  workloadConfigurationScanClass: {},
  fetchObject: async () => ({
    metadata: {
      name: 'deployment-web',
      labels: {
        'kubescape.io/workload-kind': scanKind,
        'kubescape.io/workload-name': 'web',
        'kubescape.io/workload-namespace': 'shop',
      },
    },
    spec: {
      controls: {
        'C-0016': {
          controlID: 'C-0016',
          rules: [
            {
              paths: [
                {
                  fixPath:
                    'spec.template.spec.containers[0].securityContext.allowPrivilegeEscalation',
                  fixPathValue,
                  failedPath: '',
                },
                ...otherPaths,
              ],
            },
          ],
        },
      },
    },
  }),
}));

const deployment = {
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name: 'web', namespace: 'shop', resourceVersion: '42', managedFields: [{}] },
  spec: { template: { spec: { containers: [{ name: 'web', image: 'nginx' }] } } },
  status: { replicas: 1 },
};

beforeEach(() => {
  testNumber += 1;
  scanKind = 'Deployment';
  fixPathValue = 'false';
  otherPaths = [];
  mocks.saveToFile.mockReset();
  mocks.request.mockReset().mockResolvedValue(structuredClone(deployment));
  mocks.put.mockReset().mockResolvedValue({});
  mocks.post.mockReset().mockResolvedValue({ status: { allowed: true } });
});
afterEach(cleanup);

it('applies the fixed resource with its resource version, after confirmation', async () => {
  render(<KubescapeWorkloadConfigurationScanFixes />);

  fireEvent.click(await screen.findByRole('button', { name: 'Apply fix' }));
  expect(screen.getByText(/rolls out the change/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

  await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1));
  const [path, applied, , options] = mocks.put.mock.calls[0];
  expect(path).toBe('/apis/apps/v1/namespaces/shop/deployments/web');
  expect(options).toEqual({ cluster: `cluster-${testNumber}` });
  expect(applied.metadata.resourceVersion).toBe('42');
  expect(applied.metadata.managedFields).toBeUndefined();
  expect(applied.status).toBeUndefined();
  expect(applied.spec.template.spec.containers[0].securityContext).toEqual({
    allowPrivilegeEscalation: false,
  });
  expect(await screen.findByRole('button', { name: 'Fix applied' })).toHaveProperty(
    'disabled',
    true
  );
});

it('explains that the resource changed when the update conflicts', async () => {
  mocks.put.mockRejectedValue({ status: 409, message: 'conflict' });
  render(<KubescapeWorkloadConfigurationScanFixes />);

  fireEvent.click(await screen.findByRole('button', { name: 'Apply fix' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

  expect(await screen.findByText(/changed since this page was opened/)).toBeTruthy();
});

it('downloads the fixed YAML, and does not offer to apply without permission', async () => {
  mocks.post.mockResolvedValue({ status: { allowed: false } });
  render(<KubescapeWorkloadConfigurationScanFixes />);

  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Apply fix' })).toHaveProperty('disabled', true)
  );
  fireEvent.click(screen.getByRole('button', { name: 'Download fixed YAML' }));
  expect(mocks.saveToFile.mock.calls[0][1]).toBe('web-fixed.yaml');
  expect(mocks.saveToFile.mock.calls[0][0]).toContain('allowPrivilegeEscalation: false');
});

it('reads core resources from the core API path', async () => {
  scanKind = 'Pod';
  render(<KubescapeWorkloadConfigurationScanFixes />);
  await screen.findByRole('button', { name: 'Apply fix' });
  expect(mocks.request.mock.calls[0][0]).toBe('/api/v1/namespaces/shop/pods/web');
});

it('gives fix values the type of the field', () => {
  expect(parseFixValue('false')).toBe(false);
  expect(parseFixValue('1000')).toBe(1000);
  expect(parseFixValue('RuntimeDefault')).toBe('RuntimeDefault');
  expect(parseFixValue('')).toBe('');
});

// Apply fix stays enabled until the permission check is answered, so wait for it
async function checkedApplyButton() {
  await waitFor(() => expect(mocks.post).toHaveBeenCalled());
  return screen.getByRole('button', { name: 'Apply fix' });
}

it.each([
  'YOUR_VALUE',
  'REMOVE_GROUP_0',
  '--client-ca-file=<path/to/client-ca.crt>',
  '<your-tls-definition>',
  '<your encrypted storage class>',
  '{"aescbc" | "secretbox" | "kms" : <provider config>}',
  'AWS_LOADBALANCER_SSL_CERT',
])('does not offer to apply the placeholder %s', async value => {
  fixPathValue = value;
  render(<KubescapeWorkloadConfigurationScanFixes />);

  expect(await checkedApplyButton()).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: 'Download fixed YAML' })).toHaveProperty(
    'disabled',
    false
  );
});

it.each([
  ['a related object', 'relatedObjects[0].metadata.labels[app]'],
  ['a path that does not fit the resource', 'spec.template.spec.containers[1].image'],
])('offers to apply when only %s has a placeholder', async (_, fixPath) => {
  otherPaths = [{ fixPath, fixPathValue: 'YOUR_VALUE', failedPath: '' }];
  render(<KubescapeWorkloadConfigurationScanFixes />);

  expect(await checkedApplyButton()).toHaveProperty('disabled', false);
  expect(screen.getByTestId('fixed').textContent).not.toContain('YOUR_VALUE');
});

it.each([
  ['args', "printf '<ready>'", false],
  ['command', 'echo "<ready>"', false],
  ['args', "printf '<ready>' --client-ca-file=<path/to/client-ca.crt>", true],
  ['args', "tool --config '<file>'", true],
  ['command', '--client-ca-file=<path/to/client-ca.crt>', true],
] as const)('checks %s for placeholders in %s', async (field, value, disabled) => {
  const fixPath = `spec.template.spec.containers[0].${field}[0]`;
  otherPaths = [{ fixPath, fixPathValue: value, failedPath: '' }];
  render(<KubescapeWorkloadConfigurationScanFixes />);

  const button = await checkedApplyButton();
  fireEvent.click(screen.getByRole('button', { name: 'Download fixed YAML' }));
  const downloaded = yaml.load(mocks.saveToFile.mock.calls[0][0]) as any;
  expect(downloaded.spec.template.spec.containers[0][field]).toEqual([value]);
  expect(button).toHaveProperty('disabled', disabled);
});

it.each([
  ['>', false],
  ['<owner>', true],
] as const)(
  'checks final annotation values separately when right is %s',
  async (right, disabled) => {
    otherPaths = [
      { fixPath: 'metadata.annotations', fixPathValue: "{left: '<'}", failedPath: '' },
      { fixPath: 'metadata.annotations[right]', fixPathValue: right, failedPath: '' },
    ];
    render(<KubescapeWorkloadConfigurationScanFixes />);

    expect(await checkedApplyButton()).toHaveProperty('disabled', disabled);
    fireEvent.click(screen.getByRole('button', { name: 'Download fixed YAML' }));
    expect(yaml.load(mocks.saveToFile.mock.calls[0][0])).toMatchObject({
      metadata: { annotations: { left: '<', right } },
    });
  }
);

it.each([
  ["['<', '>']", false],
  ["['ok', '<owner>']", true],
  [`['echo "<ready>"']`, false],
] as const)('checks each value in a nested list %s', (values, incomplete) => {
  const path = {
    fixPath: 'spec',
    fixPathValue: `{containers: [{args: ${values}}]}`,
    failedPath: '',
  };
  const control: any = { rules: [{ paths: [path] }] };
  expect(fixResource({}, control, '').incomplete).toBe(incomplete);
});

it.each([
  ['{labels: {YOUR_LABEL: app}}', true],
  ["{labels: {'<owner>': app}}", true],
  ["{labels: {'<': '>'}}", false],
  [`{args: &shared ['echo "<ready>"'], other: *shared}`, true],
  ['&shared {other: *shared}', false],
] as const)('checks mapping keys and YAML aliases in %s', (fixPathValue, incomplete) => {
  const path = { fixPath: 'spec', fixPathValue, failedPath: '' };
  const control: any = { rules: [{ paths: [path] }] };
  expect(fixResource({}, control, '').incomplete).toBe(incomplete);
});

it.each([
  ['{allowPrivilegeEscalation: false}', false],
  ['{allowPrivilegeEscalation: false, runAsUser: YOUR_VALUE}', true],
] as const)('checks the replacement security context %s', async (replacement, disabled) => {
  fixPathValue = 'YOUR_VALUE';
  otherPaths = [
    {
      fixPath: 'spec.template.spec.containers[0].securityContext',
      fixPathValue: replacement,
      failedPath: '',
    },
  ];
  render(<KubescapeWorkloadConfigurationScanFixes />);

  const button = await checkedApplyButton();
  expect(screen.getByTestId('fixed').textContent).toContain('allowPrivilegeEscalation: false');
  expect(button).toHaveProperty('disabled', disabled);
});

// the resource after the fix, read back from the YAML that Apply sends
function fixed(resource: object, fixPath: string, fixPathValue: string, failedPath = '') {
  const control: any = { rules: [{ paths: [{ fixPath, fixPathValue, failedPath }] }] };
  return yaml.load(fixResource(structuredClone(resource), control, '').fixedYAML);
}

const drop = 'spec.containers[0].securityContext.capabilities.drop';
const pod = (container: object) => ({ kind: 'Pod', spec: { containers: [container] } });
const podDropping = (...caps: string[]) =>
  pod({ securityContext: { capabilities: { drop: caps } } });
const enforce = 'pod-security.kubernetes.io/enforce';
const azureInternal = 'service.beta.kubernetes.io/azure-load-balancer-internal';
const awsCert = 'service.beta.kubernetes.io/aws-load-balancer-ssl-cert';

it.each([
  ['YOUR_VALUE', 'baseline', false],
  ['baseline', 'YOUR_VALUE', true],
] as const)('checks the final label when two rules write %s then %s', (first, last, incomplete) => {
  const rule = (fixPathValue: string) => ({
    paths: [{ fixPath: `metadata.labels[${enforce}]`, fixPathValue, failedPath: '' }],
  });
  const control: any = { rules: [rule(first), rule(last)] };
  const resource = { kind: 'Namespace', metadata: { annotations: { note: 'YOUR_VALUE' } } };
  const result = fixResource(resource, control, '');
  expect(yaml.load(result.fixedYAML)).toMatchObject({ metadata: { labels: { [enforce]: last } } });
  expect(result.incomplete).toBe(incomplete);
});

// each title is the regolibrary rule that gives the path and the value
it.each([
  [
    'pod-security-admission-baseline-applied-1',
    { kind: 'Namespace', metadata: { name: 'shop', labels: { team: 'a' } } },
    `metadata.labels[${enforce}]`,
    'baseline',
    { kind: 'Namespace', metadata: { name: 'shop', labels: { team: 'a', [enforce]: 'baseline' } } },
  ],
  [
    'label-usage-for-resources',
    { kind: 'Pod', metadata: { name: 'web' } },
    'metadata.labels[app]',
    'YOUR_VALUE',
    { kind: 'Pod', metadata: { name: 'web', labels: { app: 'YOUR_VALUE' } } },
  ],
  [
    'k8s-common-labels-usage',
    { kind: 'Deployment', spec: { template: { metadata: {} } } },
    'spec.template.metadata.labels[app.kubernetes.io/name]',
    'YOUR_VALUE',
    {
      kind: 'Deployment',
      spec: { template: { metadata: { labels: { 'app.kubernetes.io/name': 'YOUR_VALUE' } } } },
    },
  ],
  [
    'ensure-https-loadbalancers-encrypted-with-tls-aws',
    { kind: 'Service', metadata: {} },
    `metadata.annotations['${awsCert}']`,
    'AWS_LOADBALANCER_SSL_CERT',
    { kind: 'Service', metadata: { annotations: { [awsCert]: 'AWS_LOADBALANCER_SSL_CERT' } } },
  ],
  [
    'encrypt-traffic-to-https-load-balancers-with-tls-certificates',
    { kind: 'Service', metadata: {} },
    `metadata.annotations[${azureInternal}]`,
    'true',
    { kind: 'Service', metadata: { annotations: { [azureInternal]: 'true' } } },
  ],
  [
    'drop-capability-netraw (no drop list)',
    pod({ name: 'web' }),
    `${drop}[0]`,
    'NET_RAW',
    {
      kind: 'Pod',
      spec: {
        containers: [{ name: 'web', securityContext: { capabilities: { drop: ['NET_RAW'] } } }],
      },
    },
  ],
  [
    'drop-capability-netraw (one capability dropped)',
    podDropping('CHOWN'),
    `${drop}[1]`,
    'NET_RAW',
    podDropping('CHOWN', 'NET_RAW'),
  ],
  [
    'psp-required-drop-capabilities',
    { kind: 'PodSecurityPolicy', spec: {} },
    'spec.requiredDropCapabilities[0]',
    'ALL',
    { kind: 'PodSecurityPolicy', spec: { requiredDropCapabilities: ['ALL'] } },
  ],
  [
    'ensure-that-the-api-server-profiling-argument-is-set-to-false',
    pod({ command: ['kube-apiserver', '--secure-port=8443'] }),
    'spec.containers[0].command[2]',
    '--profiling=false',
    pod({ command: ['kube-apiserver', '--secure-port=8443', '--profiling=false'] }),
  ],
  [
    'ensure-that-the-api-server-audit-log-maxsize-argument-is-set-to-100-or-as-appropriate',
    pod({ command: ['kube-apiserver', '--audit-log-maxsize', '5'] }),
    'spec.containers[0].command[2]',
    '100',
    pod({ command: ['kube-apiserver', '--audit-log-maxsize', '100'] }),
  ],
  [
    'ensure-external-secrets-storage-is-in-use',
    { kind: 'Pod', spec: {} },
    'spec.volumes[0].name',
    'YOUR_VOLUME_NAME',
    { kind: 'Pod', spec: { volumes: [{ name: 'YOUR_VOLUME_NAME' }] } },
  ],
  [
    'ensure-external-secrets-storage-is-in-use (one volume)',
    { kind: 'Pod', spec: { volumes: [{ name: 'tmp' }] } },
    'spec.volumes[1].name',
    'YOUR_VOLUME_NAME',
    { kind: 'Pod', spec: { volumes: [{ name: 'tmp' }, { name: 'YOUR_VOLUME_NAME' }] } },
  ],
])('follows the fix path of %s', (_, resource, path, value, expected) => {
  expect(fixed(resource, path, value)).toEqual(expected);
});

it.each([
  ['an index past the end of a list', `${drop}[2]`],
  ['an index past the start of a missing list', 'spec.containers[0].args[1]'],
  ['a container that is not there', 'spec.containers[1].securityContext.privileged'],
  ['a key of a list', 'spec.containers[web].image'],
  ['an index of an object', 'spec[0]'],
  ['a field of a text', 'kind.name'],
  ['an unclosed bracket', 'metadata.labels[app'],
  ['an unclosed quote', "metadata.labels['app]"],
  ['an empty key', 'metadata.labels[]'],
  ['an empty field', 'metadata..labels'],
])('leaves the resource as it is for %s', (_, path) => {
  const resource = podDropping('CHOWN');
  expect(fixed(resource, path, 'value')).toEqual(resource);
});

it.each(['data[password]', 'spec.containers[0].image'])('does not empty %s', failedPath => {
  const resource = { data: { password: 'secret' }, spec: { containers: [{ image: 'nginx' }] } };
  expect(fixed(resource, '', '', failedPath)).toEqual(resource);
});

it('does not write to the prototype of objects', () => {
  fixed({}, '__proto__.polluted', 'yes');
  expect({}).not.toHaveProperty('polluted');
});
