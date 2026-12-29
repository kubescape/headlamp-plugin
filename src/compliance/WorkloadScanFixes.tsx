/* 
  Show fix suggestion for a workload. 
*/
import { Icon } from '@iconify/react';
import { K8s } from '@kinvolk/headlamp-plugin/lib';
import { put, request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { NameValueTable, SectionBox } from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { DiffEditor } from '@monaco-editor/react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Stack,
} from '@mui/material';
import * as yaml from 'js-yaml';
import { cloneDeep, get, isPlainObject } from 'lodash';
import { useSnackbar } from 'notistack';
import { useEffect, useState } from 'react';
import { saveToFile } from '../common/filedialog';
import { configurationScanCommand } from '../common/operatorCommands';
import { AccessCheck, Permitted } from '../common/permissions';
import { ScanNowButton } from '../common/ScanNowButton';
import { useEditorTheme } from '../common/theme';
import { getURLSegments } from '../common/url';
import { fetchObject, workloadConfigurationScanClass } from '../model';
import { useRegoData } from '../rego';
import { WorkloadConfigurationScan } from '../softwarecomposition/WorkloadConfigurationScan';

export default function KubescapeWorkloadConfigurationScanFixes() {
  const [controlID, name, namespace, cluster] = getURLSegments(-1, -2, -3, -5);
  const { controls } = useRegoData();

  console.log(controlID, name, namespace, cluster);
  const [workloadConfigurationScan, setWorkloadConfigurationScan] =
    useState<WorkloadConfigurationScan | null>(null);

  useEffect(() => {
    fetchObject(name, namespace, cluster, workloadConfigurationScanClass).then(
      (result: WorkloadConfigurationScan) => {
        setWorkloadConfigurationScan(result);
      }
    );
  }, []);

  const control = controls.find(element => element.controlID === controlID);

  if (!workloadConfigurationScan) {
    return <></>;
  }

  return (
    <>
      <SectionBox title={control?.name} backLink>
        <NameValueTable
          rows={[
            {
              name: 'Name',
              value: workloadConfigurationScan.metadata.labels['kubescape.io/workload-name'],
            },
            {
              name: 'Namespace',
              value: workloadConfigurationScan.metadata.labels['kubescape.io/workload-namespace'],
            },
            {
              name: 'Kind',
              value: workloadConfigurationScan.metadata.labels['kubescape.io/workload-kind'],
            },
            {
              name: 'Control',
              value: (
                <Link
                  target="_blank"
                  href={'https://kubescape.io/docs/controls/' + control?.controlID.toLowerCase()}
                >
                  {control?.controlID} {control?.name}
                </Link>
              ),
            },
            {
              name: 'Explain',
              value: control?.description,
            },
            {
              name: 'Category',
              value: control?.category?.name,
            },
            {
              name: 'Remediation',
              value: control?.remediation,
            },
            // {
            //   name: 'Scan',
            //   value: workloadConfigurationScan.metadata.name,
            // },
            {
              name: 'Related objects',
              value: workloadConfigurationScan.spec.relatedObjects
                ? workloadConfigurationScan.spec.relatedObjects
                    .map(object => `${object.name}: ${object.kind}`)
                    .join(', ')
                : '',
            },
          ]}
        />
      </SectionBox>

      {fixes(workloadConfigurationScan, controlID, cluster)}
    </>
  );
}

function fixes(
  workloadConfigurationScan: WorkloadConfigurationScan,
  controlID: string,
  cluster: string
): JSX.Element[] {
  const fixes: JSX.Element[] = [];
  const control = Object.values(workloadConfigurationScan.spec.controls).find(
    item => item.controlID === controlID
  );

  if (!control) {
    return fixes;
  }

  const labels = workloadConfigurationScan.metadata.labels;
  const primaryFix = (
    <Fix
      key="primary-fix"
      control={control}
      kind={labels['kubescape.io/workload-kind']}
      name={labels['kubescape.io/workload-name']}
      namespace={labels['kubescape.io/workload-namespace']}
      cluster={cluster}
    />
  );
  if (primaryFix) {
    fixes.push(primaryFix);
  }
  if (workloadConfigurationScan.spec.relatedObjects) {
    workloadConfigurationScan.spec.relatedObjects.forEach((obj, index) => {
      const fix = (
        <Fix
          key={`fix-${index}`}
          control={control}
          kind={obj.kind}
          name={obj.name}
          namespace={obj.namespace}
          cluster={cluster}
          rulePathPrefix={`relatedObjects[${index}].`}
        />
      );
      if (fix) {
        fixes.push(fix);
      }
    });
  }

  return fixes;
}

