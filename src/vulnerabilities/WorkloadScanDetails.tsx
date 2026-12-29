/* 
  Show vulnerability scan results for a workload. 
*/
import { Icon } from '@iconify/react';
import { request } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import {
  DateLabel,
  NameValueTable,
  SectionBox,
  ShowHideLabel,
} from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { getCluster } from '@kinvolk/headlamp-plugin/lib/Utils';
import { Alert, Button, Chip, FormControlLabel, Link, Stack, Switch } from '@mui/material';
import { ReactNode, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { vulnerabilityScanCommand } from '../common/operatorCommands';
import { createExceptionCheck, Permitted, PermittedIconButton } from '../common/permissions';
import { ScanNowButton } from '../common/ScanNowButton';
import makeSeverityLabel from '../common/SeverityLabel';
import HeadlampTable from '../common/Table';
import { getURLSegments, useURLSearchParam } from '../common/url';
import { useScanWatch } from '../common/useScanWatch';
import { getKubescapeNamespace } from '../custom-objects/api-queries';
import { GuidedVulnerabilityExceptionForm } from '../exceptions/GuidedVulnerabilityExceptionForm';
import {
  CveException,
  exceptionStateLabels,
  findingException,
  ignoredMatchException,
  isSuppressing,
  ScannedWorkload,
  workloadCveExceptions,
} from '../exceptions/vulnerabilityExceptions';
import { VulnerabilityManifest } from '../softwarecomposition/VulnerabilityManifest';
import { VulnerabilityManifestSummary } from '../softwarecomposition/VulnerabilityManifestSummary';
import { getCVESummary } from './CVESummary';
import { AcceptRiskButton, ExceptionChip, useSecurityExceptions } from './exceptionChips';
import { ImageReference } from './ImageReference';
import { imageSourceLabel } from './imageSource';
import { imageVersionRows, useImageVersion, useImageVersionSettings } from './ImageVersion';
import { getScanTime, getVulnerabilityReportCreatedAt } from './reportTimestamp';
import { getManifestNamespace } from './scanData';

export default function KubescapeVulnerabilityDetails() {
  const [name, namespace] = getURLSegments(-1, -2);
  const cluster = getCluster() ?? undefined;

  return (
    <VulnerabilityDetails
      key={JSON.stringify([cluster, namespace, name])}
      name={name}
      namespace={namespace}
      cluster={cluster}
    />
  );
}

function VulnerabilityDetails({
  name,
  namespace,
  cluster,
}: Readonly<{ name: string; namespace: string; cluster?: string }>) {
  const [reports, setReports] = useState<WorkloadReports>();
  const { summary, all, relevant } = reports ?? {};
  // Keep watching the latest references even when an older set is still displayed.
  const [latest, setLatest] = useState<WorkloadReports>();
  const [scanStarted, setScanStarted] = useState(false);
  const [reloadKey, reload] = useReducer((n: number) => n + 1, 0);
  const [error, setError] = useState('');

  useScanWatch(
    cluster,
    'vulnerabilitymanifestsummaries',
    latest?.summary.metadata ?? { name, namespace },
    reload
  );
  const refs = latest?.summary.spec.vulnerabilitiesRef;
  useReportWatch(cluster, latest?.all, refs?.all, latest?.fallbackNamespace, reload);
  useReportWatch(cluster, latest?.relevant, refs?.relevant, latest?.fallbackNamespace, reload);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read(retry: boolean) {
      try {
        const result = await fetchVulnerabilityManifest(name, namespace, cluster);
        if (cancelled) return;
        setLatest(previous => watchLocations(previous, result));
        if (!result.failed.size) {
          setReports(result);
          setError('');
          return;
        }
        // On first load show the available reports. On refresh keep the entire
        // previous set so a changed summary never gets an older report.
        setReports(previous => (previous && !previous.failed.size ? previous : result));
      } catch (error: any) {
        if (cancelled) return;
        if (error?.status === 404) {
          setLatest(undefined);
          setReports(undefined);
          setError('Vulnerability summary not found.');
          return;
        }
        console.error(error);
      }
      setError(
        'Could not refresh all vulnerability reports. Results may be incomplete or out of date.'
      );
      if (retry) timer = setTimeout(() => read(false), 5000);
    }
    read(true);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [name, namespace, cluster, reloadKey]);

  const wlid = summary?.metadata.annotations?.['kubescape.io/wlid'];

  const workload = useMemo<ScannedWorkload | undefined>(
    () =>
      summary && {
        kind: summary.metadata.labels['kubescape.io/workload-kind'],
        name: summary.metadata.labels['kubescape.io/workload-name'],
        namespace: summary.metadata.labels['kubescape.io/workload-namespace'],
        image: summary.metadata.annotations['kubescape.io/image-tag'],
      },
    [summary]
  );
  return (
    <>
      {error && (
        <Alert severity="warning" action={<Button onClick={reload}>Retry</Button>}>
          {error}
        </Alert>
      )}
      {summary && workload && (
        // Close exception drafts and clear row selections if their scope changes
        // or the report can no longer be used for decisions.
        <WorkloadVulnerabilities
          key={JSON.stringify([workload, !!error])}
          workload={workload}
          readOnly={!!error}
          summary={summary}
          manifestAll={all ?? null}
          manifestRelevant={relevant ?? null}
          cluster={cluster}
          scanActions={
            wlid &&
            cluster && (
              <>
                <ScanNowButton
                  clusters={[cluster]}
                  command={scanCluster => vulnerabilityScanCommand(wlid, scanCluster)}
                  label="Rescan"
                  tooltip="Ask Kubescape to scan the images of this workload for vulnerabilities now"
                  onStarted={() => setScanStarted(true)}
                />
                {scanStarted && (
                  <Button variant="outlined" size="small" onClick={reload}>
                    Reload results
                  </Button>
                )}
              </>
            )
          }
        />
      )}
    </>
  );
}

