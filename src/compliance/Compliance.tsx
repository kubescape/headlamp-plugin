/* 
  Overview  page for configuration controls and resources. 
*/
import { Icon } from '@iconify/react';
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import {
  Link as HeadlampLink,
  SectionBox,
  Tabs as HeadlampTabs,
} from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  Stack,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import { getAllowedNamespaces, isAllowedNamespaceUpdated } from '../common/clusterContext';
import { KubescapeConfig, kubescapeConfigStore } from '../common/config-store';
import { readClusterSetup, scannersApplyExceptions } from '../common/kubescapeSetup';
import { configurationScanCommand } from '../common/operatorCommands';
import { createExceptionCheck, PermittedIconButton } from '../common/permissions';
import { ProgressIndicator } from '../common/ProgressIndicator';
import { ScanNowButton } from '../common/ScanNowButton';
import {
  getItemFromSessionStorage,
  KubescapeSettings,
  setItemInSessionStorage,
  useSessionStorage,
} from '../common/sessionStorage';
import { SetupCheck } from '../common/SetupCheck';
import { StatusLabel, StatusLabelProps } from '../common/StatusLabel';
import Table from '../common/Table';
import {
  applySecurityExceptionsToWorkloadScans,
  type ConfigurationScan,
  countExcludedControls,
  countExcludedResources,
  countExcludedWorkloadsForControl,
  fetchSecurityExceptions,
  markScannerExceptions,
} from '../exceptions/apply-security-exceptions';
import { GuidedClusterComplianceExceptionForm } from '../exceptions/GuidedClusterComplianceExceptionForm';
import { RoutingName, useHLSelectedClusters } from '../index';
import { customObjectLabel, workloadConfigurationScanSummaryClass } from '../model';
import { handleListPaginationTasks as handleQueryTasks, QueryTask } from '../query';
import { Control, FrameWork, useRegoData } from '../rego';
import { WorkloadConfigurationScanSummary } from '../softwarecomposition/WorkloadConfigurationScanSummary';
import ClusterView from './ClusterView';
import { FrameworkButtons } from './FrameworkButtons';
import NamespaceView from './NamespaceView';
import KubescapeWorkloadConfigurationScanList from './ResourceList';
import {
  controlComplianceScore,
  countFailedScans,
  countScans,
  getControlsWithFindings,
  hasFailedScans,
} from './workload-scanning';

// workloadScans are cached in global scope because it is an expensive query for the API server
type ConfigurationScanContext = {
  workloadScans: WorkloadConfigurationScanSummary[];
  queryTasks: QueryTask[];
};

export const configurationScanContext: ConfigurationScanContext = {
  workloadScans: [],
  queryTasks: [],
};

/**
 * Overview page for configuration controls and resources.
 *
 * This page is the main entry point for viewing the compliance posture of the cluster.
 * It displays a list of all controls and resources that have been scanned by Kubescape,
 * along with information about the compliance posture of each control and resource.
 * The page also provides a filter for viewing the compliance posture of specific
 * resources and controls.
 *
 * @returns The ComplianceView component.
 */
