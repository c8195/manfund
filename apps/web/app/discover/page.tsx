import { Suspense } from 'react';
import { DiscoverWorkspace } from '../../components/discover/discover-workspace';
import { ErrorBoundary, Skeleton } from '../../components/ui';

export default function DiscoverPage() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<div className="mf-card"><Skeleton count={4} /></div>}>
        <DiscoverWorkspace />
      </Suspense>
    </ErrorBoundary>
  );
}