// A finding with the exception that covers it; hidden when kubevuln no longer counts it
type Finding = VulnerabilityManifest.Match & { exception?: CveException; hidden?: boolean };

function WorkloadVulnerabilities(
  props: Readonly<{
    summary: VulnerabilityManifestSummary;
    workload: ScannedWorkload;
    manifestAll: VulnerabilityManifest | null;
    manifestRelevant: VulnerabilityManifest | null;
    cluster?: string;
    scanActions: ReactNode;
    readOnly: boolean;
  }>
) {
  const { summary, workload, manifestAll, manifestRelevant, cluster, scanActions, readOnly } =
    props;
  const { exceptions, reload } = useSecurityExceptions([cluster ?? ''], [workload.kind]);
  const exceptionData = exceptions.get(cluster ?? '');
  // Keep a draft bound to the CVEs selected when the dialog was opened.
  const [acceptedCves, setAcceptedCves] = useState<string[] | null>(null);
  const versionSettings = useImageVersionSettings();
  const imageVersion = useImageVersion(
    workload.image,
    cluster,
    imageSourceLabel(manifestAll?.spec.payload.source?.target?.config)
  );

  // the findings, with those that an exception hid from the report
  const findings = useMemo(() => {
    if (!manifestAll) return [];
    const covered = exceptionData
      ? workloadCveExceptions(exceptionData, workload)
      : new Map<string, CveException>();
    return [
      ...(manifestAll.spec.payload.matches ?? []).map(
        (match): Finding => ({ ...match, exception: findingException(covered, match) })
      ),
      ...(manifestAll.spec.payload.ignoredMatches ?? []).map(
        (match): Finding => ({
          ...match,
          hidden: true,
          exception: findingException(covered, match) ?? ignoredMatchException(match),
        })
      ),
    ];
  }, [manifestAll, exceptionData, workload]);
  // the CVEs that kubevuln counts, which no exception hides
  const openCves = useMemo(
    () => [
      ...new Set(
        findings
          .filter(
            finding =>
              !finding.hidden && !(finding.exception && isSuppressing(finding.exception.state))
          )
          .map(finding => finding.vulnerability.id)
      ),
    ],
    [findings]
  );

  const imageEvaluatedAt = getVulnerabilityReportCreatedAt(manifestAll);
  const relevantEvaluatedAt = getVulnerabilityReportCreatedAt(manifestRelevant);
  // recent kubevuln versions only record when they scanned, on the summary
  const scannedAt = getScanTime(summary);
  const evaluationRows =
    imageEvaluatedAt || relevantEvaluatedAt || !scannedAt
      ? [
          {
            name: 'Image last evaluated',
            value: imageEvaluatedAt ? <DateLabel date={imageEvaluatedAt} /> : 'Unknown',
          },
          {
            name: 'Relevant findings last evaluated',
            value: relevantEvaluatedAt ? <DateLabel date={relevantEvaluatedAt} /> : 'Unknown',
          },
        ]
      : [{ name: 'Last scanned', value: <DateLabel date={scannedAt} /> }];

  return (
    <>
      <SectionBox title="Vulnerabilities" backLink>
        {!readOnly && (scanActions || openCves.length > 0) && (
          <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
            {scanActions}
            {openCves.length > 0 && (
              <AcceptRiskButton
                cveIds={openCves}
                namespace={workload.namespace}
                cluster={cluster}
                onClick={() => setAcceptedCves(openCves)}
              />
            )}
          </Stack>
        )}
        <NameValueTable
          rows={[
            {
              name: 'Workload',
              value: summary.metadata.labels['kubescape.io/workload-name'],
            },
            {
              name: 'Namespace',
              value: summary.metadata.labels['kubescape.io/workload-namespace'],
            },
            {
              name: 'Container',
              value: summary.metadata.labels['kubescape.io/workload-container-name'],
            },
            {
              name: 'Kind',
              value: summary.metadata.labels['kubescape.io/workload-kind'],
            },
            {
              name: 'Image',
              value: (
                <ImageReference
                  image={summary.metadata.annotations['kubescape.io/image-tag']}
                  report={
                    manifestAll
                      ? {
                          name: manifestAll.metadata.name,
                          namespace: manifestAll.metadata.namespace,
                          cluster,
                        }
                      : undefined
                  }
                />
              ),
            },
            ...imageVersionRows(imageVersion, versionSettings),
            ...evaluationRows,
            {
              name: 'Scan record created',
              value: summary.metadata.creationTimestamp,
            },
            {
              name: 'Type',
              value: manifestAll?.spec.payload.source.type,
            },
            {
              name: 'CVE',
              value: getCVESummary(summary, true, true),
            },
            {
              name: 'Relevant CVE',
              value: getCVESummary(summary, true, true, true),
            },
          ]}
        />

        {manifestAll && (
          <Matches
            readOnly={readOnly}
            findings={findings}
            relevant={manifestRelevant}
            workloadName={workload.name}
            workloadNamespace={workload.namespace}
            workloadKind={workload.kind}
            imageRef={workload.image}
            cluster={cluster}
            onExceptionCreated={reload}
          />
        )}
      </SectionBox>

      {acceptedCves && (
        <GuidedVulnerabilityExceptionForm
          acceptRisk
          cveIds={acceptedCves}
          imageRef={workload.image}
          workloadName={workload.name}
          workloadNamespace={workload.namespace}
          workloadKind={workload.kind}
          cluster={cluster}
          onClose={() => setAcceptedCves(null)}
          onCreated={reload}
        />
      )}
    </>
  );
}

