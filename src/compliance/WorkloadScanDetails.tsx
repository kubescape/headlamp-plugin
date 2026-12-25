/* 
  Show configuration scan results for a workload. 
*/
import { Icon } from '@iconify/react';
import {
  Link as HeadlampLink,
  NameValueTable,
  SectionBox,
} from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { Alert, Button, IconButton, Link, Tooltip } from '@mui/material';
import { useEffect, useReducer, useState } from 'react';
import { createExceptionCheck, PermittedIconButton } from '../common/permissions';
import { StatusLabel, StatusLabelProps } from '../common/StatusLabel';
import HeadlampTable from '../common/Table';
import { getURLSegments } from '../common/url';
import { useScanWatch } from '../common/useScanWatch';
import { GuidedComplianceExceptionForm } from '../exceptions/GuidedComplianceExceptionForm';
import { RoutingName } from '../index';
import { fetchObject, workloadConfigurationScanClass } from '../model';
import { useRegoData } from '../rego';
import { WorkloadConfigurationScan } from '../softwarecomposition/WorkloadConfigurationScan';
import { configurationScanContext } from './Compliance';

export default function KubescapeWorkloadConfigurationScanDetails() {
  const [name, namespace, cluster] = getURLSegments(-1, -2, -3);
  return (
    <ConfigurationDetails
      key={JSON.stringify([cluster, namespace, name])}
      name={name}
      namespace={namespace}
      cluster={cluster}
    />
  );
}

