import { BotsAndOAuthWorkspace } from '../../components/bots/bots-workspace';
import { ErrorBoundary } from '../../components/ui';

export default function BotsAndOAuthPage() {
  return (
    <ErrorBoundary>
      <BotsAndOAuthWorkspace />
    </ErrorBoundary>
  );
}