function findingId(finding: Finding) {
  return JSON.stringify([
    finding.vulnerability.id,
    finding.artifact.name,
    finding.artifact.version,
    !!finding.hidden,
  ]);
}

function Matches(
  props: Readonly<{
    findings: Finding[];
    readOnly: boolean;
    relevant: VulnerabilityManifest | null;
    workloadName: string;
    workloadNamespace: string;
    workloadKind: string;
    imageRef?: string;
    cluster?: string;
    onExceptionCreated: () => void;
  }>
) {
  const {
    findings,
    readOnly,
    relevant,
    workloadName,
    workloadNamespace,
    workloadKind,
    imageRef,
    cluster,
    onExceptionCreated: reload,
  } = props;

  // Severity links count all findings, so they open with the Relevant CVE switch off
  const [severity, clearSeverity] = useURLSearchParam('severity');
  const results = findings.filter(match => !severity || match.vulnerability.severity === severity);
  const [isRelevantCVESwitchChecked, setIsRelevantCVESwitchChecked] = useState(!severity);
  const [selectedCve, setSelectedCve] = useState<string | null>(null);
  const [acceptedCves, setAcceptedCves] = useState<string[] | null>(null);
  const clearSelection = useRef<() => void>(() => {});

  // Without a relevant manifest all findings are shown. A relevant manifest without matches
  // means that none of the findings is relevant.
  const relevantIds = relevant
    ? new Set(
        [
          ...(relevant.spec.payload.matches ?? []),
          ...(relevant.spec.payload.ignoredMatches ?? []),
        ].map(m => m.vulnerability.id)
      )
    : undefined;
  const isRelevant = (match: VulnerabilityManifest.Match) =>
    !relevantIds ? 'Unknown' : relevantIds.has(match.vulnerability.id) ? 'Yes' : 'No';
  const shown =
    isRelevantCVESwitchChecked && relevantIds
      ? results.filter(r => relevantIds.has(r.vulnerability.id))
      : results;
  const fixVersions = (match: VulnerabilityManifest.Match) =>
    Array.isArray(match.vulnerability.fix?.versions)
      ? match.vulnerability.fix.versions.join(', ')
      : '';
  const exceptionLabel = (finding: Finding) =>
    finding.exception ? exceptionStateLabels[finding.exception.state] : '';

  return (
    <SectionBox title="Findings">
      <HeadlampTable
        toolbarStart={
          <>
            <FormControlLabel
              checked={isRelevantCVESwitchChecked}
              control={<Switch color="primary" />}
              label={'Relevant CVE'}
              onChange={(event: any, checked: boolean) => {
                setIsRelevantCVESwitchChecked(checked);
              }}
            />
            {severity && (
              <Chip label={`Only ${severity} findings`} onDelete={clearSeverity} size="small" />
            )}
          </>
        }
        csvExport={{
          fileName: `kubescape-${workloadNamespace}-${workloadName}-cves.csv`,
          header: [
            'Severity',
            'CVE',
            'CVSS',
            'Artifact',
            'Version',
            'Relevant',
            'Fix',
            'Fix in version',
            'Exception',
            'Description',
          ],
          rows: () =>
            shown.map(match => [
              match.vulnerability.severity,
              match.vulnerability.id,
              match.vulnerability.cvss?.[0]?.metrics.baseScore,
              match.artifact.name,
              match.artifact.version,
              isRelevant(match),
              match.vulnerability.fix?.state,
              fixVersions(match),
              match.exception && `${exceptionLabel(match)}: ${match.exception.name}`,
              match.vulnerability.description,
            ]),
        }}
        data={shown}
        emptyMessage={
          shown.length === 0 && results.length > 0
            ? `None of the ${results.length} findings is relevant: Kubescape did not see the workload use the vulnerable packages. Switch off Relevant CVE to show them all.`
            : undefined
        }
        columns={[
          {
            header: 'Severity',
            accessorKey: 'vulnerability.severity',
            Cell: ({ cell }: any) => makeSeverityLabel(cell.getValue()),
            gridTemplate: 'auto',
          },
          {
            header: 'CVE',
            accessorKey: 'vulnerability.id',
            Cell: ({ cell }: any) => (
              <Link target="_blank" href={cell.row.original.vulnerability.dataSource}>
                {cell.getValue()}
              </Link>
            ),
            gridTemplate: 'auto',
          },
          {
            id: 'Score',
            header: 'CVSS',
            accessorFn: (match: VulnerabilityManifest.Match) =>
              match.vulnerability.cvss ? match.vulnerability.cvss[0].metrics.baseScore : 0,
            gridTemplate: 'auto',
          },
          {
            header: 'Artifact',
            accessorKey: 'artifact.name',
            gridTemplate: 'auto',
          },
          {
            header: 'Version',
            accessorKey: 'artifact.version',
            gridTemplate: 'auto',
          },
          {
            header: 'Relevant',
            accessorFn: isRelevant,
            gridTemplate: 'auto',
          },
          {
            header: 'Fix',
            accessorKey: 'vulnerability.fix.state',
            gridTemplate: 'auto',
          },
          {
            header: 'Fix in version',
            accessorFn: fixVersions,
            gridTemplate: 'auto',
          },
          {
            id: 'Exception',
            header: 'Exception',
            accessorFn: exceptionLabel,
            Cell: ({ row }: any) => {
              const { exception, hidden } = row.original as Finding;
              if (!exception) return null;
              let note: string | undefined;
              if (hidden) note = 'Kubescape no longer counts this finding.';
              else if (isSuppressing(exception.state)) {
                note =
                  'Kubescape stops counting this finding at its next scan, when the riskAcceptance capability is enabled.';
              }
              return <ExceptionChip exception={exception} cluster={cluster} note={note} />;
            },
            gridTemplate: 'auto',
          },
          {
            header: 'Description',
            accessorKey: 'vulnerability.description',
            Cell: ({ cell }: any) => <ShowHideLabel>{cell.getValue()}</ShowHideLabel>,
          },
          {
            header: '',
            accessorFn: (finding: Finding) => finding.vulnerability.id,
            // rendered for the rows on the page only
            Cell: ({ row }: any) =>
              !readOnly && (
                <PermittedIconButton
                  check={createExceptionCheck(workloadNamespace)}
                  title="Create Vulnerability Exception"
                  onClick={() => setSelectedCve(row.original.vulnerability.id)}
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
              id: 'Score',
              desc: true,
            },
          ],
        }}
        enableRowSelection={!readOnly}
        getRowId={findingId}
        renderRowSelectionToolbar={({ table }) => {
          const selected = [
            ...new Set(table.getSelectedRowModel().rows.map(row => row.original.vulnerability.id)),
          ];
          clearSelection.current = () => table.resetRowSelection();
          return (
            <Permitted check={createExceptionCheck(workloadNamespace)} cluster={cluster}>
              {allowed => (
                <Button
                  variant="contained"
                  size="small"
                  disabled={!allowed}
                  startIcon={<Icon icon="mdi:shield-check-outline" />}
                  onClick={() => setAcceptedCves(selected)}
                >
                  Accept the risk of {selected.length} {selected.length === 1 ? 'CVE' : 'CVEs'}
                </Button>
              )}
            </Permitted>
          );
        }}
      />

      {acceptedCves && (
        <GuidedVulnerabilityExceptionForm
          acceptRisk
          cveIds={acceptedCves}
          imageRef={imageRef}
          workloadName={workloadName}
          workloadNamespace={workloadNamespace}
          workloadKind={workloadKind}
          cluster={cluster}
          onClose={() => setAcceptedCves(null)}
          onCreated={() => {
            clearSelection.current();
            reload();
          }}
        />
      )}

      {selectedCve && (
        <GuidedVulnerabilityExceptionForm
          cveIds={[selectedCve]}
          imageRef={imageRef}
          workloadName={workloadName}
          workloadNamespace={workloadNamespace}
          workloadKind={workloadKind}
          cluster={cluster}
          onClose={() => setSelectedCve(null)}
          onCreated={reload}
        />
      )}
    </SectionBox>
  );
}

