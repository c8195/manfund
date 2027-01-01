import { EventsWorkspace } from '../../components/events/events-workspace';
import { ErrorBoundary } from '../../components/ui';

export default function EventsPage() {
  return (
    <ErrorBoundary>
      <EventsWorkspace />
    </ErrorBoundary>
  );
}