export default function ComplianceView(): JSX.Element {
  const pluginConfig = kubescapeConfigStore.useConfig();
  const kubescapeConfig = pluginConfig() as KubescapeConfig;
  const { controls, frameworks, fullRegolibraryFramework, loading: regoLoading } = useRegoData();

  const [workloadScanData, setWorkloadScanData] = useState<
    WorkloadConfigurationScanSummary[] | null
  >(null);
  const [unverified, setUnverified] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [progressMessage, setProgressMessage] = useState('Reading Kubescape scans');

  const clusters = useHLSelectedClusters();
  const [customFrameworks, setCustomFrameworks] = useState<FrameWork[]>([]);

  const [isFailedControlSwitchChecked, setIsFailedControlSwitchChecked] =
    useSessionStorage<boolean>(KubescapeSettings.FailedControls, true);
  const continueReading = useRef(true);
  const [scanStarted, setScanStarted] = useState(false);

  const framework =
    frameworks.find(fw => fw.name === kubescapeConfig?.framework) ??
    customFrameworks?.find(fw => fw.name === kubescapeConfig?.framework) ??
    fullRegolibraryFramework;

  // fetch workload scans
  useEffect(() => {
    if (regoLoading) return;

    async function fetchData() {
      const workloadScans = await readConfigurationScans(
        clusters,
        kubescapeConfig,
        continueReading,
        setLoading,
        setProgressMessage,
        setUnverified
      );

      await fetchCustomFrameworks(controls, setCustomFrameworks);
      setWorkloadScanData(workloadScans);
    }

    fetchData().catch(error => {
      console.error('Failed to load compliance data', error);
      setLoading(false);
    });
    return () => {
      continueReading.current = false;
    };
  }, [kubescapeConfig, regoLoading, controls]);

  // read the remaining pages of scans after reading was cancelled
  async function readMoreScans() {
    continueReading.current = true;
    await handleQueryTasks(configurationScanContext.queryTasks, continueReading, setLoading);

    setUnverified(await applySecurityExceptions(clusters));
    setWorkloadScanData([...configurationScanContext.workloadScans]);
  }

  // read all scans again, after a scan that was started from this page
  async function reloadScans() {
    configurationScanContext.queryTasks = [];
    configurationScanContext.workloadScans = [];
    continueReading.current = true;
    setWorkloadScanData(
      await readConfigurationScans(
        clusters,
        kubescapeConfig,
        continueReading,
        setLoading,
        setProgressMessage,
        setUnverified
      )
    );
  }

  return (
    <>
      <h1>Compliance</h1>
      <SetupCheck features={['compliance']} />

      {!loading && (
        <Stack direction="row" spacing={2} alignItems="center">
          <ScanNowButton
            clusters={clusters}
            command={configurationScanCommand}
            tooltip="Ask Kubescape to scan the configuration of all workloads now, instead of waiting for the scheduled scan"
            onStarted={() => setScanStarted(true)}
          />
          {scanStarted && (
            <Button
              variant="outlined"
              size="small"
              onClick={() =>
                reloadScans().catch(error => {
                  console.error('Failed to reload compliance scans', error);
                  setLoading(false);
                })
              }
            >
              Reload results
            </Button>
          )}
          {configurationScanContext.queryTasks.some(task => task.continuation !== undefined) && (
            <Button
              onClick={() => {
                setTimeout(() => {
                  readMoreScans().catch(error => {
                    console.error('Failed to load more compliance scans', error);
                    setLoading(false);
                  });
                });
              }}
              variant="contained"
              sx={{ padding: 1 }}
            >
              More scans
            </Button>
          )}
        </Stack>
      )}

      {loading && (
        <Box sx={{ padding: 2 }}>
          <ProgressIndicator continueReading={continueReading} progressMessage={progressMessage} />
        </Box>
      )}

      {!loading && workloadScanData && (
        <>
          <UnverifiedExclusions clusters={unverified} />
          <Stack direction="row" spacing={1}>
            <FormControlLabel
              checked={isFailedControlSwitchChecked}
              control={<Switch color="primary" />}
              label={'Failed controls'}
              onChange={(event: any, checked: boolean) => {
                setIsFailedControlSwitchChecked(checked);
              }}
            />
            <FrameworkButtons
              frameworkName={kubescapeConfig?.framework}
              customFrameworks={customFrameworks}
            />
          </Stack>
          <Typography variant="body1" component="div" sx={{ padding: 2 }}>
            {`${workloadScanData.length} total checks, ${countFailedScans(
              workloadScanData
            )} configuration issues, excluding ${countExcludedResources(
              workloadScanData
            )} resources and 
            ${countExcludedControls(workloadScanData)} controls`}
          </Typography>
          <HeadlampTabs
            defaultIndex={getItemFromSessionStorage(KubescapeSettings.ComplianceTab) ?? 0}
            onTabChanged={tabIndex =>
              setItemInSessionStorage(KubescapeSettings.ComplianceTab, tabIndex)
            }
            tabs={[
              {
                label: 'Controls',
                component: (
                  <ConfigurationScanningListView
                    workloadScanData={workloadScanData}
                    framework={framework}
                    isFailedControlSwitchChecked={isFailedControlSwitchChecked}
                  />
                ),
              },
              {
                label: 'Resources',
                component: (
                  <KubescapeWorkloadConfigurationScanList
                    workloadScanData={workloadScanData}
                    framework={framework}
                    isFailedControlSwitchChecked={isFailedControlSwitchChecked}
                  />
                ),
              },
              {
                label: 'Namespaces',
                component: <NamespaceView workloadScanData={workloadScanData} />,
              },
              {
                label: 'Clusters',
                component: (
                  <ClusterView
                    workloadScanData={workloadScanData}
                    customFrameworks={customFrameworks}
                  />
                ),
              },
            ]}
            ariaLabel="Navigation Tabs"
          />
        </>
      )}
    </>
  );
}