type ReportKind = 'all' | 'relevant';

type WorkloadReports = {
  summary: VulnerabilityManifestSummary;
  all: VulnerabilityManifest | null;
  relevant: VulnerabilityManifest | null;
  fallbackNamespace?: string;
  failed: Set<ReportKind>;
};

type ReportRef = { name: string; namespace?: string };

// A transient read error can occur before we rediscover the operator
// namespace. Keep that watch for the same reference only. Displayed results
// always come from the separate, consistent set in reports.
function watchLocations(previous: WorkloadReports | undefined, next: WorkloadReports) {
  if (!previous || !next.failed.size) return next;
  const location = (key: ReportKind) => {
    const ref = next.summary.spec.vulnerabilitiesRef?.[key];
    const old = previous.summary.spec.vulnerabilitiesRef?.[key];
    if (
      !next.failed.has(key) ||
      !ref?.name ||
      !old ||
      ref.name !== old.name ||
      getManifestNamespace(ref) !== getManifestNamespace(old)
    ) {
      return next[key];
    }
    return previous[key];
  };
  return {
    ...next,
    fallbackNamespace: next.fallbackNamespace ?? previous.fallbackNamespace,
    all: location('all'),
    relevant: location('relevant'),
  };
}

// A report can change without its summary changing. While it is pending,
// listen in both namespaces the reader tried. Once found, follow its metadata.
function useReportWatch(
  cluster: string | undefined,
  report: VulnerabilityManifest | null | undefined,
  ref: ReportRef | undefined,
  fallbackNamespace: string | undefined,
  reload: () => void
) {
  const pending =
    !report && ref?.name ? { name: ref.name, namespace: getManifestNamespace(ref) } : undefined;
  const fallback =
    pending && fallbackNamespace && fallbackNamespace !== pending.namespace
      ? { name: pending.name, namespace: fallbackNamespace }
      : undefined;
  useScanWatch(cluster, 'vulnerabilitymanifests', report?.metadata ?? pending, reload);
  useScanWatch(cluster, 'vulnerabilitymanifests', fallback, reload);
}