function Fix(
  props: Readonly<{
    control: WorkloadConfigurationScan.Control;
    kind: string;
    name: string;
    namespace: string;
    cluster: string;
    rulePathPrefix?: string; // to filter rules for relatedObjects
  }>
) {
  const { control, kind, name, namespace, cluster, rulePathPrefix } = props;
  const editorTheme = useEditorTheme();
  const [resource, setResource] = useState<any>(null);
  // @ts-ignore
  const kubeObjectClass = K8s.ResourceClasses[kind];
  const group: string = kubeObjectClass?.apiEndpoint.apiInfo[0].group ?? '';
  const version: string = kubeObjectClass?.apiEndpoint.apiInfo[0].version ?? '';
  // the core API group has no group in the path
  const path = `${group ? `/apis/${group}` : '/api'}/${version}/${
    namespace ? `namespaces/${namespace}/` : ''
  }${kubeObjectClass?.pluralName}/${name}`;

  useEffect(() => {
    if (!kubeObjectClass) {
      console.log('Fix view is not supported yet for:' + kind);
      return;
    }
    request(path, { cluster }).then((result: any) => setResource(result));
  }, [path, cluster]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!resource || !control?.rules) {
    return <></>;
  }

  // strip status
  const strippedResource: any = Object.fromEntries(
    Object.entries(resource).filter(([key]) => key !== 'status')
  );
  // strip managedFields
  strippedResource.metadata = Object.fromEntries(
    Object.entries(strippedResource.metadata).filter(([key]) => key !== 'managedFields')
  );

  const original = yaml.dump(strippedResource);

  const { fixedYAML, incomplete } = fixResource(
    cloneDeep(strippedResource),
    control,
    rulePathPrefix ?? ''
  );
  const lines = fixedYAML.match(/\n/g)?.length ?? 10;

  return (
    <>
      <FixActions
        kind={kind}
        name={name}
        namespace={namespace}
        cluster={cluster}
        path={path}
        updateCheck={{
          group,
          resource: kubeObjectClass.pluralName,
          verb: 'update',
          namespace: namespace || undefined,
          name,
        }}
        fixedYAML={fixedYAML}
        unchanged={fixedYAML === original}
        incomplete={incomplete}
      />
      <DiffEditor
        theme={editorTheme}
        language="yaml"
        original={original}
        modified={fixedYAML}
        height={lines * 30}
        options={{
          renderSideBySide: true,
        }}
      />
    </>
  );
}