function ConfigurationScanningListView(
  props: Readonly<{
    workloadScanData: WorkloadConfigurationScanSummary[];
    framework: FrameWork;
    isFailedControlSwitchChecked: boolean;
  }>
) {
  const { workloadScanData, framework, isFailedControlSwitchChecked } = props;

  const [selectedControl, setSelectedControl] = useState<string | null>(null);
  const controlsWithFindings = getControlsWithFindings(workloadScanData, framework);

  const controls = isFailedControlSwitchChecked ? controlsWithFindings : framework.controls;

  return (
    <SectionBox>
      <Table
        csvExport={{
          fileName: 'kubescape-controls.csv',
          header: [
            'ID',
            'Control name',
            'Severity',
            'Category',
            'Compliance %',
            'Failed resources',
            'Accepted resources',
            'Excluded resources',
            'Remediation',
          ],
          rows: () =>
            controls.map(control => [
              control.controlID,
              control.name,
              complianceSeverity(control.baseScore),
              control.category?.subCategory?.name ?? control.category?.name,
              Math.trunc(controlComplianceScore(workloadScanData, control)),
              countScans(workloadScanData, control, 'failed'),
              countScans(workloadScanData, control, 'passed'),
              countExcludedWorkloadsForControl(workloadScanData, control),
              control.remediation,
            ]),
        }}
        data={controls}
        columns={[
          {
            header: 'Severity',
            accessorFn: (control: Control) =>
              makeSeverityLabel(control.baseScore, hasFailedScans(workloadScanData, control)),
            gridTemplate: 'min-content',
          },
          {
            id: 'ID',
            header: 'ID',
            accessorKey: 'controlID',
            Cell: ({ cell }: any) => (
              <HeadlampLink
                routeName={RoutingName.KubescapeControlResults}
                params={{
                  control: cell.getValue(),
                }}
              >
                <div>{cell.getValue()}</div>
              </HeadlampLink>
            ),
            gridTemplate: 'auto',
          },
          {
            header: 'Control Name',
            accessorKey: 'name',
            Cell: ({ cell, row }: any) => (
              <Tooltip
                title={row.original.description}
                slotProps={{ tooltip: { sx: { fontSize: '0.9em' } } }}
              >
                <Box>{cell.getValue()}</Box>
              </Tooltip>
            ),
            gridTemplate: 'auto',
          },
          {
            header: 'Category',
            accessorFn: (control: Control) =>
              control.category?.subCategory?.name ?? control.category?.name,
            gridTemplate: 'auto',
          },
          {
            header: 'Remediation',
            accessorFn: (control: Control) => control.remediation.replaceAll('`', "'"),
          },
          {
            header: 'Compliance',
            accessorFn: (control: Control) =>
              Math.trunc(controlComplianceScore(workloadScanData, control)),
            Cell: ({ cell }: any) => cell.getValue() + '%',
            gridTemplate: 'auto',
          },
          {
            header: 'Excluded',
            accessorFn: (control: Control) =>
              countExcludedWorkloadsForControl(workloadScanData, control),
            Cell: ({ cell }: any) => cell.getValue(),
            gridTemplate: 'auto',
          },
          {
            header: 'Resources',
            accessorFn: (control: Control) =>
              workloadScanData ? makeResultsLabel(workloadScanData, control) : '',
            gridTemplate: 'auto',
          },
          {
            header: '',
            accessorFn: (control: Control) => (
              <PermittedIconButton
                check={createExceptionCheck()}
                title="Exclude control cluster-wide"
                onClick={() => setSelectedControl(control.controlID)}
              >
                <Icon icon="mdi:shield-plus-outline" />
              </PermittedIconButton>
            ),
            gridTemplate: 'min-content',
          },
        ]}
        initialState={{
          sorting: [
            {
              id: 'ID',
              desc: false,
            },
          ],
        }}
        reflectInURL="controls"
      />

      {selectedControl && (
        <GuidedClusterComplianceExceptionForm
          controlID={selectedControl}
          onClose={() => setSelectedControl(null)}
        />
      )}
    </SectionBox>
  );
}