function ConfigurationDetails({
  name,
  namespace,
  cluster,
}: Readonly<{ name: string; namespace: string; cluster: string }>) {
  const [reloadKey, reload] = useReducer((n: number) => n + 1, 0);
  const [configurationScan, setConfigurationScan] = useState<WorkloadConfigurationScan | null>(
    null
  );

  const [error, setError] = useState('');
  useScanWatch(
    cluster,
    'workloadconfigurationscans',
    configurationScan?.metadata ?? { name, namespace },
    reload
  );

  useEffect(() => {
    let cancelled = false;
    fetchObject(name, namespace, cluster, workloadConfigurationScanClass)
      .then((result: WorkloadConfigurationScan) => {
        if (result && !cancelled) {
          result.metadata.cluster = cluster;
          const workloadConfigurationScanSummary = configurationScanContext.workloadScans.find(
            w =>
              w.metadata.name === result.metadata.name &&
              w.metadata.namespace === result.metadata.namespace &&
              w.metadata.cluster === cluster
          );

          if (workloadConfigurationScanSummary) {
            result.exceptedByPolicy = workloadConfigurationScanSummary.exceptedByPolicy;
            Object.values(result.spec.controls).forEach(control => {
              control.exceptedByPolicy = Object.values(
                workloadConfigurationScanSummary.spec.controls
              ).some(scan => scan.controlID === control.controlID && scan.exceptedByPolicy);
            });
          }
          setError('');
          setConfigurationScan(result);
        }
      })
      .catch(error => {
        if (cancelled) return;
        setConfigurationScan(null);
        if (error?.status === 404) {
          setError('Configuration scan not found.');
        } else {
          console.error(error);
          setError('Could not load the configuration scan.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cluster, namespace, name, reloadKey]);
  if (!configurationScan) {
    return error ? (
      <Alert severity="warning" action={<Button onClick={reload}>Retry</Button>}>
        {error}
      </Alert>
    ) : null;
  }
  const { labels } = configurationScan.metadata;
  const workloadName = labels['kubescape.io/workload-name'];
  const workloadNamespace = labels['kubescape.io/workload-namespace'];
  const workloadKind = labels['kubescape.io/workload-kind'];

  return (
    <>
      <SectionBox title="Workload Configuration Scan" backLink>
        <NameValueTable
          rows={[
            {
              name: 'Name',
              value: workloadName,
            },
            {
              name: 'Namespace',
              value: workloadNamespace,
            },
            {
              name: 'Cluster',
              value: configurationScan.metadata.cluster,
            },
            {
              name: 'Kind',
              value: workloadKind,
            },
            {
              name: 'Last scan',
              value: configurationScan.spec.metadata?.report?.createdAt || 'Unknown',
            },
            {
              name: 'Results',
              value: getResults(configurationScan),
            },
          ]}
        />
      </SectionBox>

      <Controls
        key={JSON.stringify([workloadKind, workloadNamespace, workloadName])}
        workloadConfigurationScan={configurationScan}
      />
    </>
  );
}

function Controls(props: Readonly<{ workloadConfigurationScan: WorkloadConfigurationScan }>) {
  const { workloadConfigurationScan } = props;
  const { controls } = useRegoData();
  const [exceptionControl, setExceptionControl] =
    useState<WorkloadConfigurationScan.Control | null>(null);

  const workloadName = workloadConfigurationScan.metadata.labels['kubescape.io/workload-name'];
  const workloadNamespace =
    workloadConfigurationScan.metadata.labels['kubescape.io/workload-namespace'];
  const workloadKind = workloadConfigurationScan.metadata.labels['kubescape.io/workload-kind'];
  const canCreateException = !!(workloadName && workloadNamespace && workloadKind);

  return (
    <SectionBox title="Controls">
      <HeadlampTable
        data={Object.values(workloadConfigurationScan.spec.controls)}
        getRowId={control => control.controlID}
        columns={[
          {
            id: 'Status',
            header: 'Status',
            accessorKey: 'status.status',
            Cell: ({ row }: any) => makeStatusLabel(workloadConfigurationScan, row.original),
            gridTemplate: 'min-content',
          },
          {
            header: 'Control',
            accessorKey: 'controlID',
            Cell: ({ cell }: any) => {
              return (
                <Link
                  target="_blank"
                  href={'https://kubescape.io/docs/controls/' + cell.getValue().toLowerCase()}
                >
                  {cell.getValue()}
                </Link>
              );
            },
            gridTemplate: 'min-content',
          },
          {
            header: 'Name',
            accessorKey: 'name',
          },
          {
            header: 'Category',
            accessorFn: (control: WorkloadConfigurationScan.Control) => {
              const controlInfo = controls.find(
                controlInfo => controlInfo.controlID === control.controlID
              );
              return controlInfo?.category?.subCategory?.name ?? controlInfo?.category?.name;
            },
            gridTemplate: 'auto',
          },
          {
            header: 'Severity',
            accessorKey: 'severity.severity',
            gridTemplate: 'min-content',
          },
          {
            header: 'Explain',
            accessorFn: (control: WorkloadConfigurationScan.Control) =>
              controls.find(controlInfo => controlInfo.controlID === control.controlID)
                ?.description,
          },
          {
            header: 'Remediation',
            accessorFn: (control: WorkloadConfigurationScan.Control) =>
              controls.find(controlInfo => controlInfo.controlID === control.controlID)
                ?.remediation,
          },
          {
            header: '',
            accessorFn: (control: WorkloadConfigurationScan.Control) => (
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {control.rules.some(rule => rule.paths) && (
                  <HeadlampLink
                    routeName={RoutingName.KubescapeWorkloadConfigurationScanFixes}
                    params={{
                      name: workloadConfigurationScan.metadata.name,
                      namespace: workloadConfigurationScan.metadata.namespace,
                      control: control.controlID,
                    }}
                  >
                    Fix
                  </HeadlampLink>
                )}
                {canCreateException ? (
                  <PermittedIconButton
                    check={createExceptionCheck(workloadNamespace)}
                    title="Create Security Exception"
                    onClick={() => setExceptionControl(control)}
                  >
                    <Icon icon="mdi:shield-plus-outline" />
                  </PermittedIconButton>
                ) : (
                  <Tooltip title="Workload labels missing — cannot create exception">
                    <span>
                      <IconButton size="small" disabled>
                        <Icon icon="mdi:shield-plus-outline" />
                      </IconButton>
                    </span>
                  </Tooltip>
                )}
              </span>
            ),
            gridTemplate: 'min-content',
          },
        ]}
        initialState={{
          sorting: [
            {
              id: 'Status',
              desc: false,
            },
          ],
        }}
      />
      {exceptionControl && canCreateException && (
        <GuidedComplianceExceptionForm
          controlID={exceptionControl.controlID}
          workloadName={workloadName!}
          workloadNamespace={workloadNamespace!}
          workloadKind={workloadKind!}
          onClose={() => setExceptionControl(null)}
        />
      )}
    </SectionBox>
  );
}

function getResults(workloadConfigurationScan: WorkloadConfigurationScan): string {
  let failCount: number = 0;
  let passedCount: number = 0;
  let skippedCount: number = 0;
  let excludedCount: number = 0;
  if (workloadConfigurationScan.exceptedByPolicy) {
    excludedCount = Object.values(workloadConfigurationScan.spec.controls).length;
  } else {
    for (const scan of Object.values(workloadConfigurationScan.spec.controls)) {
      if (scan.exceptedByPolicy) {
        excludedCount++;
        continue;
      }
      switch (scan.status.status) {
        case 'failed': {
          failCount++;
          break;
        }
        case 'passed': {
          passedCount++;
          break;
        }
        case 'skipped': {
          skippedCount++;
          break;
        }
      }
    }
  }

  return `Failed ${failCount}, Passed ${passedCount}, Skipped ${skippedCount}, Excluded ${excludedCount}`;
}

function makeStatusLabel(
  workloadConfigurationScan: WorkloadConfigurationScan,
  control: WorkloadConfigurationScan.Control
) {
  let status: StatusLabelProps['status'] = '';
  let statusLabel: string = control.status.status;

  if (workloadConfigurationScan.exceptedByPolicy || control.exceptedByPolicy) {
    statusLabel = 'excluded';
  } else if (statusLabel === 'failed') {
    status = 'error';
  } else {
    status = 'success';
  }

  return <StatusLabel status={status}>{statusLabel}</StatusLabel>;
}