// Full reports carry evaluation times; the summary only supplies their references.
export async function fetchVulnerabilityManifest(
  name: string,
  namespace: string,
  cluster?: string
): Promise<WorkloadReports> {
  const summary: VulnerabilityManifestSummary = await request(
    `/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/${namespace}/vulnerabilitymanifestsummaries/${name}`,
    { cluster }
  );
  let fallbackNamespace: string | undefined;
  const failed = new Set<ReportKind>();

  async function getManifest(key: ReportKind): Promise<VulnerabilityManifest | null> {
    const reference = summary.spec.vulnerabilitiesRef?.[key];
    if (!reference?.name) return null;
    const read = (namespace: string) =>
      request(
        `/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/${namespace}/vulnerabilitymanifests/${reference.name}`,
        { cluster }
      ).catch(error => {
        if (error?.status === 404) return null;
        throw error;
      });
    const referenced = getManifestNamespace(reference);
    try {
      const report = await read(referenced);
      if (report) return report;
      // The storage may keep the report in the operator namespace.
      if (!fallbackNamespace) {
        const { kubeScapeNamespace, error } = await getKubescapeNamespace(cluster ?? getCluster());
        if (error) throw new Error(error);
        fallbackNamespace = kubeScapeNamespace;
      }
      if (fallbackNamespace && fallbackNamespace !== referenced) {
        return await read(fallbackNamespace);
      }
    } catch (error) {
      failed.add(key);
      console.error(error);
    }
    return null;
  }

  const all = await getManifest('all');
  const relevant = await getManifest('relevant');
  return { summary, all, relevant, fallbackNamespace, failed };
}