function makeSeverityLabel(baseScore: number, hasFailedScans: boolean) {
  const severity = complianceSeverity(baseScore);
  let status: StatusLabelProps['status'] = '';

  if (hasFailedScans) {
    status = 'error';
  } else {
    status = 'success';
  }

  if (baseScore >= 7.0 && hasFailedScans) {
    return <StatusLabel status={status}>{severity}</StatusLabel>;
  } else {
    return severity;
  }
}

export function complianceSeverity(baseScore: number) {
  let severity: string;

  if (baseScore < 0.1) {
    severity = 'None';
  } else if (baseScore < 4.0) {
    severity = 'Low';
  } else if (baseScore < 7.0) {
    severity = 'Medium';
  } else if (baseScore < 9.0) {
    severity = 'High';
  } else {
    severity = 'Critical';
  }
  return severity;
}

function makeResultsLabel(workloadScanData: WorkloadConfigurationScanSummary[], control: Control) {
  const failCount = countScans(workloadScanData, control, 'failed');
  const passedCount = countScans(workloadScanData, control, 'passed');

  if (failCount > 0) {
    return (
      <HeadlampLink
        routeName={RoutingName.KubescapeControlResults}
        params={{
          control: control.controlID,
        }}
      >
        <div>
          {failCount} Failed, {passedCount} Accepted
        </div>
      </HeadlampLink>
    );
  } else {
    return passedCount;
  }
}

async function fetchCustomFrameworks(
  controls: Control[],
  setCustomFrameworks: (customFrameworks: FrameWork[]) => void
) {
  const queryParams = new URLSearchParams();
  queryParams.append('labelSelector', `${customObjectLabel}=framework`);
  const response = await request(`api/v1/configmaps?${queryParams.toString()}`).catch(error => {
    console.error(error);
  });

  const customFrameworks: FrameWork[] = [];
  response?.items?.forEach((configMap: any) => {
    let controlsIDs: string[] = [];
    try {
      controlsIDs = JSON.parse(configMap.data.controlsIDs) ?? [];
    } catch {
      console.error('Failed to parse controlsIDs for framework', configMap.metadata?.name);
    }
    customFrameworks.push({
      name: configMap.data.name,
      description: configMap.data.description,
      controls: controls.filter(c => controlsIDs?.some(controlID => controlID === c.controlID)),
      configmapManifestName: configMap.metadata.name,
    });
  });

  setCustomFrameworks(customFrameworks);
}

