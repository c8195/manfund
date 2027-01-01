import { ModerationCenterWorkspace } from '../../components/moderation/moderation-workspace';
import { ErrorBoundary } from '../../components/ui';

export default function ModerationCenterPage() {
  return (
    <ErrorBoundary>
      <ModerationCenterWorkspace />
    </ErrorBoundary>
  );
}
