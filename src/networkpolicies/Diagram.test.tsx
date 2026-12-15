import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockDiagramMeasurements() {
  // jsdom has no layout engine. Supply sizes for React Flow's initial measurement.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('react-flow__node') ? 280 : 800;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('react-flow__node') ? 80 : 500;
  });
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private notify: ResizeObserverCallback) {}
      observe(target: Element) {
        if (target.classList.contains('react-flow__node')) {
          queueMicrotask(() => this.notify([{ target } as ResizeObserverEntry], this));
        }
      }
      unobserve() {}
      disconnect() {}
    }
  );
}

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
    }
  );

  it('restores the measured layout and fits the viewport after moving a node and zooming', async () => {
    mockDiagramMeasurements();
    const { container } = renderDiagram('light');
    const node = (await screen.findByText('Deployment web')).closest<HTMLElement>(
      '.react-flow__node'
    )!;
    const viewport = container.querySelector<HTMLElement>('.react-flow__viewport')!;
    const positions = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>('.react-flow__node'),
        n => n.style.transform
      );
    await waitFor(() => {
      expect(container.querySelector<HTMLElement>('.react-flow')?.style.visibility).toBe('visible');
      // Three 280px nodes cannot fit in the 800px viewport at the initial zoom.
      expect(viewport.style.transform).toMatch(/scale\(0\./);
    });
    const layout = positions();
    const originalPosition = node.style.transform;
    const fitted = viewport.style.transform;

    fireEvent.keyDown(node, { key: 'Enter' });
    fireEvent.keyDown(node, { key: 'ArrowRight' });
    fireEvent.click(container.querySelector('.react-flow__controls-zoomout')!);
    await waitFor(() => {
      expect(node.style.transform).not.toBe(originalPosition);
      expect(viewport.style.transform).not.toBe(fitted);
    });

    fireEvent.click(screen.getByLabelText('Reset view'));
    await waitFor(() => {
      expect(positions()).toEqual(layout);
      expect(viewport.style.transform).toBe(fitted);
    });
  });
});