export function UnverifiedExclusions({ clusters }: Readonly<{ clusters: string[] }>) {
  if (!clusters.length) return null;
  return (
    <Alert severity="warning">
      Could not verify all exclusions for {clusters.join(', ')}. Some excluded checks may appear as
      failed.
    </Alert>
  );
}

/**
 * Reads the configuration scans of the clusters into the cache, which other pages share, and
 * applies the security exceptions to them.
 *
 * @returns A copy of the cached scans.
 */
export async function readConfigurationScans(
  clusters: string[],
  kubescapeConfig: KubescapeConfig,
  continueReading: React.MutableRefObject<boolean>,
  setLoading: (loading: boolean) => void,
  setProgressMessage: React.Dispatch<React.SetStateAction<string>>,
  onUnverified: (clusters: string[]) => void
): Promise<WorkloadConfigurationScanSummary[]> {
  initQueryTasks(clusters, setProgressMessage, kubescapeConfig);
  await handleQueryTasks(configurationScanContext.queryTasks, continueReading, setLoading);
  onUnverified(await applySecurityExceptions(clusters));
  return [...configurationScanContext.workloadScans];
}

// Marks the scans that SecurityExceptions apply to. Exceptions only apply to scans from the
// cluster they are defined in. Where the scanners do not apply them, the plugin does.
async function applySecurityExceptions(clusters: string[]) {
  const statuses = await Promise.all(
    clusters.map(async cluster => {
      const clusterScans = configurationScanContext.workloadScans.filter(
        scan => scan.metadata.cluster === cluster
      );
      return applyClusterExceptions(cluster, clusterScans);
    })
  );
  return clusters.filter((_, index) => statuses[index] !== 'complete');
}

export async function applyClusterExceptions(cluster: string, scans: ConfigurationScan[]) {
  if (scannersApplyExceptions(await readClusterSetup(cluster))) {
    markScannerExceptions(scans);
    return 'complete';
  }
  const exceptions = await fetchSecurityExceptions(cluster, scans).catch(() => ({
    incomplete: 'unavailable' as const,
    namespaced: [],
    cluster: [],
    namespaceLabelsByName: new Map(),
  }));
  applySecurityExceptionsToWorkloadScans(scans, exceptions);
  return exceptions.incomplete ?? 'complete';
}

function initQueryTasks(
  clusters: string[],
  setProgressMessage: React.Dispatch<React.SetStateAction<string>>,
  kubescapeConfig: KubescapeConfig
) {
  // remove queryTask and data from clusters that are no more selected or where allowed namespaces are changed
  const invalidated = new Set(
    configurationScanContext.queryTasks
      .filter(
        queryTask => !clusters.includes(queryTask.cluster) || isAllowedNamespaceUpdated(queryTask)
      )
      .map(queryTask => queryTask.cluster)
  );
  configurationScanContext.queryTasks = configurationScanContext.queryTasks.filter(
    queryTask => !invalidated.has(queryTask.cluster)
  );
  configurationScanContext.workloadScans = configurationScanContext.workloadScans.filter(
    scan => !invalidated.has(scan.metadata.cluster)
  );

  // add queryTask for new selected clusters
  for (const cluster of clusters) {
    if (!configurationScanContext.queryTasks.find(q => q.cluster === cluster)) {
      console.log(`new query task for scans for ${cluster}`);

      configurationScanContext.queryTasks.push({
        cluster: cluster,
        allowedNamespaces: getAllowedNamespaces(cluster),
        continuation: '',
        objectClass: workloadConfigurationScanSummaryClass,
        pageSize: kubescapeConfig?.pageSize || 50,
        handleData: (queryTask: QueryTask, items: any[]) => {
          configurationScanContext.workloadScans.push(...items);
          setProgressMessage(`Reading ${configurationScanContext.workloadScans.length} scans...`);
        },
      });
    }
  }
}
