/*
  Provide a panel on the Headlamp resource pages (for deployments, statefulsets, pods, etc).
*/
import { Link, NameValueTable, SectionBox } from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { KubeObject } from '@kinvolk/headlamp-plugin/lib/k8s/KubeObject';
import { useEffect, useState } from 'react';
import { workloadIdentity } from '../common/workloadIdentity';
import { getControlsSummary } from '../compliance/ControlsSummary';
import { RoutingName } from '../index';
import { workloadConfigurationScanSummaryClass } from '../model';
import { getCVESummary } from '../vulnerabilities/CVESummary';
import { findScannedWorkload, WorkloadRef } from './scannedWorkload';
import { fetchVulnerabilitySummaries, type VulnerabilityLookup } from './vulnerabilitySummaries';

// Workload kinds with Kubescape results, with the location of their pod spec. Pods show the
// results of the workload that runs them.
const podSpecGetters: Record<string, (spec: any) => any> = {
  Deployment: spec => spec?.template?.spec,
  StatefulSet: spec => spec?.template?.spec,
  DaemonSet: spec => spec?.template?.spec,
  Job: spec => spec?.template?.spec,
  CronJob: spec => spec?.jobTemplate?.spec?.template?.spec,
  Pod: spec => spec,
};

export default function addKubescapeWorkloadSection(resource: any, sections: any) {
  if (!resource) {
    return sections;
  }

  if (!podSpecGetters[resource.kind]) {
    // Return early if we're not on a workload page
    return sections;
  }

  // Check if we already have added our custom section (this function may be called multiple times).
  const customSectionId = 'kubescape-resources';
  if (sections.findIndex((section: any) => section.id === customSectionId) !== -1) {
    return sections;
  }

  const metadataIdx = sections.findIndex((section: any) => section.id === 'METADATA');
  // If there is no metadata section, the resource has not loaded yet, so we do nothing.
  if (metadataIdx === -1) {
    return sections;
  }

  // We place our custom section after the metadata.
  sections.splice(metadataIdx + 1, 0, {
    id: customSectionId,
    section: <KubescapeInfo resource={resource} />,
  });

  return sections;
}

function KubescapeInfo(props: Readonly<{ resource: KubeObject }>) {
  const { resource } = props;
  const isPod = resource.kind === 'Pod';
  const [podWorkload, setPodWorkload] = useState<WorkloadRef | null>(null);

  useEffect(() => {
    if (!isPod) return;
    let active = true;
    findScannedWorkload(resource.jsonData, resource.cluster).then(workload => {
      if (active) setPodWorkload(workload);
    });
    return () => {
      active = false;
    };
  }, [isPod, resource.jsonData, resource.cluster]);

  if (isPod && !podWorkload) {
    return <></>;
  }
  return (
    <ScanResults
      resource={resource}
      workload={podWorkload ?? { kind: resource.kind, name: resource.jsonData.metadata.name }}
    />
  );
}

function ScanResults(props: Readonly<{ resource: KubeObject; workload: WorkloadRef }>) {
  const { resource, workload } = props;
  const namespace = resource.jsonData.metadata.namespace;
  const kind = resource.kind;

  const scanName = `${workload.kind.toLowerCase()}-${workload.name.toLowerCase()}`;
  const [vulnerabilityScans, setVulnerabilityScans] = useState<VulnerabilityLookup | null>(null);

  const [configurationScan] = workloadConfigurationScanSummaryClass.useGet(scanName, namespace, {
    cluster: resource.cluster,
  });

  const podSpec = podSpecGetters[kind]?.(resource.jsonData.spec);
  const containerNames: string[] = [
    ...(podSpec?.containers ?? []),
    ...(podSpec?.initContainers ?? []),
  ].map((container: any) => container.name);
  const containerNamesKey = JSON.stringify(containerNames);

  useEffect(() => {
    let active = true;
    setVulnerabilityScans(null);
    // A container that has not been scanned yet has no summary; show the ones that exist.
    void fetchVulnerabilitySummaries(
      workload,
      containerNames,
      namespace,
      resource.cluster,
      results => {
        if (active) setVulnerabilityScans(results);
      }
    );
    return () => {
      active = false;
    };
    // containerNamesKey covers containerNames, which is rebuilt on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerNamesKey, workload.kind, workload.name, namespace, resource.cluster]);

  const tableRows: { name: JSX.Element | string; value: JSX.Element | string }[] = [];

  if (workload.kind !== kind) {
    tableRows.push({ name: 'Results of', value: `${workload.kind} ${workload.name}` });
  }

  if (configurationScan) {
    //if (configurationScan.jsonData.spec.severities.critical > 0)
    tableRows.push({
      name: (
        <Link
          routeName={RoutingName.KubescapeWorkloadConfigurationScanDetails}
          params={{
            cluster: resource.cluster,
            name: scanName,
            namespace: namespace,
          }}
        >
          Compliance
        </Link>
      ),
      value: getControlsSummary(configurationScan.jsonData),
    });
  }

  if (vulnerabilityScans) {
    for (const vulnerabilityScan of vulnerabilityScans.summaries) {
      tableRows.push({
        name: (
          <Link
            routeName={RoutingName.KubescapeVulnerabilityDetails}
            params={{
              name: vulnerabilityScan.metadata.name,
              namespace: namespace,
            }}
          >
            {`Vulnerabilities / ${workloadIdentity(vulnerabilityScan.metadata).container ?? ''}`}
          </Link>
        ),
        value: getCVESummary(vulnerabilityScan, false, false),
      });
    }
    if (vulnerabilityScans.failedContainers.length) {
      tableRows.push({
        name: 'Vulnerabilities',
        value: `Could not load vulnerability reports for ${vulnerabilityScans.failedContainers.join(
          ', '
        )}. Check your connection and access to scan summaries.`,
      });
    }
  }

  return (
    <SectionBox title="Kubescape">
      <NameValueTable rows={tableRows} />
    </SectionBox>
  );
}
