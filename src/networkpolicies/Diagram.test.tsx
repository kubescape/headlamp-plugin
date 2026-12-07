import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneratedNetworkPolicy } from '../softwarecomposition/GeneratedNetworkPolicy';

const mocks = vi.hoisted(() => ({
  fetchObject: vi.fn(),
}));

vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
  SectionBox: ({ title, children }: { title?: string; children: ReactNode }) => (
    <div>
      {title && <h1>{title}</h1>}
      {children}
    </div>
  ),
  Tabs: ({ tabs }: { tabs: { label: string; component: ReactNode }[] }) => (
    <div>{tabs[0]?.component}</div>
  ),
}));
vi.mock('@kinvolk/headlamp-plugin/lib/Utils', () => ({ getCluster: () => 'cluster-a' }));
vi.mock('@monaco-editor/react', () => ({ default: () => null }));
vi.mock('../index', () => ({
  RoutingName: { KubescapeNetworkPolicyDiagram: 'Network Policy Diagram' },
}));
vi.mock('../model', () => ({
  fetchObject: mocks.fetchObject,
  generatedNetworkPolicyClass: {},
}));
vi.mock('./NetworkPolicyActions', () => ({
  NetworkPolicyActions: () => null,
}));
vi.mock('./policyComparison', () => ({
  usePolicyComparison: () => null,
  workloadOf: (policy: GeneratedNetworkPolicy) => ({
    name: policy.metadata.labels?.['kubescape.io/workload-name'] ?? '',
  }),
}));

import KubescapeNetworkPolicyDiagram from './Diagram';

const policy = {
  metadata: {
    creationTimestamp: '',
    name: 'deployment-web',
    namespace: 'shop',
    cluster: 'cluster-a',
    annotations: {},
    labels: {
      'kubescape.io/workload-kind': 'Deployment',
      'kubescape.io/workload-name': 'web',
      'kubescape.io/workload-namespace': 'shop',
    },
  },
  spec: {
    spec: {
      podSelector: { matchLabels: { app: 'web' } },
      ingress: [
        {
          from: [{ podSelector: { matchLabels: { app: 'frontend' } } }],
          ports: [{ protocol: 'TCP', port: '8080' }],
        },
      ],
      egress: [
        {
          to: [{ podSelector: { matchLabels: { app: 'db' } } }],
          ports: [{ protocol: 'TCP', port: '5432' }],
        },
      ],
    },
  },
  policyRef: [],
} as unknown as GeneratedNetworkPolicy;

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

beforeEach(() => {
  mocks.fetchObject.mockReset();
  mocks.fetchObject.mockResolvedValue(policy);
});

afterEach(() => {
  cleanup();
});

function renderDiagram(mode: 'light' | 'dark') {
  return render(
    <ThemeProvider theme={createTheme({ palette: { mode } })}>
      <MemoryRouter initialEntries={['/kubescape/networkpolicies/shop/deployment-web']}>
        <KubescapeNetworkPolicyDiagram />
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe('KubescapeNetworkPolicyDiagram', () => {
  it.each(['light', 'dark'] as const)(
    'applies %s color mode and renders nodes and controls',
    async mode => {
      const { container } = renderDiagram(mode);

      expect(await screen.findByText('Deployment web')).toBeTruthy();
      expect(screen.getByText('pod: app=frontend')).toBeTruthy();
      expect(screen.getByText('pod: app=db')).toBeTruthy();

      const flow = container.querySelector('.react-flow');
      expect(flow).toBeTruthy();
      expect(flow?.classList.contains(mode)).toBe(true);

      expect(container.querySelector('.react-flow__controls-zoomin')).toBeTruthy();
      expect(container.querySelector('.react-flow__controls-zoomout')).toBeTruthy();
      expect(container.querySelector('.react-flow__controls-fitview')).toBeTruthy();
      expect(container.querySelector('.react-flow__controls-interactive')).toBeNull();

      const resetButton = screen.getByLabelText('Reset view');
      expect(resetButton.getAttribute('title')).toBe('Reset view');
      expect(() => fireEvent.click(resetButton)).not.toThrow();
    }
  );
});
