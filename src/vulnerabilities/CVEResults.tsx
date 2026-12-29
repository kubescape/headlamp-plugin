/*
  Provide information on a CVE and the workloads vulnerable for this CVE.
*/
import { Icon } from '@iconify/react';
import {
  Link as HeadlampLink,
  NameValueTable,
  SectionBox,
} from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { Link } from '@mui/material';
import { useState } from 'react';
import { createExceptionCheck, PermittedIconButton } from '../common/permissions';
import HeadlampTable from '../common/Table';
import { getURLSegments } from '../common/url';
import { GuidedVulnerabilityExceptionForm } from '../exceptions/GuidedVulnerabilityExceptionForm';
import { RoutingName } from '../index';
import { vulnerabilityContext, WorkloadScan } from './Vulnerabilities';

export default function KubescapeCVEResults() {
  const [cve] = getURLSegments(-1);

  if (!vulnerabilityContext.workloadScans) {
    return <></>;
  }
  const workloadScansFiltered = vulnerabilityContext.workloadScans.filter(workloadScan =>
    workloadScan.imageScan?.matches.some(match => match.vulnerability.id === cve)
  );
  if (!workloadScansFiltered) {
    return <></>;
  }
  const firstCVE = workloadScansFiltered[0].imageScan?.matches?.find(
    match => match.vulnerability.id === cve
  );

  if (!firstCVE) {
    return <></>;
  }
  return (
    <SectionBox title={cve} backLink>
      <NameValueTable
        rows={[
          {
            name: 'CVE ID',
            value: <Link href={firstCVE.vulnerability.dataSource}>{cve}</Link>,
          },
          {
            name: 'Severity',
            value: firstCVE.vulnerability.severity,
          },
          {
            name: 'Description',
            value: firstCVE.vulnerability.description,
          },
        ]}
      />

      <Workloads cve={cve} workloads={workloadScansFiltered} />
    </SectionBox>
  );
}

function Workloads(props: Readonly<{ cve: string; workloads: WorkloadScan[] }>) {
  const { cve, workloads } = props;
  const [exceptionFormWorkload, setExceptionFormWorkload] = useState<WorkloadScan | null>(null);

  return (
    <SectionBox title="Workloads">
      <HeadlampTable
        data={workloads}
        columns={[
          {
            header: 'Workload',
            accessorFn: (workload: WorkloadScan) => (
              <HeadlampLink
                routeName={RoutingName.KubescapeVulnerabilityDetails}
                activeCluster={workload.cluster}
                params={{
                  name: workload.manifestName,
                  namespace: workload.namespace,
                }}
              >
                {workload.name}
              </HeadlampLink>
            ),
            gridTemplate: 'auto',
          },
          {
            header: 'Kind',
            accessorKey: 'kind',
            gridTemplate: 'auto',
          },
          {
            header: 'Namespace',
            accessorKey: 'namespace',
            gridTemplate: 'auto',
          },
          {
            header: 'Container',
            accessorKey: 'container',
            gridTemplate: 'auto',
          },
          {
            header: 'Component',
            accessorFn: (workload: WorkloadScan) =>
              `${Array.from(
                new Set(
                  workload.imageScan?.matches
                    .filter(v => v.vulnerability.id === cve)
                    .map(v => v.artifact.name + ' ' + v.artifact.version)
                )
              )}`,
            gridTemplate: 'auto',
          },
          {
            header: 'Fix',
            accessorFn: (workload: WorkloadScan) =>
              `${Array.from(
                new Set(
                  workload.imageScan?.matches
                    .filter(v => v.vulnerability.id === cve && v.vulnerability.fix.versions)
                    .map(v => v.vulnerability.fix.versions.join())
                )
              )}`,
            gridTemplate: 'auto',
          },
          {
            header: 'Image',
            accessorFn: (workload: WorkloadScan) => workload.imageScan?.imageName,
            gridTemplate: 'auto',
          },
          {
            header: '',
            accessorFn: (workload: WorkloadScan) =>
              workload.identityConflict ? (
                <span>Conflicting workload identity</span>
              ) : (
                <PermittedIconButton
                  check={createExceptionCheck(workload.namespace)}
                  cluster={workload.cluster}
                  title="Create Security Exception"
                  onClick={() => setExceptionFormWorkload(workload)}
                >
                  <Icon icon="mdi:shield-plus-outline" />
                </PermittedIconButton>
              ),
            gridTemplate: 'auto',
          },
        ]}
      />
      {exceptionFormWorkload && (
        <GuidedVulnerabilityExceptionForm
          cveIds={[cve]}
          cluster={exceptionFormWorkload.cluster}
          imageRef={exceptionFormWorkload.imageScan?.imageName}
          workloadName={exceptionFormWorkload.name}
          workloadNamespace={exceptionFormWorkload.namespace}
          workloadKind={exceptionFormWorkload.kind}
          onClose={() => setExceptionFormWorkload(null)}
        />
      )}
    </SectionBox>
  );
}