// Download the fixed resource, or replace the resource in the cluster with it
function FixActions(
  props: Readonly<{
    kind: string;
    name: string;
    namespace: string;
    cluster: string;
    path: string;
    updateCheck: AccessCheck;
    fixedYAML: string;
    unchanged: boolean;
    incomplete: boolean;
  }>
) {
  const { kind, name, namespace, cluster, path, updateCheck, fixedYAML, unchanged, incomplete } =
    props;
  const { enqueueSnackbar } = useSnackbar();
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState('');
  const fullName = namespace ? `${namespace}/${name}` : name;

  const apply = async () => {
    setApplying(true);
    setError('');
    try {
      // the resource version makes the update fail when the resource changed meanwhile
      await put(path, yaml.load(fixedYAML) as any, true, { cluster });
      setConfirming(false);
      setApplied(true);
      enqueueSnackbar(`Fix applied to ${kind} ${fullName}`, { variant: 'success' });
    } catch (err: any) {
      setError(
        err?.status === 409
          ? `The ${kind} changed since this page was opened. Reload the page to see the current fix.`
          : err?.message ?? String(err)
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      <Stack direction="row" spacing={1} sx={{ my: 1 }} alignItems="center">
        <Button
          size="small"
          variant="outlined"
          startIcon={<Icon icon="mdi:download" />}
          onClick={() => saveToFile(fixedYAML, `${name}-fixed.yaml`, enqueueSnackbar)}
        >
          Download fixed YAML
        </Button>
        <Permitted check={updateCheck} cluster={cluster}>
          {allowed => (
            <Button
              size="small"
              variant="outlined"
              color="warning"
              disabled={!allowed || unchanged || incomplete || applied}
              startIcon={<Icon icon="mdi:wrench-check-outline" />}
              onClick={() => setConfirming(true)}
            >
              {applied ? 'Fix applied' : 'Apply fix'}
            </Button>
          )}
        </Permitted>
        {applied && (
          <ScanNowButton
            clusters={[cluster]}
            command={configurationScanCommand}
            tooltip="Ask Kubescape to scan again, so the compliance results show the fix"
          />
        )}
      </Stack>

      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>
          Apply fix to {kind} {fullName}
        </DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 1 }}>
            This replaces the {kind} in cluster {cluster} with the fixed version shown on this page.
            Kubernetes then rolls out the change, which restarts the pods of a workload. Check that
            the fix suits the workload before you apply it.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="contained" color="warning" disabled={applying} onClick={apply}>
            Apply
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

// Values that the rules leave to the user, such as YOUR_VALUE or <path/to/ca.crt>
const PLACEHOLDER = /YOUR_[A-Z]|REMOVE_[A-Z]|<[^>]+>|AWS_LOADBALANCER_SSL_CERT/;
// Only exempt a command printing a quoted tag. A quoted flag value may still need filling in.
const PRINTED_TAG = /^(?:printf|echo)\s+(['"])<[a-z][a-z0-9]*>\1$/;

type FixPath = (string | number)[];

function hasPlaceholder(
  value: unknown,
  keys: FixPath,
  seen = { commands: new Set<object>(), other: new Set<object>() }
): boolean {
  if (value !== null && typeof value === 'object') {
    // YAML aliases can be shared or cyclic. A list used as args may also
    // appear elsewhere, where a printed tag is still a placeholder.
    const field = keys[keys.length - 1];
    const visited = field === 'command' || field === 'args' ? seen.commands : seen.other;
    if (visited.has(value)) {
      return false;
    }
    visited.add(value);
    return Object.entries(value).some(
      ([key, child]) => PLACEHOLDER.test(key) || hasPlaceholder(child, [...keys, key], seen)
    );
  }
  if (typeof value !== 'string') {
    return false;
  }
  const field = keys[keys.length - 2];
  if ((field === 'command' || field === 'args') && PRINTED_TAG.test(value)) {
    return false;
  }
  return PLACEHOLDER.test(value);
}

// Check only fields written for this resource, after all recommendations have been applied.
export function fixResource(
  resource: any,
  control: WorkloadConfigurationScan.Control,
  prefix: string
): { fixedYAML: string; incomplete: boolean } {
  const written: FixPath[] = [];
  for (const rule of control.rules ?? []) {
    for (const { fixPath, fixPathValue } of rule.paths ?? []) {
      if (!fixPath) {
        continue; // a failed path has no value to write
      }
      const matches = prefix ? fixPath.startsWith(prefix) : !fixPath.startsWith('relatedObjects');
      if (!matches) {
        continue;
      }
      const keys = parseFixPath(fixPath.slice(prefix.length));
      if (keys?.length && evaluateRule(resource, keys, fixPathValue)) {
        written.push(keys);
      }
    }
  }

  const incomplete = written.some(keys => hasPlaceholder(get(resource, keys), keys));
  return { fixedYAML: yaml.dump(resource), incomplete };
}

/**
 * The value of a fix path, which Kubescape gives as text, as the type the field has: "false"
 * is a boolean and "1000" a number, while "RuntimeDefault" stays text.
 */
export function parseFixValue(fixPathValue: string): unknown {
  try {
    const value = yaml.load(fixPathValue, { schema: yaml.JSON_SCHEMA });
    return value === undefined ? fixPathValue : value;
  } catch {
    return fixPathValue;
  }
}

// The keys and indexes of a path such as metadata.labels[a.b/c], undefined when it does not parse
function parseFixPath(path: string): FixPath | undefined {
  // .name, [0], ['key'], ["key"] or [key]
  const step = /(?:^|\.)([^.[\]]+)|\[(\d+)\]|\['([^']+)'\]|\["([^"]+)"\]|\[([^[\]'"]+)\]/y;
  const keys: FixPath = [];
  while (step.lastIndex < path.length) {
    const match = step.exec(path);
    if (!match) {
      return undefined;
    }
    const [, name, index, single, double, bare] = match;
    const key = name ?? single ?? double ?? bare;
    keys.push(index ? parseInt(index) : key);
  }
  return keys;
}

// Returns false when nothing was written
function evaluateRule(resource: any, keys: FixPath, fixPathText: string): boolean {
  // these fields only take text
  const isText = ['labels', 'annotations', 'command', 'args'].includes(
    String(keys[keys.length - 2])
  );
  return setValue(resource, keys, isText ? fixPathText : parseFixValue(fixPathText));
}

// Returns false, and leaves the element as it is, when the path does not fit it
function setValue(element: any, keys: FixPath, value: unknown, list?: string | number): boolean {
  const [key, ...rest] = keys;
  if (typeof key === 'number') {
    // a value or a volume can be appended to a list, another object can only start an empty one
    const canAppend = rest.length === 0 || element.length === 0 || list === 'volumes';
    if (!Array.isArray(element) || key > element.length - (canAppend ? 0 : 1)) {
      return false;
    }
  } else if (!isPlainObject(element) || key === '__proto__') {
    return false;
  }

  if (rest.length === 0) {
    element[key] = value;
    return true;
  }
  const child = element[key] ?? (typeof rest[0] === 'number' ? [] : {});
  if (!setValue(child, rest, value, key)) {
    return false;
  }
  element[key] = child;
  return true;
}
